import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { type PieceFile, pieceFilePath } from "@t3tools/shared/studio/formats";
import { PIECE_STATUSES, pieceIndexPath, readPieceMeta } from "@t3tools/shared/studio/vault";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, PenLineIcon, PlusIcon } from "lucide-react";

import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { StudioDocument, type StudioFrontmatter } from "./StudioDocument";
import { patchStudioFrontmatter } from "./studioDocumentSession";
import { StudioDrafts } from "./StudioDrafts";
import { StudioExport } from "./StudioExport";
import { PieceFormatMenu, usePieceStatusLabels } from "./StudioPieceChrome";
import { StudioScript } from "./StudioScript";
import { StudioSplit } from "./StudioSplit";
import { StudioThread } from "./StudioThread";
import type { StudioVaultRef, VaultPiece } from "./studioVault";
import { useStudioAgentHandoff } from "./useStudioAgentHandoff";

function PieceStatusMenu(props: { readonly frontmatter: StudioFrontmatter }) {
  const gt = useGT();
  const labels = usePieceStatusLabels();
  const status = readPieceMeta(props.frontmatter.data, "").status;
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="compact" variant="ghost" />}
        aria-label={gt`Stage: ${{ stage: labels[status] }}`}
      >
        {labels[status]}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={status}
          onValueChange={(value) => props.frontmatter.patch({ status: value })}
        >
          {PIECE_STATUSES.map((value) => (
            <MenuRadioItem key={value} value={value} closeOnClick>
              {labels[value]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** Write mode: the vault's pieces beside one of them, open as a page. */
export function StudioWrite(props: {
  readonly vault: StudioVaultRef;
  readonly project: { readonly environmentId: EnvironmentId; readonly id: ProjectId };
  readonly pieces: ReadonlyArray<VaultPiece>;
  readonly folders: ReadonlyArray<string>;
  /** The open piece. It may be newer than the list. */
  readonly slug: string | null;
  /** Which of the open piece's forms is on the page. */
  readonly format: PieceFile;
  readonly browsing: boolean;
  readonly creating: boolean;
  readonly autoFocus: boolean;
  readonly onBrowse: () => void;
  readonly onOpen: (slug: string) => void;
  readonly onFormat: (format: PieceFile) => void;
  readonly onNewDraft: (folder: string | null) => void;
  readonly onDelete: (slug: string) => void;
}) {
  const gt = useGT();
  const { vault, slug } = props;
  const handoff = useStudioAgentHandoff(props.project);
  const path = slug === null ? null : pieceIndexPath(slug);
  const formatMenu = <PieceFormatMenu value={props.format} onChange={props.onFormat} />;

  return (
    <StudioSplit
      railLabel={gt({ context: "heading of the list of pieces of writing" })`Drafts`}
      browseLabel={<T context="link back to the list of pieces of writing">All drafts</T>}
      browsing={props.browsing || (slug === null && props.pieces.length > 0)}
      onBrowse={props.onBrowse}
      rail={
        <StudioDrafts
          vault={vault}
          pieces={props.pieces}
          folders={props.folders}
          slug={slug}
          creating={props.creating}
          onOpen={props.onOpen}
          onNewDraft={props.onNewDraft}
          onDelete={props.onDelete}
        />
      }
    >
      {path === null ? (
        props.pieces.length === 0 ? (
          <div data-studio-canvas="" className="flex min-h-0 flex-1">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PenLineIcon />
                </EmptyMedia>
                <EmptyTitle>
                  <T>A blank page is waiting</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>Start a draft and it is kept as a Markdown file in this project.</T>
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button disabled={props.creating} onClick={() => props.onNewDraft(null)}>
                  <PlusIcon />
                  <T>New draft</T>
                </Button>
              </EmptyContent>
            </Empty>
          </div>
        ) : null
      ) : slug !== null && props.format === "thread" ? (
        <StudioThread
          key={slug}
          vault={vault}
          slug={slug}
          author={gt({
            context: "stands in for the writer's name above a preview of their post",
          })`You`}
          renderLead={formatMenu}
          onAgentPrompt={(prompt) =>
            void handoff({ relativePath: pieceFilePath(slug, "thread"), prompt })
          }
        />
      ) : slug !== null && props.format === "script" ? (
        <StudioScript
          key={slug}
          vault={vault}
          slug={slug}
          renderLead={formatMenu}
          onAgentPrompt={(prompt) =>
            void handoff({ relativePath: pieceFilePath(slug, "script"), prompt })
          }
        />
      ) : (
        <StudioDocument
          key={path}
          vault={vault}
          projectId={props.project.id}
          relativePath={path}
          titled
          placeholder={gt({ context: "placeholder on an empty page of writing" })`Start writing…`}
          surface="page"
          autoFocus={props.autoFocus}
          renderActions={(frontmatter) =>
            frontmatter.exists && slug !== null ? (
              <>
                {formatMenu}
                <PieceStatusMenu frontmatter={frontmatter} />
                <StudioExport vault={vault} slug={slug} frontmatter={frontmatter} />
              </>
            ) : null
          }
          onAgentPrompt={(prompt, frontmatter) => {
            const known =
              typeof frontmatter.data.threadId === "string" ? frontmatter.data.threadId : null;
            void handoff({ relativePath: path, prompt, threadId: known }).then((threadId) => {
              if (threadId !== null && threadId !== known) {
                patchStudioFrontmatter(vault, path, { threadId });
              }
            });
          }}
        />
      )}
    </StudioSplit>
  );
}
