import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { pieceFileFromPath } from "@t3tools/shared/studio/formats";
import {
  journalDateKeyFromPath,
  mapNameFromPath,
  pieceSlugFromPath,
  todayKey,
} from "@t3tools/shared/studio/vault";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FeatherIcon, GemIcon } from "lucide-react";

import { useComposerHandleContext } from "~/composerHandleContext";
import { useProjects } from "~/state/entities";

import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { type StudioCrystallizeTarget, studioCrystallizePrompt } from "./studioAgent";
import { StudioDocument } from "./StudioDocument";
import { StudioMap } from "./StudioMap";
import { StudioScript } from "./StudioScript";
import { StudioThread } from "./StudioThread";

/**
 * A vault file beside the thread that is working on it. Actions on a highlighted passage go to
 * this thread's composer.
 */
export default function StudioPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
  readonly workspaceRoot: string;
  readonly relativePath: string;
  readonly refreshKey: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const composer = useComposerHandleContext();
  const { relativePath } = props;
  const piece = pieceSlugFromPath(relativePath);
  const day = journalDateKeyFromPath(relativePath);
  // Studio's own page shows the project folder, which a thread in a worktree is not working in.
  const project = useProjects().find(
    (candidate) =>
      candidate.environmentId === props.environmentId &&
      candidate.id === props.projectId &&
      candidate.workspaceRoot === props.workspaceRoot,
  );

  const crystallize = (target: StudioCrystallizeTarget) =>
    composer?.current?.insertTextAtEnd(studioCrystallizePrompt(target, relativePath, todayKey()), {
      ensureLeadingBoundary: true,
    });

  if (mapNameFromPath(relativePath) !== null) {
    return (
      <StudioMap
        key={relativePath}
        vault={{ environmentId: props.environmentId, cwd: props.workspaceRoot }}
        relativePath={relativePath}
        refreshKey={props.refreshKey}
        onAgentPrompt={(prompt) =>
          composer?.current?.insertTextAtEnd(prompt, { ensureLeadingBoundary: true })
        }
      />
    );
  }

  const pieceFile = pieceFileFromPath(relativePath);
  if (pieceFile?.file === "thread") {
    return (
      <StudioThread
        key={relativePath}
        vault={{ environmentId: props.environmentId, cwd: props.workspaceRoot }}
        slug={pieceFile.slug}
        author={gt({
          context: "stands in for the writer's name above a preview of their post",
        })`You`}
        renderLead={null}
        onAgentPrompt={(prompt) =>
          composer?.current?.insertTextAtEnd(prompt, { ensureLeadingBoundary: true })
        }
      />
    );
  }
  if (pieceFile?.file === "script") {
    return (
      <StudioScript
        key={relativePath}
        vault={{ environmentId: props.environmentId, cwd: props.workspaceRoot }}
        slug={pieceFile.slug}
        renderLead={null}
        onAgentPrompt={(prompt) =>
          composer?.current?.insertTextAtEnd(prompt, { ensureLeadingBoundary: true })
        }
      />
    );
  }

  return (
    <StudioDocument
      key={relativePath}
      vault={{ environmentId: props.environmentId, cwd: props.workspaceRoot }}
      projectId={props.projectId ?? null}
      relativePath={relativePath}
      refreshKey={props.refreshKey}
      titled={piece !== null}
      placeholder={gt({ context: "placeholder on an empty page of writing" })`Start writing…`}
      surface="panel"
      renderActions={() => (
        <>
          <Menu>
            <SharedTooltipTrigger
              label={gt`Have the agent distill this conversation into your vault`}
              side="bottom"
              render={<MenuTrigger render={<Button size="compact" variant="ghost" />} />}
            >
              <GemIcon />
              <T context="button that turns a conversation into saved writing">Crystallize</T>
            </SharedTooltipTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => crystallize("page")}>
                <T>Into this page</T>
              </MenuItem>
              <MenuItem onClick={() => crystallize("draft")}>
                <T>Into a new draft</T>
              </MenuItem>
              <MenuItem onClick={() => crystallize("map")}>
                <T>Into a mind map</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
          {project && (piece !== null || day !== null) ? (
            <SharedTooltipTrigger
              label={gt`Open in Studio`}
              side="bottom"
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Open in Studio`}
                  onClick={() =>
                    void navigate({
                      to: "/studio",
                      search: {
                        env: project.environmentId,
                        project: project.id,
                        ...(piece !== null
                          ? { piece }
                          : {
                              mode: "journal" as const,
                              ...(day === todayKey() ? {} : { day: day ?? undefined }),
                            }),
                      },
                    })
                  }
                />
              }
            >
              <FeatherIcon />
            </SharedTooltipTrigger>
          ) : null}
        </>
      )}
      onAgentPrompt={(prompt) =>
        composer?.current?.insertTextAtEnd(prompt, { ensureLeadingBoundary: true })
      }
    />
  );
}
