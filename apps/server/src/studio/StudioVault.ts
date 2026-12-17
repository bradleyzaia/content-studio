import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type {
  StudioCreatePieceInput,
  StudioPieceFile,
  StudioPieceStatus,
  StudioPieceSummary,
  StudioRepurposeInput,
  StudioRepurposeResult,
} from "@t3tools/contracts";
import {
  parseScript,
  parseThread,
  pieceFilePath,
  postLength,
  sceneSeconds,
  THREAD_POST_LIMITS,
  writeScript,
  writeThread,
} from "@t3tools/shared/studio/formats";
import {
  joinFrontmatter,
  patchFrontmatter,
  splitFrontmatter,
} from "@t3tools/shared/studio/frontmatter";
import {
  isPieceSlug,
  newPieceSource,
  readPieceMeta,
  slugifyTitle,
  STUDIO_VAULT_PATHS,
  uniqueSlug,
  vaultScaffold,
} from "@t3tools/shared/studio/vault";

export class StudioVaultError extends Schema.TaggedError<StudioVaultError>()("StudioVaultError", {
  reason: Schema.Literals(["not-found", "invalid", "io"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

/** A piece with the files it is written in, as their source. */
export interface StudioPieceSources {
  readonly summary: StudioPieceSummary;
  readonly essay: string;
  readonly thread: string | null;
  readonly script: string | null;
}

const THREAD_GUIDANCE =
  "Call again with `posts`: one string a post, in order. One idea a post, a first post that earns the second, no hashtags. Each post must fit the platform: 280 characters on `x`, 25,000 on `x-long`, 3,000 on `linkedin`.";
const SCRIPT_GUIDANCE =
  "Call again with `scenes`, in order. `audio` is what is said aloud, in short sentences written for the ear. `visual` is what is on screen while it is said: the shot, the B-roll, the text overlay. `title` names the scene. Open with a hook that lands in five seconds.";

/**
 * The Studio vault in a project's `content/` folder, as plain files. The web client and agents
 * edit the same files, so nothing about a piece is kept anywhere else.
 */
export class StudioVault extends Context.Service<
  StudioVault,
  {
    /** `vault` is false when the project has no `content/` folder set up yet. */
    readonly listPieces: (input: {
      readonly cwd: string;
      readonly status?: StudioPieceStatus | undefined;
      /** Only scheduled pieces whose day, in UTC, has come. */
      readonly due?: boolean | undefined;
    }) => Effect.Effect<
      { readonly vault: boolean; readonly pieces: ReadonlyArray<StudioPieceSummary> },
      StudioVaultError
    >;
    /** Sets the vault up first when the project has none. */
    readonly createPiece: (
      cwd: string,
      input: StudioCreatePieceInput,
    ) => Effect.Effect<StudioPieceSummary, StudioVaultError>;
    readonly readPiece: (
      cwd: string,
      slug: string,
    ) => Effect.Effect<StudioPieceSources, StudioVaultError>;
    /** Writes a piece's thread or script, or with no content returns what to write it from. */
    readonly repurpose: (
      cwd: string,
      input: StudioRepurposeInput,
    ) => Effect.Effect<StudioRepurposeResult, StudioVaultError>;
    /** Records where a piece went out, in its own frontmatter. */
    readonly markPublished: (input: {
      readonly cwd: string;
      readonly slug: string;
      readonly channel: string;
      readonly urls: ReadonlyArray<string>;
    }) => Effect.Effect<void, StudioVaultError>;
    /** Writes a file under the piece's `export/` folder and returns its path in the project. */
    readonly writeExport: (input: {
      readonly cwd: string;
      readonly slug: string;
      readonly name: string;
      readonly contents: string;
    }) => Effect.Effect<string, StudioVaultError>;
  }
>()("t3/studio/StudioVault") {}

const textList = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const failed = (detail: string) => (cause: unknown) =>
    new StudioVaultError({ reason: "io", detail, cause });

  /** A file's text, or null when it is not there. */
  const readOptional = (file: string) =>
    fileSystem.readFileString(file).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed(null)
            : Effect.fail(failed(`Could not read ${file}.`)(error)),
      }),
    );

  const write = (file: string, contents: string) =>
    fileSystem
      .makeDirectory(path.dirname(file), { recursive: true })
      .pipe(
        Effect.andThen(fileSystem.writeFileString(file, contents)),
        Effect.mapError(failed(`Could not write ${file}.`)),
      );

  const checkSlug = (slug: string) =>
    isPieceSlug(slug)
      ? Effect.void
      : Effect.fail(
          new StudioVaultError({ reason: "invalid", detail: `"${slug}" is not a piece.` }),
        );

  const summarize = (
    slug: string,
    essay: string,
    files: ReadonlyArray<StudioPieceFile>,
  ): StudioPieceSummary => {
    const { data } = splitFrontmatter(essay);
    const meta = readPieceMeta(data, slug);
    return {
      slug,
      path: pieceFilePath(slug, "essay"),
      title: meta.title,
      status: meta.status,
      primaryFormat: meta.primaryFormat,
      channels: meta.channels,
      pillar: meta.pillar,
      folder: meta.folder,
      scheduledAt: meta.scheduledAt,
      publishedUrls: textList(data.publishedUrls),
      files,
    };
  };

  const readPiece: StudioVault["Service"]["readPiece"] = Effect.fn("StudioVault.readPiece")(
    function* (cwd, slug) {
      yield* checkSlug(slug);
      const [essay, thread, script] = yield* Effect.all(
        (["essay", "thread", "script"] as const).map((file) =>
          readOptional(path.join(cwd, pieceFilePath(slug, file))),
        ),
        { concurrency: 3 },
      );
      if (essay === null || essay === undefined) {
        return yield* new StudioVaultError({
          reason: "not-found",
          detail: `There is no piece "${slug}" in this project.`,
        });
      }
      const files: ReadonlyArray<StudioPieceFile> = [
        "essay",
        ...(thread == null ? [] : (["thread"] as const)),
        ...(script == null ? [] : (["script"] as const)),
      ];
      return {
        summary: summarize(slug, essay, files),
        essay,
        thread: thread ?? null,
        script: script ?? null,
      };
    },
  );

  const pieceSlugs = (cwd: string) =>
    fileSystem.readDirectory(path.join(cwd, STUDIO_VAULT_PATHS.pieces)).pipe(
      Effect.map((names) => names.filter(isPieceSlug).toSorted()),
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed<ReadonlyArray<string>>([])
            : Effect.fail(failed("Could not list the pieces.")(error)),
      }),
    );

  const listPieces: StudioVault["Service"]["listPieces"] = Effect.fn("StudioVault.listPieces")(
    function* ({ cwd, status, due }) {
      const config = yield* readOptional(path.join(cwd, STUDIO_VAULT_PATHS.config));
      if (config === null) return { vault: false, pieces: [] };
      const today = DateTime.formatIsoDateUtc(yield* DateTime.now);
      const read = yield* Effect.forEach(
        yield* pieceSlugs(cwd),
        (slug) =>
          readPiece(cwd, slug).pipe(
            Effect.map(({ summary }) => summary),
            // A folder without an essay is not a piece yet.
            Effect.catchIf(
              (error) => error.reason === "not-found",
              () => Effect.succeed(null),
            ),
          ),
        { concurrency: 8 },
      );
      const pieces = read
        .filter((piece) => piece !== null)
        .filter((piece) => status === undefined || piece.status === status)
        .filter(
          (piece) =>
            due !== true ||
            (piece.status === "scheduled" &&
              piece.scheduledAt !== null &&
              piece.scheduledAt.slice(0, 10) <= today),
        );
      return { vault: true, pieces };
    },
  );

  const createPiece: StudioVault["Service"]["createPiece"] = Effect.fn("StudioVault.createPiece")(
    function* (cwd, input) {
      for (const file of vaultScaffold()) {
        const target = path.join(cwd, file.path);
        if ((yield* readOptional(target)) === null) yield* write(target, file.contents);
      }
      const today = DateTime.formatIsoDateUtc(yield* DateTime.now);
      const slug = uniqueSlug(
        slugifyTitle(input.title) || `draft-${today}`,
        new Set(yield* pieceSlugs(cwd)),
      );
      const source = newPieceSource({
        slug,
        title: input.title,
        dateKey: today,
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.primaryFormat === undefined ? {} : { primaryFormat: input.primaryFormat }),
        ...(input.body === undefined ? {} : { body: `${input.body.trim()}\n` }),
      });
      const parts = splitFrontmatter(source);
      const essay = joinFrontmatter(
        patchFrontmatter(parts.frontmatter, {
          pillar: input.pillar,
          scheduledAt: input.scheduledAt,
        }),
        parts.body,
      );
      yield* write(path.join(cwd, pieceFilePath(slug, "essay")), essay);
      return summarize(slug, essay, ["essay"]);
    },
  );

  const repurpose: StudioVault["Service"]["repurpose"] = Effect.fn("StudioVault.repurpose")(
    function* (cwd, input) {
      const piece = yield* readPiece(cwd, input.slug);
      const relativePath = pieceFilePath(input.slug, input.format);
      const file = path.join(cwd, relativePath);

      if (input.format === "thread") {
        const current = parseThread(piece.thread ?? "");
        const platform = input.platform ?? current.platform;
        if (input.posts === undefined) {
          return {
            path: relativePath,
            written: false,
            essay: piece.essay,
            guidance: THREAD_GUIDANCE,
          };
        }
        const posts = input.posts.map((post) => post.trim()).filter((post) => post.length > 0);
        if (posts.length === 0) {
          return yield* new StudioVaultError({
            reason: "invalid",
            detail: "A thread needs at least one post with words in it.",
          });
        }
        yield* write(file, writeThread(piece.thread ?? "", { platform, posts }));
        return {
          path: relativePath,
          written: true,
          posts: posts.map((post, index) => ({
            index: index + 1,
            length: postLength(post, platform),
            limit: THREAD_POST_LIMITS[platform],
          })),
        };
      }

      if (input.scenes === undefined) {
        return {
          path: relativePath,
          written: false,
          essay: piece.essay,
          guidance: SCRIPT_GUIDANCE,
        };
      }
      const current = parseScript(piece.script ?? "");
      const scenes = input.scenes
        .map((scene) => ({
          title: scene.title?.trim() ?? "",
          visual: scene.visual?.trim() ?? "",
          audio: scene.audio.trim(),
        }))
        .filter((scene) => scene.audio.length > 0 || scene.visual.length > 0);
      if (scenes.length === 0) {
        return yield* new StudioVaultError({
          reason: "invalid",
          detail: "A script needs at least one scene with words in it.",
        });
      }
      yield* write(file, writeScript(piece.script ?? "", { wpm: current.wpm, scenes }));
      return {
        path: relativePath,
        written: true,
        seconds: scenes.reduce((sum, scene) => sum + sceneSeconds(scene, current.wpm), 0),
      };
    },
  );

  const markPublished: StudioVault["Service"]["markPublished"] = Effect.fn(
    "StudioVault.markPublished",
  )(function* ({ cwd, slug, channel, urls }) {
    const piece = yield* readPiece(cwd, slug);
    const parts = splitFrontmatter(piece.essay);
    const frontmatter = patchFrontmatter(parts.frontmatter, {
      status: "published",
      channels: [...new Set([...piece.summary.channels, channel])],
      publishedUrls: [...new Set([...piece.summary.publishedUrls, ...urls])],
    });
    yield* write(
      path.join(cwd, pieceFilePath(slug, "essay")),
      joinFrontmatter(frontmatter, parts.body),
    );
  });

  const writeExport: StudioVault["Service"]["writeExport"] = Effect.fn("StudioVault.writeExport")(
    function* ({ cwd, slug, name, contents }) {
      yield* checkSlug(slug);
      const relativePath = `${STUDIO_VAULT_PATHS.pieces}/${slug}/export/${name}`;
      yield* write(path.join(cwd, relativePath), contents);
      return relativePath;
    },
  );

  return StudioVault.of({
    listPieces,
    createPiece,
    readPiece,
    repurpose,
    markPublished,
    writeExport,
  });
});

export const layer = Layer.effect(StudioVault, make);
