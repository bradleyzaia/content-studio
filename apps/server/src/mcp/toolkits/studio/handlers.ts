import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Project from "../../../project/ProjectService.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as StudioPublisher from "../../../studio/StudioPublisher.ts";
import * as StudioVault from "../../../studio/StudioVault.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readThread, unavailable } from "../../threadAccess.ts";
import { StudioToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** The folder the calling thread works in, which is where its vault is. */
const workspace = Effect.gen(function* () {
  const {
    projection: { thread },
  } = yield* readThread();
  const projects = yield* Project.ProjectService;
  const project = yield* projects.getById(thread.projectId).pipe(Effect.mapError(unavailable));
  if (Option.isNone(project)) return yield* invalid("The project was not found.");
  return {
    cwd: thread.worktreePath ?? project.value.workspaceRoot,
    projectId: thread.projectId,
  };
});

const refused = (error: StudioVault.StudioVaultError | StudioPublisher.StudioPublishError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "io" || error.reason === "storage" || error.reason === "unreachable"
        ? "orchestration_error"
        : "invalid_request",
    message: error.message,
  });

const handlers = {
  studio_list_pieces: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { cwd } = yield* workspace;
      const vault = yield* StudioVault.StudioVault;
      const publisher = yield* StudioPublisher.StudioPublisher;
      const listed = yield* vault.listPieces({ cwd, ...input }).pipe(Effect.mapError(refused));
      const connected = yield* publisher.connected.pipe(Effect.mapError(refused));
      return { ...listed, connected };
    }),
  ),
  studio_create_piece: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { cwd } = yield* workspace;
      const vault = yield* StudioVault.StudioVault;
      return yield* vault.createPiece(cwd, input).pipe(Effect.mapError(refused));
    }),
  ),
  studio_repurpose: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { cwd } = yield* workspace;
      const vault = yield* StudioVault.StudioVault;
      return yield* vault.repurpose(cwd, input).pipe(Effect.mapError(refused));
    }),
  ),
  studio_publish: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const { cwd } = yield* workspace;
        const publisher = yield* StudioPublisher.StudioPublisher;
        return yield* publisher.publish(cwd, input).pipe(Effect.mapError(refused));
      }),
    { linkedCallers: { refused: "publish from Studio" } },
  ),
  studio_connect: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const { projectId } = yield* workspace;
        const publisher = yield* StudioPublisher.StudioPublisher;
        if (input.secretRef === null) {
          yield* publisher.disconnect(input.channel).pipe(Effect.mapError(refused));
        } else {
          const secretRequests = yield* SecretRequests.SecretRequests;
          const secret = yield* secretRequests
            .consume({ ref: input.secretRef, projectId })
            .pipe(Effect.mapError((error) => invalid(error.message)));
          yield* publisher
            .connect({ channel: input.channel, secret, url: input.url })
            .pipe(Effect.mapError(refused));
        }
        return { connected: yield* publisher.connected.pipe(Effect.mapError(refused)) };
      }),
    { linkedCallers: { refused: "change Studio's publishing channels" } },
  ),
} satisfies McpToolAccess.Handlers<typeof StudioToolkit.tools>;

export const layer = McpToolAccess.toLayer(StudioToolkit, handlers);
