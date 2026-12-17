import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { PieceFile } from "@t3tools/shared/studio/formats";
import {
  journalDateKeyFromPath,
  journalEntryPath,
  pieceFolderPath,
  pieceSlugFromPath,
  titleFromMarkdown,
  todayKey,
} from "@t3tools/shared/studio/vault";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { FeatherIcon, FolderPlusIcon, UnplugIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { registerCommands } from "~/shortcuts/dispatcher";
import { useProjects } from "~/state/entities";

import { useEnvironmentLookups } from "../CommandPaletteLookups";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { studioExtractPrompt } from "./studioAgent";
import { isStudioChord } from "./StudioDocument";
import { patchStudioFrontmatter, studioDocumentsClosed } from "./studioDocumentSession";
import { StudioJournal } from "./StudioJournal";
import { StudioMapMode } from "./StudioMapMode";
import { StudioPipeline } from "./StudioPipeline";
import { StudioTalk } from "./StudioTalk";
import { useStudioPreferencesStore } from "./studioPreferencesStore";
import {
  createMap,
  createPiece,
  initVault,
  type StudioVaultRef,
  trashPiece,
  vaultFailureMessage,
} from "./studioVault";
import { refreshStudioVaultIndex, useStudioVaultIndex } from "./studioVaultIndex";
import { StudioWrite } from "./StudioWrite";
import { useStudioAgentHandoff } from "./useStudioAgentHandoff";

export const STUDIO_MODES = ["write", "journal", "talk", "map", "pipeline"] as const;
export type StudioMode = (typeof STUDIO_MODES)[number];

export interface StudioSearch {
  readonly env?: string | undefined;
  readonly project?: string | undefined;
  /** Write when unset. */
  readonly mode?: Exclude<StudioMode, "write"> | undefined;
  /** The open piece's folder name. */
  readonly piece?: string | undefined;
  /** The open journal day, as `YYYY-MM-DD`. */
  readonly day?: string | undefined;
  /** The open map's name. */
  readonly map?: string | undefined;
  /** The form of the open piece on the page. Its essay when unset. */
  readonly format?: Exclude<PieceFile, "essay"> | undefined;
}

const projectKey = (project: EnvironmentProject) => `${project.environmentId}:${project.id}`;

export function StudioPage() {
  const search = useSearch({ from: "/_chat/studio" });
  const navigate = useNavigate();
  const gt = useGT();
  const projects = useProjects().filter((project) => project.isScratch !== true);
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const lastProjectKey = useStudioPreferencesStore((store) => store.lastProjectKey);
  const setLastProjectKey = useStudioPreferencesStore((store) => store.setLastProjectKey);
  const project =
    projects.find(
      (candidate) => candidate.environmentId === search.env && candidate.id === search.project,
    ) ??
    projects.find((candidate) => projectKey(candidate) === lastProjectKey) ??
    projects[0] ??
    null;
  const mode: StudioMode = search.mode ?? "write";

  const open = (target: EnvironmentProject, next: Omit<StudioSearch, "env" | "project">) =>
    void navigate({
      to: "/studio",
      search: { env: target.environmentId, project: target.id, ...next },
    });

  return (
    <SidebarInset
      {...workspaceAreaProps("studio", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Studio breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="name of the writing workspace">Studio</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {project !== null && projects.length > 1 ? (
            <Select
              value={projectKey(project)}
              onValueChange={(value) => {
                const next = projects.find((candidate) => projectKey(candidate) === value);
                if (!next) return;
                setLastProjectKey(projectKey(next));
                open(next, { mode: search.mode });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto max-w-56"
                aria-label={gt({ context: "the project whose writing is shown" })`Project`}
              >
                <SelectValue>{project.title}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projects.map((candidate) => {
                  const namesakes = projects.filter(
                    (other) => other !== candidate && other.title === candidate.title,
                  );
                  const machine = namesakes.some(
                    (other) => other.environmentId !== candidate.environmentId,
                  )
                    ? projectEnvironmentLocationById.get(candidate.environmentId)?.label
                    : undefined;
                  return (
                    <SelectItem key={projectKey(candidate)} value={projectKey(candidate)}>
                      {candidate.title}
                      {namesakes.length > 0 ? (
                        <span className="ms-2 text-xs text-muted-foreground">
                          {machine === undefined ? null : `${machine} · `}
                          {candidate.workspaceRoot}
                        </span>
                      ) : null}
                    </SelectItem>
                  );
                })}
              </SelectPopup>
            </Select>
          ) : null}
          {project === null ? null : (
            <ToggleGroup
              aria-label={gt`Studio mode`}
              size="sm"
              value={[mode]}
              onValueChange={(next) => {
                const picked = STUDIO_MODES.find((candidate) => candidate === next[0]);
                if (picked === undefined) return;
                open(project, picked === "write" ? {} : { mode: picked });
              }}
            >
              <Toggle value="write">
                <T context="Studio mode for writing pieces">Write</T>
              </Toggle>
              <Toggle value="journal">
                <T context="Studio mode for the daily journal">Journal</T>
              </Toggle>
              <Toggle value="talk">
                <T context="Studio mode for talking an idea through with an agent">Talk</T>
              </Toggle>
              <Toggle value="map">
                <T context="Studio mode for the mind map">Map</T>
              </Toggle>
              <Toggle value="pipeline">
                <T context="Studio mode for the board and calendar of every piece">Pipeline</T>
              </Toggle>
            </ToggleGroup>
          )}
        </WorkspacePageHeader>
        {project === null ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderPlusIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Add a project to start writing</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>
                  Studio keeps your journal and drafts as Markdown files inside a project. Add one
                  from the sidebar, then come back.
                </T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <StudioWorkspace
            key={projectKey(project)}
            project={project}
            mode={mode}
            piece={search.piece}
            day={search.day}
            map={search.map}
            format={search.format}
            onOpen={(next) => open(project, next)}
          />
        )}
      </div>
    </SidebarInset>
  );
}

function StudioWorkspace(props: {
  readonly project: EnvironmentProject;
  readonly mode: StudioMode;
  readonly piece: string | undefined;
  readonly day: string | undefined;
  readonly map: string | undefined;
  readonly format: Exclude<PieceFile, "essay"> | undefined;
  readonly onOpen: (next: Omit<StudioSearch, "env" | "project">) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { project, mode } = props;
  const vault: StudioVaultRef = {
    environmentId: project.environmentId,
    cwd: project.workspaceRoot,
  };
  const index = useStudioVaultIndex(vault);
  const handoff = useStudioAgentHandoff(project);
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState<"setup" | "draft" | "extract" | "map" | null>(null);
  const [freshPiece, setFreshPiece] = useState<string | null>(null);
  const ready = index.status === "ready";
  const today = todayKey();
  const day = props.day !== undefined && journalEntryPath(props.day) !== null ? props.day : today;
  // A deleted piece leaves the lists at once; its folder moves when its last save has landed.
  const [trashed, setTrashed] = useState<ReadonlyArray<string>>([]);
  const pieces = index.pieces.filter((piece) => !trashed.includes(piece.slug));
  const slug =
    (props.piece !== undefined && !trashed.includes(props.piece) ? props.piece : undefined) ??
    pieces[0]?.slug ??
    null;

  const reportFailure = (title: string, result: AtomCommandResult<unknown, unknown>) =>
    toastManager.add({
      type: "error",
      title,
      description: vaultFailureMessage(result, m) ?? undefined,
    });

  const setUp = async () => {
    if (busy !== null) return;
    setBusy("setup");
    const failure = await initVault(vault);
    if (failure !== null) reportFailure(gt`Could not set up Studio`, failure);
    await refreshStudioVaultIndex(vault);
    setBusy(null);
  };

  const newDraft = async (folder: string | null = null) => {
    if (busy !== null) return;
    setBusy("draft");
    const created = await createPiece(vault, {
      title: "",
      dateKey: today,
      ...(folder === null ? {} : { folder }),
    });
    setBusy(null);
    if ("failure" in created) {
      reportFailure(gt`Could not start a draft`, created.failure);
      return;
    }
    void refreshStudioVaultIndex(vault);
    const createdSlug = pieceSlugFromPath(created.path);
    setFreshPiece(createdSlug);
    setBrowsing(false);
    props.onOpen({ piece: createdSlug ?? undefined });
  };

  const deleteDraft = async (target: string) => {
    setTrashed((current) => [...current, target]);
    if (props.piece === target) props.onOpen({});
    await studioDocumentsClosed(vault, pieceFolderPath(target));
    const failure = await trashPiece(vault, target);
    if (failure !== null) reportFailure(gt`Could not delete the draft`, failure);
    await refreshStudioVaultIndex(vault);
    setTrashed((current) => current.filter((other) => other !== target));
  };

  const extract = async (journalPath: string, body: string) => {
    if (busy !== null) return;
    setBusy("extract");
    const created = await createPiece(vault, {
      title: titleFromMarkdown(body),
      dateKey: today,
      status: "extracting",
      sourceJournal: journalPath,
    });
    if ("failure" in created) {
      setBusy(null);
      reportFailure(gt`Could not start a piece from this entry`, created.failure);
      return;
    }
    void refreshStudioVaultIndex(vault);
    const threadId = await handoff({
      relativePath: created.path,
      prompt: studioExtractPrompt(journalPath, created.path),
    });
    setBusy(null);
    if (threadId !== null) {
      patchStudioFrontmatter(vault, created.path, { threadId });
      return;
    }
    // No thread could be opened, so the new piece opens here instead.
    props.onOpen({ piece: pieceSlugFromPath(created.path) ?? undefined });
  };

  const newMap = async (name: string) => {
    if (busy !== null) return;
    setBusy("map");
    const created = await createMap(vault, { name, dateKey: today });
    setBusy(null);
    if ("failure" in created) {
      reportFailure(gt`Could not start a map`, created.failure);
      return;
    }
    void refreshStudioVaultIndex(vault);
    setBrowsing(false);
    props.onOpen({ mode: "map", map: created.name });
  };

  /** A card on a map that points at a journal entry or a piece opens it in its own mode. */
  const openVaultFile = (relativePath: string) => {
    const piece = pieceSlugFromPath(relativePath);
    const entry = journalDateKeyFromPath(relativePath);
    if (piece !== null) props.onOpen({ piece });
    else if (entry !== null) props.onOpen({ mode: "journal", day: entry });
  };

  const openDay = (next: string) => {
    setBrowsing(false);
    props.onOpen({ mode: "journal", ...(next === today ? {} : { day: next }) });
  };

  const onPageKey = useEffectEvent((event: KeyboardEvent): boolean => {
    // Until the vault is ready these chords keep their meaning in the rest of the app.
    if (!ready) return false;
    const chord = isStudioChord(event, "KeyJ")
      ? "today"
      : isStudioChord(event, "KeyN")
        ? "draft"
        : null;
    if (chord === null) return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return true;
    if (chord === "today") openDay(today);
    else void newDraft();
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers Studio's chords with the app's shortcut dispatcher while the page is on screen
  useEffect(() => registerCommands({}, { capture: true, onKeyDown: onPageKey }), []);

  if (index.status === "loading") {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (index.status === "unavailable") {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UnplugIcon />
          </EmptyMedia>
          <EmptyTitle>
            <T>Could not read this project</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>The machine it lives on may be offline. Your writing is safe in its files.</T>
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={() => void refreshStudioVaultIndex(vault)}>
            <T>Try again</T>
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  if (index.status === "missing") {
    return (
      <Empty size="hero">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FeatherIcon />
          </EmptyMedia>
          <EmptyTitle>{gt`A place to write in ${{ project: project.title }}`}</EmptyTitle>
          <EmptyDescription>
            <T>
              Studio keeps your journal, your drafts and your voice as plain Markdown in a{" "}
              <code>content</code> folder of this project, in Git beside everything else. Agents
              read and edit the same files.
            </T>
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button disabled={busy !== null} onClick={() => void setUp()}>
            {busy === "setup" ? <Spinner /> : <FeatherIcon />}
            <T>Set up Studio</T>
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  if (mode === "talk") {
    return (
      <StudioTalk
        project={project}
        modes={index.talkModes}
        pieces={pieces}
        journalDays={index.journalDays}
        today={today}
      />
    );
  }

  if (mode === "map") {
    return (
      <StudioMapMode
        vault={vault}
        project={project}
        maps={index.maps}
        pieces={pieces}
        journalDays={index.journalDays}
        name={props.map ?? index.maps[0] ?? null}
        browsing={browsing}
        creating={busy === "map"}
        onBrowse={() => setBrowsing(true)}
        onOpen={(next) => {
          setBrowsing(false);
          props.onOpen({ mode: "map", map: next });
        }}
        onCreate={(name) => void newMap(name)}
        onOpenFile={openVaultFile}
      />
    );
  }

  if (mode === "pipeline") {
    return (
      <StudioPipeline
        vault={vault}
        pieces={pieces}
        today={today}
        creating={busy === "draft"}
        onOpen={(next) => props.onOpen({ piece: next })}
        onNewDraft={() => void newDraft()}
        onAgentPrompt={(prompt) => void handoff({ prompt })}
      />
    );
  }

  return mode === "journal" ? (
    <StudioJournal
      vault={vault}
      project={project}
      journalDays={index.journalDays}
      day={day}
      today={today}
      browsing={browsing}
      extracting={busy === "extract"}
      onBrowse={() => setBrowsing(true)}
      onOpenDay={openDay}
      onExtract={(journalPath, body) => void extract(journalPath, body)}
    />
  ) : (
    <StudioWrite
      vault={vault}
      project={project}
      pieces={pieces}
      folders={index.folders}
      slug={slug}
      format={props.format ?? "essay"}
      browsing={browsing}
      creating={busy === "draft"}
      autoFocus={slug !== null && slug === freshPiece}
      onBrowse={() => setBrowsing(true)}
      onOpen={(next) => {
        setBrowsing(false);
        props.onOpen({ piece: next });
      }}
      onFormat={(next) => {
        if (slug !== null) {
          props.onOpen({ piece: slug, ...(next === "essay" ? {} : { format: next }) });
        }
      }}
      onNewDraft={(folder) => void newDraft(folder)}
      onDelete={(target) => void deleteDraft(target)}
    />
  );
}
