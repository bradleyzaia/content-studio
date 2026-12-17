import type { ProjectEntry } from "@t3tools/contracts";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import {
  formatClock,
  parseScript,
  pieceAssetsPath,
  pieceFilePath,
  sceneSeconds,
  type Script,
  SCRIPT_WPM_RANGE,
  type ScriptScene,
  shotList,
  shotListText,
  writeScript,
} from "@t3tools/shared/studio/formats";
import { countMarkdownWords } from "@t3tools/shared/studio/vault";
import { part, plural, T, useGT, Var } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BotIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  FileIcon,
  FlipHorizontal2Icon,
  MinusIcon,
  MonitorPlayIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";

import { ReadAloudButton } from "../chat/ReadAloudButton";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { type StudioRepurpose, studioRepurposePrompt } from "./studioAgent";
import { useStudioDocument, useStudioModel } from "./studioDocumentSession";
import { GrowingTextarea, StudioBar } from "./StudioPieceChrome";
import { listVaultDirectory, type StudioVaultRef } from "./studioVault";

import "./studio.css";

const EMPTY_SCENE: ScriptScene = { title: "", visual: "", audio: "" };
const WPM_STEP = 10;

/**
 * A piece as a video script: each scene is what is on screen beside what is said, timed at the
 * pace it will be read, with the shots and the footage that go with it.
 */
export function StudioScript(props: {
  readonly vault: StudioVaultRef;
  readonly slug: string;
  readonly renderLead: ReactNode;
  readonly onAgentPrompt: (prompt: string) => void;
}) {
  const gt = useGT();
  const viewId = useId();
  const session = useStudioDocument(props.vault, pieceFilePath(props.slug, "script"));
  const { state } = session;
  const [script, commit] = useStudioModel(session, viewId, parseScript, writeScript);
  const [focused, setFocused] = useState<number | null>(null);
  const [prompting, setPrompting] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>();

  const setScenes = (scenes: ReadonlyArray<ScriptScene>) =>
    commit({ ...script, scenes: scenes.length > 0 ? scenes : [EMPTY_SCENE] });
  const patchScene = (index: number, patch: Partial<ScriptScene>) =>
    setScenes(script.scenes.map((scene, at) => (at === index ? { ...scene, ...patch } : scene)));
  const setWpm = (wpm: number) =>
    commit({
      ...script,
      wpm: Math.min(SCRIPT_WPM_RANGE.max, Math.max(SCRIPT_WPM_RANGE.min, wpm)),
    });

  const seconds = script.scenes.map((scene) => sceneSeconds(scene, script.wpm));
  const total = seconds.reduce((sum, value) => sum + value, 0);
  const spoken = script.scenes
    .map((scene) => scene.audio)
    .filter((audio) => audio.length > 0)
    .join("\n\n");
  const written = script.scenes.filter(
    (scene) => scene.audio.length > 0 || scene.visual.length > 0,
  ).length;
  const shots = shotList(script);

  const ask = (kind: StudioRepurpose) => {
    session.flush();
    props.onAgentPrompt(studioRepurposePrompt(kind, props.slug, { wpm: script.wpm }));
  };

  return (
    <div data-studio-canvas="" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <StudioBar
        status={
          <>
            {state.pending ? (
              <span className="truncate">
                <T>Saving…</T>
              </span>
            ) : state.exists ? (
              <span className="truncate">
                <T context="the document is saved to disk">Saved</T>
              </span>
            ) : null}
            {written > 0 ? (
              <span className="truncate tabular-nums">
                {gt`${plural({ count: written }, { one: part`1 scene`, other: part`${{ scenes: written }} scenes` })} · ${{ length: formatClock(total) }} said aloud`}
              </span>
            ) : null}
          </>
        }
      >
        <div
          role="group"
          aria-label={gt`Speaking pace`}
          className="flex items-center text-(--studio-ink)"
        >
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Slower`}
            disabled={script.wpm <= SCRIPT_WPM_RANGE.min}
            onClick={() => setWpm(script.wpm - WPM_STEP)}
          >
            <MinusIcon />
          </Button>
          <span className="min-w-16 text-center tabular-nums">
            {gt({
              context: "speaking pace, words per minute",
            })`${{ pace: script.wpm }} wpm`}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Faster`}
            disabled={script.wpm >= SCRIPT_WPM_RANGE.max}
            onClick={() => setWpm(script.wpm + WPM_STEP)}
          >
            <PlusIcon />
          </Button>
        </div>
        {spoken.length > 0 ? (
          <ReadAloudButton id={`studio-script:${props.slug}`} text={spoken} />
        ) : null}
        <SharedTooltipTrigger
          label={gt`Teleprompter`}
          side="bottom"
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Teleprompter`}
              disabled={spoken.length === 0}
              onClick={() => {
                session.flush();
                setPrompting(true);
              }}
            />
          }
        >
          <MonitorPlayIcon />
        </SharedTooltipTrigger>
        <Menu>
          <SharedTooltipTrigger
            label={gt`Hand the script to an agent`}
            side="bottom"
            render={
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Hand the script to an agent`}
                  />
                }
              />
            }
          >
            <BotIcon />
          </SharedTooltipTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => ask("script-draft")}>
              <T>Draft it from the essay</T>
            </MenuItem>
            <MenuItem disabled={spoken.length === 0} onClick={() => ask("script-shots")}>
              <T>Fill in what is on screen</T>
            </MenuItem>
            <MenuItem disabled={spoken.length === 0} onClick={() => ask("script-tighten")}>
              <T>Cut it by a fifth</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
        {props.renderLead}
      </StudioBar>

      {state.status === "loading" ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : state.status === "failed" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm">
          <p role="alert">{state.error}</p>
          <Button size="sm" variant="outline" onClick={session.refresh}>
            <T>Try again</T>
          </Button>
        </div>
      ) : (
        <div className="@container min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
          <div className="mx-auto grid max-w-6xl gap-10 px-6 pt-6 pb-24 @5xl:grid-cols-[minmax(0,1fr)_18rem]">
            <section aria-label={gt`Scenes`} className="flex min-w-0 flex-col gap-3">
              <div
                aria-hidden
                className="hidden grid-cols-[2fr_3fr] px-4 text-xs font-medium tracking-wide text-(--studio-muted) uppercase @2xl:grid"
              >
                <span>
                  <T context="column of a video script: what the viewer sees">On screen</T>
                </span>
                <span className="pl-4">
                  <T context="column of a video script: what the speaker says">Said aloud</T>
                </span>
              </div>
              <ol className="flex flex-col gap-3">
                {script.scenes.map((scene, index) => (
                  <SceneCard
                    // Scenes have no name of their own, so a card is its place in the script.
                    // oxlint-disable-next-line react/no-array-index-key
                    key={index}
                    index={index}
                    count={script.scenes.length}
                    scene={scene}
                    seconds={seconds[index]!}
                    autoFocus={focused === index}
                    onChange={(patch) => patchScene(index, patch)}
                    onMove={(by) => {
                      const next = [...script.scenes];
                      const [moved] = next.splice(index, 1);
                      next.splice(index + by, 0, moved!);
                      setScenes(next);
                      setFocused(null);
                    }}
                    onAddBelow={() => {
                      setScenes(script.scenes.toSpliced(index + 1, 0, EMPTY_SCENE));
                      setFocused(index + 1);
                    }}
                    onRemove={() => {
                      setScenes(script.scenes.toSpliced(index, 1));
                      setFocused(null);
                    }}
                  />
                ))}
              </ol>
              <Button
                variant="outline"
                className="self-start"
                onClick={() => {
                  setScenes([...script.scenes, EMPTY_SCENE]);
                  setFocused(script.scenes.length);
                }}
              >
                <PlusIcon />
                <T>Add a scene</T>
              </Button>
            </section>

            <aside className="flex min-w-0 flex-col gap-8">
              <section aria-label={gt`Shot list`}>
                <div className="mb-2 flex items-center gap-1">
                  <h2 className="flex-1 text-xs font-medium tracking-wide text-(--studio-muted) uppercase">
                    <T context="heading of the list of camera shots a video needs">Shot list</T>
                  </h2>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Copy the shot list`}
                    disabled={shots.length === 0}
                    onClick={() => copyToClipboard(shotListText(script), undefined)}
                  >
                    {isCopied ? <CheckIcon /> : <CopyIcon />}
                  </Button>
                </div>
                {shots.length === 0 ? (
                  <p className="text-sm text-(--studio-muted)">
                    <T>What you write under On screen is gathered here, with when it appears.</T>
                  </p>
                ) : (
                  <ol className="flex flex-col gap-2.5 text-sm">
                    {shots.map((shot) => (
                      <li key={shot.scene} className="flex gap-2.5">
                        <span className="w-9 shrink-0 pt-px text-xs text-(--studio-muted) tabular-nums">
                          {formatClock(shot.start)}
                        </span>
                        <span className="min-w-0 break-words whitespace-pre-wrap">
                          {shot.visual}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              <AssetBin vault={props.vault} slug={props.slug} />
            </aside>
          </div>
        </div>
      )}

      {prompting ? (
        <Teleprompter script={script} onWpm={setWpm} onClose={() => setPrompting(false)} />
      ) : null}
    </div>
  );
}

function SceneCard(props: {
  readonly index: number;
  readonly count: number;
  readonly scene: ScriptScene;
  readonly seconds: number;
  readonly autoFocus: boolean;
  readonly onChange: (patch: Partial<ScriptScene>) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onAddBelow: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const number = props.index + 1;
  const empty =
    props.scene.title.length === 0 &&
    props.scene.visual.length === 0 &&
    props.scene.audio.length === 0;

  return (
    <li className="rounded-xl border border-(--studio-rule) bg-(--studio-card)">
      <div className="flex items-center gap-1 px-2 pt-2 text-xs text-(--studio-muted)">
        <span className="w-6 text-center tabular-nums">{number}</span>
        <input
          value={props.scene.title}
          aria-label={gt`Name of scene ${{ number }}`}
          placeholder={gt`Name this scene`}
          className="h-6 min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-(--studio-ink) outline-none placeholder:font-normal placeholder:text-(--studio-muted)/70"
          onChange={(event) => props.onChange({ title: event.target.value })}
        />
        {props.seconds > 0 ? (
          <span className="px-1 tabular-nums">{formatClock(props.seconds)}</span>
        ) : null}
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Move scene ${{ number }} up`}
          disabled={props.index === 0}
          onClick={() => props.onMove(-1)}
        >
          <ArrowUpIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Move scene ${{ number }} down`}
          disabled={props.index === props.count - 1}
          onClick={() => props.onMove(1)}
        >
          <ArrowDownIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Delete scene ${{ number }}`}
          disabled={props.count === 1 && empty}
          onClick={props.onRemove}
        >
          <Trash2Icon />
        </Button>
      </div>
      <div className="grid @2xl:grid-cols-[2fr_3fr]">
        <div className="px-4 pt-2 pb-3">
          <GrowingTextarea
            value={props.scene.visual}
            ariaLabel={gt`On screen in scene ${{ number }}`}
            placeholder={gt`What we see: the shot, the B-roll, the text on screen`}
            className="min-h-12 w-full text-sm/relaxed text-(--studio-muted)"
            onChange={(visual) => props.onChange({ visual })}
          />
        </div>
        <div className="border-(--studio-rule) px-4 pt-2 pb-3 @2xl:border-l">
          <GrowingTextarea
            value={props.scene.audio}
            ariaLabel={gt`Said aloud in scene ${{ number }}`}
            placeholder={gt`What you say`}
            autoFocus={props.autoFocus}
            className="min-h-12 w-full font-(family-name:--studio-serif) text-base/relaxed text-(--studio-ink)"
            onChange={(audio) => props.onChange({ audio })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                props.onAddBelow();
              }
            }}
          />
        </div>
      </div>
    </li>
  );
}

/** Footage, screenshots and sound kept in the piece's own folder. */
function AssetBin(props: { readonly vault: StudioVaultRef; readonly slug: string }) {
  const gt = useGT();
  const { environmentId, cwd } = props.vault;
  const directory = pieceAssetsPath(props.slug);
  const [entries, setEntries] = useState<ReadonlyArray<ProjectEntry> | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the folder is on the host, where agents and the file manager add to it, so it is listed again when the window comes back
  useEffect(() => {
    let live = true;
    const read = () =>
      void listVaultDirectory({ environmentId, cwd }, directory).then((next) => {
        if (live) setEntries(next.filter((entry) => entry.kind === "file"));
      });
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [environmentId, cwd, directory]);

  return (
    <section aria-label={gt`Assets`}>
      <h2 className="mb-2 text-xs font-medium tracking-wide text-(--studio-muted) uppercase">
        <T context="heading of the footage and images kept with a video script">Assets</T>
      </h2>
      {entries === null ? null : entries.length === 0 ? (
        <p className="text-sm text-(--studio-muted)">
          <T>
            Footage, screenshots and sound put in{" "}
            <code className="my-1 block font-mono text-xs break-all">
              <Var>{directory}</Var>
            </code>{" "}
            show up here.
          </T>
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {entries.map((entry) => (
            <li key={entry.path}>
              <AssetTile vault={props.vault} path={entry.path} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AssetTile(props: { readonly vault: StudioVaultRef; readonly path: string }) {
  const name = props.path.slice(props.path.lastIndexOf("/") + 1);
  const kind = mediaKindFromPath(props.path);
  const url = useAssetUrlState(
    props.vault.environmentId,
    kind === null
      ? null
      : {
          _tag: "draft-workspace-file",
          cwd: props.vault.cwd,
          path: `${props.vault.cwd.replace(/[\\/]+$/, "")}/${props.path}`,
        },
  );
  const src = url._tag === "Success" ? url.url : null;

  return (
    <figure className="flex flex-col gap-1.5">
      {kind === "video" ? (
        <MediaVideoPlayer
          src={src}
          label={name}
          sourceFailed={url._tag === "Failure"}
          preload="metadata"
          className="overflow-hidden rounded-lg"
        />
      ) : kind === "image" && src !== null ? (
        <img
          src={src}
          alt={name}
          loading="lazy"
          className="aspect-video w-full rounded-lg border border-(--studio-rule) object-cover"
        />
      ) : kind === "audio" && src !== null ? (
        <audio controls preload="none" src={src} className="w-full" />
      ) : (
        <div className="flex aspect-video w-full items-center justify-center rounded-lg border border-(--studio-rule) text-(--studio-muted)">
          <FileIcon className="size-5" />
        </div>
      )}
      <figcaption className="truncate text-xs text-(--studio-muted)">{name}</figcaption>
    </figure>
  );
}

interface PromptLine {
  readonly text: string;
  readonly scene: number;
  readonly words: number;
}

/**
 * The spoken half of the script, large, one passage lit at a time. It steps from passage to
 * passage at the reading pace, so nothing on screen moves between steps.
 */
function Teleprompter(props: {
  readonly script: Script;
  readonly onWpm: (wpm: number) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { script } = props;
  const lines: ReadonlyArray<PromptLine> = script.scenes.flatMap((scene, sceneIndex) =>
    scene.audio
      .split(/\n\s*\n/)
      .map((text) => text.trim())
      .filter((text) => text.length > 0)
      .map((text) => ({ text, scene: sceneIndex, words: countMarkdownWords(text) })),
  );
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [mirrored, setMirrored] = useState(false);
  const listRef = useRef<HTMLOListElement | null>(null);
  const current = Math.min(index, Math.max(0, lines.length - 1));
  const secondsFor = (line: PromptLine) => Math.max(1, (line.words / script.wpm) * 60);
  const left = lines.slice(current).reduce((sum, line) => sum + secondsFor(line), 0);

  const goTo = (next: number) => {
    const target = Math.min(lines.length - 1, Math.max(0, next));
    setIndex(target);
    listRef.current?.children[target]?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const advance = useEffectEvent((from: number) => {
    if (from >= lines.length - 1) setPlaying(false);
    else goTo(from + 1);
  });
  const wait = lines[current] ? secondsFor(lines[current]) * 1000 : 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the clock that paces the reader runs outside React
  useEffect(() => {
    if (!playing || wait === 0) return;
    const timer = window.setTimeout(() => advance(current), wait);
    return () => window.clearTimeout(timer);
  }, [playing, current, wait]);

  return (
    <div
      role="dialog"
      aria-modal
      aria-label={gt`Teleprompter`}
      className="fixed inset-0 z-40 flex flex-col bg-black text-white"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          props.onClose();
        } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
          event.preventDefault();
          goTo(current + 1);
        } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
          event.preventDefault();
          goTo(current - 1);
        } else if (event.key === " " && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          setPlaying(!playing);
        }
      }}
    >
      <div className="dark flex h-12 shrink-0 items-center gap-1 px-3 text-sm text-white/70">
        <Button
          autoFocus
          size="sm"
          variant="outline"
          aria-label={playing ? gt`Pause` : gt`Start`}
          onClick={() => setPlaying(!playing)}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
          {playing ? <T>Pause</T> : <T context="button that starts the teleprompter">Start</T>}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Back one passage`}
          disabled={current === 0}
          onClick={() => goTo(current - 1)}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`On one passage`}
          disabled={current >= lines.length - 1}
          onClick={() => goTo(current + 1)}
        >
          <ChevronRightIcon />
        </Button>
        <span className="px-2 tabular-nums" role="status">
          {gt`${{ time: formatClock(left) }} left`}
        </span>
        <span className="flex-1" />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Slower`}
          disabled={script.wpm <= SCRIPT_WPM_RANGE.min}
          onClick={() => props.onWpm(script.wpm - WPM_STEP)}
        >
          <MinusIcon />
        </Button>
        <span className="min-w-16 text-center tabular-nums">
          {gt({ context: "speaking pace, words per minute" })`${{ pace: script.wpm }} wpm`}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Faster`}
          disabled={script.wpm >= SCRIPT_WPM_RANGE.max}
          onClick={() => props.onWpm(script.wpm + WPM_STEP)}
        >
          <PlusIcon />
        </Button>
        <SharedTooltipTrigger
          label={gt`Mirror the text for a teleprompter glass`}
          side="bottom"
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Mirror the text`}
              aria-pressed={mirrored}
              onClick={() => setMirrored(!mirrored)}
            />
          }
        >
          <FlipHorizontal2Icon />
        </SharedTooltipTrigger>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Close the teleprompter`}
          onClick={props.onClose}
        >
          <XIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <ol
          ref={listRef}
          data-studio-prompter=""
          className={cn(
            "mx-auto flex max-w-4xl flex-col gap-10 px-8 font-(family-name:--studio-serif) text-4xl/snug sm:text-5xl/snug",
            mirrored && "-scale-x-100",
          )}
        >
          {lines.map((line, at) => (
            <li
              // oxlint-disable-next-line react/no-array-index-key -- a passage is its place in the script
              key={at}
              aria-current={at === current ? "step" : undefined}
              className={cn(
                "cursor-pointer break-words whitespace-pre-wrap transition-opacity duration-300",
                at === current ? "opacity-100" : "opacity-25",
              )}
              onClick={() => goTo(at)}
            >
              {line.text}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
