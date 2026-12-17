import {
  OrchestratorMcpFailure,
  StudioConnectInput,
  StudioConnectResult,
  StudioCreatePieceInput,
  StudioListPiecesInput,
  StudioListPiecesResult,
  StudioPieceSummary,
  StudioPublishInput,
  StudioPublishResult,
  StudioRepurposeInput,
  StudioRepurposeResult,
} from "@t3tools/contracts";
import { Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as StudioPublisher from "../../../studio/StudioPublisher.ts";
import * as StudioVault from "../../../studio/StudioVault.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    Project.ProjectService,
    StudioVault.StudioVault,
    StudioPublisher.StudioPublisher,
  ],
};

export const StudioToolkit = Toolkit.make(
  Tool.make("studio_list_pieces", {
    ...shared,
    description:
      "List the writing in this project's Studio vault (`content/pieces`): each piece's title, stage, scheduled day, which forms are written (essay, thread, script) and where it went out. `due: true` keeps only scheduled pieces whose day, in UTC, has come. Also says which publishing channels have a credential.",
    parameters: StudioListPiecesInput,
    success: StudioListPiecesResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false),
  Tool.make("studio_create_piece", {
    ...shared,
    description:
      "Start a piece in the Studio vault: writes `content/pieces/<slug>/index.md` with its frontmatter and returns it. Sets the vault up when the project has none. To keep writing, edit the returned file.",
    parameters: StudioCreatePieceInput,
    success: StudioPieceSummary,
  }).annotate(Tool.Destructive, false),
  Tool.make("studio_repurpose", {
    ...shared,
    description:
      "Write a piece's thread (`thread.md`) or video script (`script.md`) from its essay. Call it first without `posts` or `scenes` to get the essay and the rules, then again with them. Replaces the file that is there. Returns each post's length against the platform's limit, or how long the script runs.",
    parameters: StudioRepurposeInput,
    success: StudioRepurposeResult,
  }).annotate(Tool.Destructive, true),
  Tool.make("studio_publish", {
    ...shared,
    description:
      "Send a piece out. `x` posts thread.md as a thread, `linkedin` posts a `platform: linkedin` thread.md as one post, and `ghost` publishes the essay. `blog`, `substack` and `youtube` write a file under the piece's `export/` folder to publish by hand. Without `confirm: true` nothing is sent and the result is what would go out. A post is public and cannot be taken back, so confirm only when the user asked for this piece to go to this channel, or a scheduled task they set up says to.",
    parameters: StudioPublishInput,
    success: StudioPublishResult,
  })
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, false)
    .annotate(Tool.OpenWorld, true),
  Tool.make("studio_connect", {
    ...shared,
    dependencies: [...shared.dependencies, SecretRequests.SecretRequests],
    description:
      "Store or forget the credential `studio_publish` posts with. Get the value with `request_secret` and pass its `secretRef`; never ask for it in chat. `x`: an OAuth 2.0 user access token that can write posts. `linkedin`: an access token with `w_member_social`, `openid` and `profile`. `ghost`: an Admin API key, with the site's address as `url`. `secretRef: null` forgets the channel.",
    parameters: StudioConnectInput,
    success: StudioConnectResult,
  }).annotate(Tool.Destructive, true),
);
