import type { ProjectId } from "@t3tools/contracts";
import {
  type FrontmatterData,
  joinFrontmatter,
  patchFrontmatter,
  splitFrontmatter,
} from "@t3tools/shared/studio/frontmatter";
import { countMarkdownWords, readingMinutes, vaultFileLabel } from "@t3tools/shared/studio/vault";
import { part, plural, T, useGT } from "gt-react";
import {
  CodeIcon,
  FocusIcon,
  Maximize2Icon,
  Minimize2Icon,
  Volume2Icon,
  VolumeOffIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { isMacPlatform } from "~/lib/utils";
import { cn } from "~/lib/utils";
import { registerCommands } from "~/shortcuts/dispatcher";

import { ESCAPE_LAYER_SELECTOR } from "../chat/composerFocusRedirect";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { Toggle } from "../ui/toggle";
import { type StudioAgentAction, studioPassagePrompt } from "./studioAgent";
import type { StudioAmbience } from "./studioAmbience";
import { useStudioDocument } from "./studioDocumentSession";
import { StudioEditor, type StudioEditorHandle } from "./StudioEditor";
import { useStudioPreferencesStore } from "./studioPreferencesStore";
import type { StudioVaultRef } from "./studioVault";
import { StudioDictationControls, useStudioDictation } from "./useStudioDictation";

import "./studio.css";

export interface StudioFrontmatter {
  readonly data: FrontmatterData;
  readonly body: string;
  /** False until the file has been written for the first time. */
  readonly exists: boolean;
  /** Sets frontmatter keys; `undefined` removes one. */
  readonly patch: (patch: Readonly<Record<string, unknown>>) => void;
}

const isMac = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);

/** Studio's own chords. They apply while Studio is on screen, where they take the key first. */
export function studioShortcutLabel(key: "Z" | "J" | "N"): string {
  return isMac ? `⇧⌘${key}` : `Ctrl+Shift+${key}`;
}

export function isStudioChord(event: KeyboardEvent, code: "KeyZ" | "KeyJ" | "KeyN"): boolean {
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && event.shiftKey && !event.altKey && event.code === code;
}

/**
 * One vault file as a calm page: a centered column of prose, a toolbar that stays out of the
 * way, and Zen mode, which leaves nothing on screen but the words.
 */
export function StudioDocument(props: {
  readonly vault: StudioVaultRef;
  readonly projectId: ProjectId | null;
  readonly relativePath: string;
  /** Changes when the file may have changed on disk, such as a thread's workspace revision. */
  readonly refreshKey?: string | null;
  /** Pieces keep a title in their frontmatter; a journal entry is titled by its header. */
  readonly titled: boolean;
  readonly placeholder: string;
  /** `page`: Studio's own page, which has Zen mode. `panel`: beside a thread, which does not. */
  readonly surface: "page" | "panel";
  readonly autoFocus?: boolean;
  readonly renderHeader?: (frontmatter: StudioFrontmatter) => ReactNode;
  readonly renderActions?: (frontmatter: StudioFrontmatter) => ReactNode;
  readonly onAgentPrompt: (prompt: string, frontmatter: StudioFrontmatter) => void;
}) {
  const gt = useGT();
  const viewId = useId();
  const { vault, relativePath } = props;
  const document = useStudioDocument(vault, relativePath, props.refreshKey);
  const { state } = document;
  const [zen, setZen] = useState(false);
  const [raw, setRaw] = useState(false);
  const focusMode = useStudioPreferencesStore((store) => store.focusMode);
  const setFocusMode = useStudioPreferencesStore((store) => store.setFocusMode);
  const ambience = useStudioPreferencesStore((store) => store.ambience);
  const setAmbience = useStudioPreferencesStore((store) => store.setAmbience);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<StudioEditorHandle | null>(null);
  const columnRef = useRef<HTMLDivElement | null>(null);

  const parts = splitFrontmatter(state.contents);
  const words = countMarkdownWords(parts.body);
  const minutes = readingMinutes(words);
  const patch = (changes: Readonly<Record<string, unknown>>) =>
    document.change(
      joinFrontmatter(patchFrontmatter(parts.frontmatter, changes), parts.body),
      viewId,
    );
  const frontmatter: StudioFrontmatter = {
    data: parts.data,
    body: parts.body,
    exists: state.exists,
    patch,
  };
  const title = typeof parts.data.title === "string" ? parts.data.title : "";
  const ready = state.status === "ready";

  const speech = useStudioDictation({
    environmentId: vault.environmentId,
    projectId: props.projectId,
    ownerKey: `studio:${vault.environmentId}:${vault.cwd}:${relativePath}`,
    label: title || vaultFileLabel(relativePath),
    editorRef,
    targetRef: columnRef,
    disabled: !ready || raw,
  });

  const onStudioKey = useEffectEvent((event: KeyboardEvent): boolean => {
    if (props.surface !== "page") return false;
    const wrapper = wrapperRef.current;
    if (isStudioChord(event, "KeyZ")) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) setZen((current) => !current);
      return true;
    }
    // An open menu or dialog closes on Escape before Zen mode does.
    if (
      zen &&
      event.key === "Escape" &&
      !event.isComposing &&
      wrapper?.ownerDocument.querySelector(ESCAPE_LAYER_SELECTOR) == null &&
      speech.state.phase === "idle"
    ) {
      event.preventDefault();
      event.stopPropagation();
      setZen(false);
      return true;
    }
    return false;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers Studio's chords with the app's shortcut dispatcher while this document is on screen
  useEffect(() => registerCommands({}, { capture: true, onKeyDown: onStudioKey }), []);

  const agentAction =
    ready && !raw
      ? (action: StudioAgentAction, passage: string) => {
          document.flush();
          setZen(false);
          props.onAgentPrompt(studioPassagePrompt(action, relativePath, passage), frontmatter);
        }
      : undefined;

  const ambienceLabels: Record<StudioAmbience, string> = {
    off: gt({ context: "no background sound" })`Silence`,
    hush: gt({ context: "a low, soft background noise for writing" })`Warm hush`,
    rain: gt({ context: "a background sound of rain for writing" })`Soft rain`,
  };

  return (
    <div
      ref={wrapperRef}
      data-studio-canvas=""
      data-studio-zen={zen ? "" : undefined}
      className={cn(
        "group/studio flex min-h-0 min-w-0 flex-col",
        zen ? "fixed inset-0 z-40" : "relative flex-1",
      )}
    >
      <div
        className={cn(
          "flex h-11 shrink-0 items-center gap-1 px-3 text-xs text-(--studio-muted) transition-opacity duration-300",
          zen &&
            "absolute inset-x-0 top-0 z-10 opacity-0 focus-within:opacity-100 hover:opacity-100 has-[[data-popup-open]]:opacity-100",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 pl-1" role="status">
          {state.pending ? (
            <span className="truncate">
              <T>Saving…</T>
            </span>
          ) : state.exists ? (
            <span className="truncate">
              <T context="the document is saved to disk">Saved</T>
            </span>
          ) : null}
          {words > 0 ? (
            <span className="truncate tabular-nums">
              {gt`${plural({ count: words }, { one: part`1 word`, other: part`${{ words: words.toLocaleString() }} words` })} · ${{ minutes }} min read`}
            </span>
          ) : null}
        </div>
        {props.renderActions?.(frontmatter)}
        <StudioDictationControls speech={speech} disabled={!ready || raw} />
        <SharedTooltipTrigger
          label={gt`Focus mode: dim everything but the paragraph you are writing`}
          side="bottom"
          render={
            <Toggle
              size="compact"
              variant="ghost"
              aria-label={gt`Focus mode`}
              pressed={focusMode}
              onPressedChange={setFocusMode}
            />
          }
        >
          <FocusIcon />
        </SharedTooltipTrigger>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost" />}
            aria-label={gt`Ambient sound: ${{ sound: ambienceLabels[ambience] }}`}
          >
            {ambience === "off" ? <VolumeOffIcon /> : <Volume2Icon />}
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuRadioGroup
              value={ambience}
              onValueChange={(value) => setAmbience(value as StudioAmbience)}
            >
              {(["off", "hush", "rain"] as const).map((kind) => (
                <MenuRadioItem key={kind} value={kind} closeOnClick>
                  {ambienceLabels[kind]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
        <SharedTooltipTrigger
          label={raw ? gt`Back to the page` : gt`Edit the Markdown source`}
          side="bottom"
          render={
            <Toggle
              size="compact"
              variant="ghost"
              aria-label={gt`Markdown source`}
              pressed={raw}
              onPressedChange={(pressed) => {
                document.flush();
                setRaw(pressed);
              }}
            />
          }
        >
          <CodeIcon />
        </SharedTooltipTrigger>
        {props.surface === "page" ? (
          <SharedTooltipTrigger
            label={
              zen
                ? gt`Leave Zen mode (${{ shortcut: "Esc" }})`
                : gt`Zen mode (${{ shortcut: studioShortcutLabel("Z") }})`
            }
            side="bottom"
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={zen ? gt`Leave Zen mode` : gt`Zen mode`}
                onClick={() => setZen(!zen)}
              />
            }
          >
            {zen ? <Minimize2Icon /> : <Maximize2Icon />}
          </SharedTooltipTrigger>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 scrollbar-gutter-both overflow-y-auto overscroll-contain">
        <div
          ref={columnRef}
          data-studio-column=""
          className="mx-auto w-full max-w-[44rem] px-6 sm:px-10"
        >
          {state.status === "loading" ? (
            <div className="flex justify-center pt-24">
              <Spinner />
            </div>
          ) : state.status === "failed" ? (
            <div className="space-y-3 pt-24 text-center text-sm" role="alert">
              <p>{state.error}</p>
              <Button size="sm" variant="outline" onClick={document.refresh}>
                <T>Try again</T>
              </Button>
            </div>
          ) : (
            <>
              {props.renderHeader?.(frontmatter)}
              {props.titled && !raw ? (
                <textarea
                  rows={1}
                  value={title}
                  aria-label={gt`Title`}
                  placeholder={gt({
                    context: "placeholder for a piece of writing with no title yet",
                  })`Untitled`}
                  className="mb-6 block field-sizing-content w-full resize-none bg-transparent font-(family-name:--studio-serif) text-4xl leading-tight font-semibold tracking-tight text-balance outline-none placeholder:text-(--studio-muted)/60"
                  onChange={(event) =>
                    patch({ title: event.target.value.replace(/\s*\n\s*/g, " ") })
                  }
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    editorRef.current?.focus();
                  }}
                />
              ) : null}
              {raw ? (
                <textarea
                  value={state.contents}
                  aria-label={gt`Markdown source`}
                  spellCheck={false}
                  data-studio-raw-source=""
                  className="block field-sizing-content w-full resize-none bg-transparent outline-none"
                  onChange={(event) => document.change(event.target.value, viewId)}
                />
              ) : (
                <StudioEditor
                  key={relativePath}
                  handleRef={editorRef}
                  markdown={parts.body}
                  revision={state.revision}
                  ownRevision={state.origin === viewId}
                  placeholder={props.placeholder}
                  ariaLabel={title || vaultFileLabel(relativePath)}
                  focusMode={focusMode}
                  autoFocus={props.autoFocus === true}
                  onChange={(body) =>
                    document.change(joinFrontmatter(parts.frontmatter, body), viewId)
                  }
                  onAgentAction={agentAction}
                />
              )}
            </>
          )}
        </div>
      </div>
      {zen && words > 0 ? (
        <p className="pointer-events-none absolute right-5 bottom-4 text-xs text-(--studio-muted) tabular-nums opacity-60">
          {words.toLocaleString()}
        </p>
      ) : null}
    </div>
  );
}
