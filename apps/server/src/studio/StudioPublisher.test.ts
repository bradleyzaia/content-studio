import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as StudioPublisher from "./StudioPublisher.ts";
import * as StudioVault from "./StudioVault.ts";

interface Sent {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

const decoder = new TextDecoder();

const layerPublisher = (sent: Ref.Ref<ReadonlyArray<Sent>>) =>
  StudioPublisher.layer.pipe(
    Layer.provideMerge(StudioVault.layer),
    Layer.provide(
      ServerSecretStore.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-studio-publish-test-" })),
      ),
    ),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Ref.modify(sent, (all) => {
            const body: unknown =
              request.body._tag === "Uint8Array"
                ? JSON.parse(decoder.decode(request.body.body))
                : null;
            return [
              HttpClientResponse.fromWeb(
                request,
                Response.json({ data: { id: `post-${all.length + 1}` } }, { status: 201 }),
              ),
              [...all, { url: request.url, authorization: request.headers.authorization, body }],
            ];
          }),
        ),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

it.effect("posts a thread only once the caller confirms, and only with a stored credential", () =>
  Effect.gen(function* () {
    const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
    yield* Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const vault = yield* StudioVault.StudioVault;
      const publisher = yield* StudioPublisher.StudioPublisher;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-studio-vault-test-" });

      const piece = yield* vault.createPiece(cwd, {
        title: "Pricing page",
        body: "We rewrote the pricing page.",
        status: "scheduled",
        scheduledAt: "2020-01-01",
      });
      yield* vault.repurpose(cwd, {
        slug: piece.slug,
        format: "thread",
        posts: ["We rewrote the pricing page.", "Here is what moved."],
      });
      assert.deepEqual((yield* vault.listPieces({ cwd, due: true })).pieces, []);
      yield* TestClock.setTime(Date.UTC(2020, 0, 1, 0, 5));
      assert.deepEqual(
        (yield* vault.listPieces({ cwd, due: true })).pieces.map((entry) => entry.slug),
        [piece.slug],
      );

      const preview = yield* publisher.publish(cwd, { slug: piece.slug, channel: "x" });
      assert.isFalse(preview.published);
      assert.deepEqual(preview.preview, ["We rewrote the pricing page.", "Here is what moved."]);

      const unconnected = yield* publisher
        .publish(cwd, { slug: piece.slug, channel: "x", confirm: true })
        .pipe(Effect.flip);
      assert.strictEqual(unconnected._tag, "StudioPublishError");
      assert.deepEqual(yield* Ref.get(sent), []);

      yield* publisher.connect({ channel: "x", secret: "x-token" });
      assert.deepEqual(yield* publisher.connected, ["x"]);
      const published = yield* publisher.publish(cwd, {
        slug: piece.slug,
        channel: "x",
        confirm: true,
      });
      assert.isTrue(published.published);
      assert.deepEqual(yield* Ref.get(sent), [
        {
          url: "https://api.x.com/2/tweets",
          authorization: "Bearer x-token",
          body: { text: "We rewrote the pricing page." },
        },
        {
          url: "https://api.x.com/2/tweets",
          authorization: "Bearer x-token",
          body: { text: "Here is what moved.", reply: { in_reply_to_tweet_id: "post-1" } },
        },
      ]);

      const index = yield* fileSystem.readFileString(
        path.join(cwd, "content", "pieces", piece.slug, "index.md"),
      );
      assert.include(index, "status: published");
      assert.include(index, "https://x.com/i/status/post-1");
      assert.notInclude(index, "x-token");

      yield* publisher.disconnect("x");
      assert.deepEqual(yield* publisher.connected, []);
    }).pipe(Effect.provide(layerPublisher(sent)));
  }).pipe(Effect.scoped),
);
