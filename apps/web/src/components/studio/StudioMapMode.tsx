import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { mapPath } from "@t3tools/shared/studio/vault";
import { T, useGT } from "gt-react";
import { PlusIcon, WaypointsIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { StudioMap } from "./StudioMap";
import { StudioRailHeading, StudioRailRow, StudioSplit } from "./StudioSplit";
import type { StudioVaultRef, VaultPiece } from "./studioVault";
import { useStudioAgentHandoff } from "./useStudioAgentHandoff";

/** Map mode: the vault's mind maps beside one of them, open on its canvas. */
export function StudioMapMode(props: {
  readonly vault: StudioVaultRef;
  readonly project: { readonly environmentId: EnvironmentId; readonly id: ProjectId };
  /** Map names, in alphabetical order. */
  readonly maps: ReadonlyArray<string>;
  readonly pieces: ReadonlyArray<VaultPiece>;
  readonly journalDays: ReadonlyArray<string>;
  /** The open map. It may be newer than the list. */
  readonly name: string | null;
  readonly browsing: boolean;
  readonly creating: boolean;
  readonly onBrowse: () => void;
  readonly onOpen: (name: string) => void;
  readonly onCreate: (name: string) => void;
  readonly onOpenFile: (relativePath: string) => void;
}) {
  const gt = useGT();
  const { name } = props;
  const handoff = useStudioAgentHandoff(props.project);
  const [naming, setNaming] = useState(false);
  const path = name === null ? null : mapPath(name);
  const names = name === null || props.maps.includes(name) ? props.maps : [name, ...props.maps];

  return (
    <StudioSplit
      railLabel={gt({ context: "heading of the list of mind maps" })`Maps`}
      browseLabel={<T context="link back to the list of mind maps">All maps</T>}
      browsing={props.browsing || (name === null && props.maps.length > 0)}
      onBrowse={props.onBrowse}
      rail={
        <>
          <StudioRailHeading
            action={
              <SharedTooltipTrigger
                label={gt`New map`}
                side="bottom"
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`New map`}
                    disabled={props.creating}
                    onClick={() => setNaming(true)}
                  />
                }
              >
                <PlusIcon />
              </SharedTooltipTrigger>
            }
          >
            <T context="heading of the list of mind maps">Maps</T>
          </StudioRailHeading>
          {naming ? (
            <div className="px-2 pb-1">
              <input
                autoFocus
                aria-label={gt`Name of the new map`}
                placeholder={gt`Name this map`}
                className="h-8 w-full rounded-md border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring"
                onBlur={() => setNaming(false)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    setNaming(false);
                  }
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  props.onCreate(event.currentTarget.value);
                  setNaming(false);
                }}
              />
            </div>
          ) : null}
          {names.length === 0 && !naming ? (
            <p className="px-4 text-xs text-muted-foreground">
              <T>No maps yet.</T>
            </p>
          ) : (
            <ul className="flex flex-col gap-px px-2 pb-4">
              {names.map((candidate) => (
                <li key={candidate}>
                  <StudioRailRow
                    current={candidate === name}
                    title={candidate}
                    onClick={() => props.onOpen(candidate)}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      }
    >
      {path === null ? (
        <div data-studio-canvas="" className="flex min-h-0 flex-1">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <WaypointsIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Lay your thinking out</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>
                  Drop ideas as cards, pull in journal entries and drafts, draw what leads to what,
                  then hand a cluster to an agent to find the piece in it.
                </T>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button disabled={props.creating} onClick={() => props.onCreate("")}>
                <PlusIcon />
                <T>New map</T>
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : (
        <StudioMap
          key={path}
          vault={props.vault}
          relativePath={path}
          pieces={props.pieces}
          journalDays={props.journalDays}
          onOpenFile={props.onOpenFile}
          onAgentPrompt={(prompt) => void handoff({ relativePath: path, prompt })}
        />
      )}
    </StudioSplit>
  );
}
