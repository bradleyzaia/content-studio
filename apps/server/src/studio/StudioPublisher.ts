import * as Context from "effect/Context";
import * as Mac from "effect/crypto/Mac";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type {
  StudioChannel,
  StudioConnectedChannel,
  StudioPublishInput,
  StudioPublishResult,
} from "@t3tools/contracts";
import {
  essayHtml,
  essayMarkdown,
  formatClock,
  parseScript,
  parseThread,
  postLength,
  readEssayMeta,
  sceneSeconds,
  type Script,
  THREAD_POST_LIMITS,
} from "@t3tools/shared/studio/formats";
import { splitFrontmatter } from "@t3tools/shared/studio/frontmatter";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as StudioVault from "./StudioVault.ts";

export class StudioPublishError extends Schema.TaggedError<StudioPublishError>()(
  "StudioPublishError",
  {
    reason: Schema.Literals(["not-connected", "not-ready", "refused", "unreachable", "storage"]),
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

const CONNECTED_CHANNELS = [
  "x",
  "linkedin",
  "ghost",
] as const satisfies ReadonlyArray<StudioConnectedChannel>;
const secretName = (channel: StudioConnectedChannel) => `studio-publish-${channel}`;
const REQUEST_TIMEOUT = Duration.seconds(30);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** What a channel's stored credential holds. Ghost also needs to know which site. */
const StoredCredential = Schema.Struct({
  secret: Schema.String,
  url: Schema.optionalKey(Schema.String),
});
const decodeCredential = Schema.decodeUnknownOption(Schema.fromJsonString(StoredCredential));

/**
 * Sends a piece to where it is read. Credentials live in the server's secret store, never in the
 * vault, and nothing leaves the machine unless the caller confirms.
 */
export class StudioPublisher extends Context.Service<
  StudioPublisher,
  {
    readonly connected: Effect.Effect<ReadonlyArray<StudioConnectedChannel>, StudioPublishError>;
    readonly connect: (input: {
      readonly channel: StudioConnectedChannel;
      readonly secret: string;
      readonly url?: string | undefined;
    }) => Effect.Effect<void, StudioPublishError>;
    readonly disconnect: (
      channel: StudioConnectedChannel,
    ) => Effect.Effect<void, StudioPublishError>;
    /** Without `confirm` nothing is sent or written: the result is what would go out. */
    readonly publish: (
      cwd: string,
      input: StudioPublishInput,
    ) => Effect.Effect<StudioPublishResult, StudioPublishError | StudioVault.StudioVaultError>;
  }
>()("t3/studio/StudioPublisher") {}

const jsonPart = (value: unknown) => Base64Url.encode(encoder.encode(JSON.stringify(value)));

/** A Ghost Admin API key is `id:secret`, the secret in hex. */
function ghostKey(key: string): { readonly id: string; readonly secret: Uint8Array } | null {
  const [id, secret] = key.trim().split(":");
  return id && secret && /^(?:[0-9a-f]{2})+$/i.test(secret)
    ? { id, secret: Uint8Array.from(Buffer.from(secret, "hex")) }
    : null;
}

/** What a channel said when it refused, short enough to hand back to the caller. */
function brief(body: unknown): string {
  try {
    return JSON.stringify(body).slice(0, 400);
  } catch {
    return "";
  }
}

const EXPORT_NOTES = {
  blog: "Copy it into the blog's posts folder and commit it to publish.",
  substack: "Substack has no posting API. Open the file and paste it into a new Substack post.",
  youtube:
    "YouTube takes the video itself by upload. This is the title, description and chapters to paste beside it.",
} as const;

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object" ? (value as Readonly<Record<string, unknown>>) : {};

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const vault = yield* StudioVault.StudioVault;
  const http = yield* HttpClient.HttpClient;
  const mac = yield* Mac.Mac;
  const encodeCredential = Schema.encodeEffect(Schema.fromJsonString(StoredCredential));

  /** Ghost's Admin API takes a short-lived token signed with the key's secret half. */
  const ghostToken = Effect.fn("StudioPublisher.ghostToken")(function* (
    key: string,
    nowSeconds: number,
  ) {
    const parsed = ghostKey(key);
    if (parsed === null) return null;
    const macKey = yield* Mac.key(Mac.hmacSha256, parsed.secret);
    const payload = `${jsonPart({ alg: "HS256", typ: "JWT", kid: parsed.id })}.${jsonPart({ iat: nowSeconds, exp: nowSeconds + 300, aud: "/admin/" })}`;
    const signature = yield* mac.sign(macKey, encoder.encode(payload));
    return `${payload}.${Base64Url.encode(signature)}`;
  }, Effect.orDie);

  const storage = (detail: string) => (cause: unknown) =>
    new StudioPublishError({ reason: "storage", detail, cause });

  const credential = (channel: StudioConnectedChannel) =>
    secrets
      .get(secretName(channel))
      .pipe(
        Effect.mapError(storage("Could not read the stored credential.")),
        Effect.map(Option.flatMap((bytes) => decodeCredential(decoder.decode(bytes)))),
      );

  const requireCredential = (channel: StudioConnectedChannel) =>
    credential(channel).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              new StudioPublishError({
                reason: "not-connected",
                detail: `${channel} is not connected. Ask the user for its credential with request_secret, then call studio_connect.`,
              }),
            ),
          onSome: Effect.succeed,
        }),
      ),
    );

  const connected: StudioPublisher["Service"]["connected"] = Effect.forEach(
    CONNECTED_CHANNELS,
    (channel) => credential(channel).pipe(Effect.map((found) => ({ channel, found }))),
  ).pipe(
    Effect.map((all) => all.filter(({ found }) => Option.isSome(found)).map((one) => one.channel)),
  );

  const connect: StudioPublisher["Service"]["connect"] = Effect.fn("StudioPublisher.connect")(
    function* ({ channel, secret, url }) {
      if (channel === "ghost") {
        if (url === undefined || !/^https:\/\//i.test(url)) {
          return yield* new StudioPublishError({
            reason: "not-ready",
            detail: "Ghost needs the site's https address as `url`.",
          });
        }
        if (ghostKey(secret) === null) {
          return yield* new StudioPublishError({
            reason: "not-ready",
            detail: "That is not a Ghost Admin API key. It looks like `id:secret`.",
          });
        }
      }
      const stored = yield* encodeCredential({
        secret: secret.trim(),
        ...(channel === "ghost" && url !== undefined ? { url: url.replace(/\/+$/, "") } : {}),
      }).pipe(Effect.mapError(storage("Could not store the credential.")));
      yield* secrets
        .set(secretName(channel), encoder.encode(stored))
        .pipe(Effect.mapError(storage("Could not store the credential.")));
    },
  );

  const disconnect: StudioPublisher["Service"]["disconnect"] = Effect.fn(
    "StudioPublisher.disconnect",
  )(function* (channel) {
    yield* secrets
      .remove(secretName(channel))
      .pipe(Effect.mapError(storage("Could not forget the credential.")));
  });

  /** Sends one request and reads its JSON; anything but a 2xx is the channel refusing. */
  const send = (channel: StudioChannel, request: HttpClientRequest.HttpClientRequest) =>
    http.execute(HttpClientRequest.acceptJson(request)).pipe(
      // Span attributes would record the site address and the request's query.
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError(
        (cause) =>
          new StudioPublishError({
            reason: "unreachable",
            detail: `Could not reach ${channel}.`,
            cause,
          }),
      ),
      Effect.flatMap((response: HttpClientResponse.HttpClientResponse) =>
        response.json.pipe(
          Effect.orElseSucceed((): unknown => null),
          Effect.flatMap((body) =>
            response.status >= 200 && response.status < 300
              ? Effect.succeed({ body: record(body), headers: response.headers })
              : Effect.fail(
                  new StudioPublishError({
                    reason: "refused",
                    detail: `${channel} refused the post (HTTP ${response.status}): ${brief(body)}`,
                  }),
                ),
          ),
        ),
      ),
    );

  const notReady = (detail: string) => new StudioPublishError({ reason: "not-ready", detail });

  const publish: StudioPublisher["Service"]["publish"] = Effect.fn("StudioPublisher.publish")(
    function* (cwd, { slug, channel, confirm }) {
      const piece = yield* vault.readPiece(cwd, slug);
      const { title } = piece.summary;
      const essayParts = splitFrontmatter(piece.essay);
      const meta = readEssayMeta(essayParts.data);
      const done = (
        result: Omit<StudioPublishResult, "channel" | "published">,
      ): Effect.Effect<StudioPublishResult, StudioVault.StudioVaultError> =>
        vault
          .markPublished({ cwd, slug, channel, urls: result.urls })
          .pipe(Effect.as({ channel, published: true, ...result }));
      const dry = (preview: ReadonlyArray<string>, note: string): StudioPublishResult => ({
        channel,
        published: false,
        preview,
        urls: [],
        note,
      });

      switch (channel) {
        case "x": {
          if (piece.thread === null) return yield* notReady("This piece has no thread.md yet.");
          const thread = parseThread(piece.thread);
          const platform = thread.platform === "x-long" ? "x-long" : "x";
          const posts = thread.posts.filter((post) => post.trim().length > 0);
          const long = posts.findIndex(
            (post) => postLength(post, platform) > THREAD_POST_LIMITS[platform],
          );
          if (posts.length === 0) return yield* notReady("The thread is empty.");
          if (long >= 0) {
            return yield* notReady(
              `Post ${long + 1} runs past ${THREAD_POST_LIMITS[platform]} characters.`,
            );
          }
          if (confirm !== true) {
            return dry(posts, "Nothing was posted. Call again with `confirm: true` to post.");
          }
          const { secret } = yield* requireCredential("x");
          const urls: Array<string> = [];
          let replyTo: string | undefined;
          for (const text of posts) {
            const { body } = yield* send(
              "x",
              HttpClientRequest.post("https://api.x.com/2/tweets").pipe(
                HttpClientRequest.bearerToken(Redacted.make(secret)),
                HttpClientRequest.bodyJsonUnsafe({
                  text,
                  ...(replyTo === undefined ? {} : { reply: { in_reply_to_tweet_id: replyTo } }),
                }),
              ),
            ).pipe(
              // A retry after a partial send would post the opening again.
              Effect.mapError((error) =>
                urls.length === 0
                  ? error
                  : new StudioPublishError({
                      reason: error.reason,
                      detail: `${error.detail} ${urls.length} of ${posts.length} posts already went out, starting at ${urls[0]}. Do not post the thread again.`,
                    }),
              ),
            );
            const id = record(body.data).id;
            if (typeof id !== "string") {
              return yield* new StudioPublishError({
                reason: "refused",
                detail: `X did not return a post id after ${urls.length} of ${posts.length} posts went out.`,
              });
            }
            replyTo = id;
            urls.push(`https://x.com/i/status/${id}`);
          }
          return yield* done({ preview: posts, urls: urls.slice(0, 1) });
        }

        case "linkedin": {
          const source =
            piece.thread !== null && parseThread(piece.thread).platform === "linkedin"
              ? parseThread(piece.thread).posts
              : null;
          if (source === null) {
            return yield* notReady(
              "This piece has no LinkedIn post yet. Write thread.md with `platform: linkedin`.",
            );
          }
          const text = source.filter((post) => post.trim().length > 0).join("\n\n");
          if (text.length === 0) return yield* notReady("The LinkedIn post is empty.");
          if (postLength(text, "linkedin") > THREAD_POST_LIMITS.linkedin) {
            return yield* notReady(
              `The post runs past ${THREAD_POST_LIMITS.linkedin} characters once its cards are joined.`,
            );
          }
          if (confirm !== true) {
            return dry([text], "Nothing was posted. Call again with `confirm: true` to post.");
          }
          const { secret } = yield* requireCredential("linkedin");
          const token = Redacted.make(secret);
          const who = yield* send(
            "linkedin",
            HttpClientRequest.get("https://api.linkedin.com/v2/userinfo").pipe(
              HttpClientRequest.bearerToken(token),
            ),
          );
          if (typeof who.body.sub !== "string") {
            return yield* new StudioPublishError({
              reason: "refused",
              detail:
                "LinkedIn did not say whose account this is. The token needs `openid` and `profile`.",
            });
          }
          const posted = yield* send(
            "linkedin",
            HttpClientRequest.post("https://api.linkedin.com/v2/ugcPosts").pipe(
              HttpClientRequest.bearerToken(token),
              HttpClientRequest.setHeader("X-Restli-Protocol-Version", "2.0.0"),
              HttpClientRequest.bodyJsonUnsafe({
                author: `urn:li:person:${who.body.sub}`,
                lifecycleState: "PUBLISHED",
                specificContent: {
                  "com.linkedin.ugc.ShareContent": {
                    shareCommentary: { text },
                    shareMediaCategory: "NONE",
                  },
                },
                visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
              }),
            ),
          );
          const id = posted.body.id ?? posted.headers["x-restli-id"];
          return yield* done({
            preview: [text],
            urls: typeof id === "string" ? [`https://www.linkedin.com/feed/update/${id}`] : [],
          });
        }

        case "ghost": {
          const html = essayHtml(essayParts.body, "");
          if (essayParts.body.trim().length === 0) return yield* notReady("The essay is empty.");
          if (confirm !== true) {
            return dry(
              [title, meta.description, essayMarkdown(essayParts.body, "")].filter(
                (part) => part.length > 0,
              ),
              "Nothing was sent. Call again with `confirm: true` to publish it on the Ghost site.",
            );
          }
          const stored = yield* requireCredential("ghost");
          const seconds = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000);
          const token = yield* ghostToken(stored.secret, seconds);
          if (token === null || stored.url === undefined) {
            return yield* new StudioPublishError({
              reason: "not-connected",
              detail: "The stored Ghost credential is not usable. Connect Ghost again.",
            });
          }
          const { body } = yield* send(
            "ghost",
            HttpClientRequest.post(`${stored.url}/ghost/api/admin/posts/?source=html`).pipe(
              HttpClientRequest.setHeader("Authorization", `Ghost ${token}`),
              HttpClientRequest.bodyJsonUnsafe({
                posts: [
                  {
                    title,
                    html,
                    status: "published",
                    ...(meta.description.length > 0 ? { custom_excerpt: meta.description } : {}),
                    ...(meta.tags.length > 0 ? { tags: meta.tags } : {}),
                    ...(meta.canonicalUrl.length > 0 ? { canonical_url: meta.canonicalUrl } : {}),
                  },
                ],
              }),
            ),
          );
          const url = record(Array.isArray(body.posts) ? body.posts[0] : null).url;
          return yield* done({ preview: [title], urls: typeof url === "string" ? [url] : [] });
        }

        case "blog":
        case "substack":
        case "youtube": {
          const file =
            channel === "blog"
              ? { name: `${slug}.md`, contents: piece.essay }
              : channel === "substack"
                ? { name: "substack.html", contents: essayHtml(essayParts.body, title) }
                : yield* youtubeFile(title, meta.description, piece.script);
          const where = EXPORT_NOTES[channel];
          if (confirm !== true) {
            return dry(
              [file.contents],
              `Nothing was written. Call again with \`confirm: true\` to write ${file.name}. ${where}`,
            );
          }
          const path = yield* vault.writeExport({ cwd, slug, ...file });
          // A file in the project is not out in the world yet, so the piece keeps its stage.
          return {
            channel,
            published: true,
            preview: [file.contents],
            urls: [],
            path,
            note: where,
          };
        }
      }
    },
  );

  return StudioPublisher.of({ connected, connect, disconnect, publish });
});

/** A video's title, description and chapters, from its script's scenes. */
const youtubeFile = (title: string, description: string, script: string | null) =>
  script === null
    ? Effect.fail(
        new StudioPublishError({
          reason: "not-ready",
          detail: "This piece has no script.md yet.",
        }),
      )
    : Effect.succeed({
        name: "youtube.txt",
        contents: [title, description, chapters(parseScript(script))]
          .filter((part) => part.length > 0)
          .join("\n\n"),
      });

/** Every named scene with the time it starts at, the way YouTube reads chapters. */
function chapters(script: Script): string {
  let start = 0;
  return script.scenes
    .flatMap((scene) => {
      const line = scene.title.length > 0 ? [`${formatClock(start)} ${scene.title}`] : [];
      start += sceneSeconds(scene, script.wpm);
      return line;
    })
    .join("\n");
}

export const layer = Layer.effect(StudioPublisher, make);
