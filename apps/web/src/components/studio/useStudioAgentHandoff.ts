import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, type ProjectId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useRightPanelStore } from "~/rightPanelStore";
import { readThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

import { appendComposerPrompt } from "./studioAgent";

export interface StudioAgentHandoff {
  /** The vault file to open beside the thread, when the prompt is about one. */
  readonly relativePath?: string;
  readonly prompt: string;
  /** The thread this file was last worked on in, from its frontmatter. */
  readonly threadId?: string | null;
}

/**
 * Hands a prompt about a vault file to the agent: the thread opens with the prompt in its
 * composer and the file beside it. A file goes back to its own thread while that thread exists.
 * New threads work in the project folder itself, where the vault lives, never in a worktree.
 * Resolves to the thread to remember for the file, or null when none could be opened.
 */
export function useStudioAgentHandoff(project: {
  readonly environmentId: EnvironmentId;
  readonly id: ProjectId;
}) {
  const handleNewThread = useNewThreadHandler();
  const navigate = useNavigate();

  return async (handoff: StudioAgentHandoff): Promise<string | null> => {
    const panels = useRightPanelStore.getState();
    if (handoff.threadId) {
      const ref = scopeThreadRef(project.environmentId, ThreadId.make(handoff.threadId));
      const shell = readThreadShell(ref);
      if (shell !== null && shell.archivedAt === null) {
        appendComposerPrompt(ref, handoff.prompt);
        if (handoff.relativePath !== undefined) panels.openStudio(ref, handoff.relativePath);
        await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
        return handoff.threadId;
      }
    }
    const created = await handleNewThread(scopeProjectRef(project.environmentId, project.id), {
      envMode: "local",
    });
    if (created === null) return null;
    appendComposerPrompt(created.draftId, handoff.prompt);
    if (handoff.relativePath !== undefined) {
      panels.openStudio(
        scopeThreadRef(project.environmentId, created.threadId),
        handoff.relativePath,
      );
    }
    return created.threadId;
  };
}
