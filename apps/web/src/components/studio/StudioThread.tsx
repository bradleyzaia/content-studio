import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  LINKEDIN_FOLD,
  parseThread,
  pieceFilePath,
  postLength,
  THREAD_PLATFORMS,
  THREAD_POST_LIMITS,
  type Thread,
  type ThreadPlatform,
  writeThread,
} from "@t3tools/shared/studio/formats";
import { part, plural, T, useGT } from "gt-react";
import { BotIcon, CheckIcon, CopyIcon, GripVerticalIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { type StudioRepurpose, studioRepurposePrompt } from "./studioAgent";
import { useStudioDocument, useStudioModel } from "./studioDocumentSession";
import { GrowingTextarea, StudioBar } from "./StudioPieceChrome";
import type { StudioVaultRef } from "./studioVault";

import "./studio.css";

// useSensor keeps options by identity, so these stay outside the component.
const POINTER_OPTIONS = { activationConstraint: { distance: 4 } };
const KEYBOARD_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates };
const DRAG_MODIFIERS = [restrictToVerticalAxis, restrictToParentElement];

/** Where X cuts a long post short in the timeline. */
const X_FOLD = 280;

/**
 * A piece as a run of social posts: cards to write in, drag into order and check against what
 * the platform takes, beside how they will read once posted.
 */
export function StudioThread(props: {
  readonly vault: StudioVaultRef;
  readonly slug: string;
  /** The name posts are previewed under. */
  readonly author: string;
  readonly renderLead: ReactNode;
  readonly onAgentPrompt: (prompt: string) => void;
}) {
  const gt = useGT();
  const viewId = useId();
  const session = useStudioDocument(props.vault, pieceFilePath(props.slug, "thread"));
  const { state } = session;
  const [thread, commit] = useStudioModel(session, viewId, parseThread, writeThread);
  const limit = THREAD_POST_LIMITS[thread.platform];
  const [focused, setFocused] = useState<number | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_OPTIONS),
  );
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>();

  const setPosts = (posts: ReadonlyArray<string>) =>
    commit({ ...thread, posts: posts.length > 0 ? posts : [""] });

  const lengths = thread.posts.map((post) => postLength(post, thread.platform));
  const written = thread.posts.filter((post) => post.trim().length > 0).length;
  const over = lengths.filter((length) => length > limit).length;
  const ids = thread.posts.map((_, index) => String(index));

  const onDragEnd = (event: DragEndEvent) => {
    const from = Number(event.active.id);
    const to = event.over === null ? from : Number(event.over.id);
    if (from !== to) setPosts(arrayMove([...thread.posts], from, to));
  };

  const ask = (kind: StudioRepurpose) => {
    session.flush();
    props.onAgentPrompt(studioRepurposePrompt(kind, props.slug, { platform: thread.platform }));
  };

  const platformLabels: Record<ThreadPlatform, string> = {
    x: gt({ context: "the social network X, short posts" })`X`,
    "x-long": gt({ context: "the social network X, long posts for paying members" })`X long`,
    linkedin: gt({ context: "the social network LinkedIn" })`LinkedIn`,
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
                {gt`${plural({ count: written }, { one: part`1 post`, other: part`${{ posts: written }} posts` })}`}
              </span>
            ) : null}
            {over > 0 ? (
              <span className="truncate text-destructive tabular-nums">
                {gt`${plural({ count: over }, { one: part`1 too long`, other: part`${{ posts: over }} too long` })}`}
              </span>
            ) : null}
          </>
        }
      >
        <ToggleGroup
          aria-label={gt`Where this will be posted`}
          size="sm"
          value={[thread.platform]}
          onValueChange={(next) => {
            const platform = THREAD_PLATFORMS.find((candidate) => candidate === next[0]);
            if (platform !== undefined) commit({ ...thread, platform });
          }}
        >
          {THREAD_PLATFORMS.map((platform) => (
            <Toggle key={platform} value={platform}>
              {platformLabels[platform]}
            </Toggle>
          ))}
        </ToggleGroup>
        <Menu>
          <SharedTooltipTrigger
            label={gt`Hand the thread to an agent`}
            side="bottom"
            render={
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Hand the thread to an agent`}
                  />
                }
              />
            }
          >
            <BotIcon />
          </SharedTooltipTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => ask("thread-draft")}>
              <T>Draft it from the essay</T>
            </MenuItem>
            <MenuItem disabled={over === 0} onClick={() => ask("thread-fit")}>
              <T>Tighten the posts that run long</T>
            </MenuItem>
            <MenuItem disabled={written === 0} onClick={() => ask("thread-hook")}>
              <T>Find a sharper first post</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
        <SharedTooltipTrigger
          label={gt`Copy every post`}
          side="bottom"
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Copy every post`}
              disabled={written === 0}
              onClick={() =>
                copyToClipboard(
                  thread.posts.filter((post) => post.trim().length > 0).join("\n\n"),
                  undefined,
                )
              }
            />
          }
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
        </SharedTooltipTrigger>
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
          <div className="mx-auto grid max-w-5xl gap-10 px-6 pt-6 pb-24 @4xl:grid-cols-2">
            <section aria-label={gt`Posts`} className="flex min-w-0 flex-col gap-3">
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                modifiers={DRAG_MODIFIERS}
                onDragEnd={onDragEnd}
              >
                <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                  <ol className="flex flex-col gap-3">
                    {thread.posts.map((post, index) => (
                      <PostCard
                        // Posts have no name of their own, so a card is its place in the thread.
                        // oxlint-disable-next-line react/no-array-index-key
                        key={index}
                        id={ids[index]!}
                        index={index}
                        count={thread.posts.length}
                        text={post}
                        length={lengths[index]!}
                        limit={limit}
                        autoFocus={focused === index}
                        onChange={(text) =>
                          setPosts(thread.posts.map((old, at) => (at === index ? text : old)))
                        }
                        onAddBelow={() => {
                          setPosts(thread.posts.toSpliced(index + 1, 0, ""));
                          setFocused(index + 1);
                        }}
                        onRemove={() => {
                          setPosts(thread.posts.toSpliced(index, 1));
                          setFocused(null);
                        }}
                      />
                    ))}
                  </ol>
                </SortableContext>
              </DndContext>
              <Button
                variant="outline"
                className="self-start"
                onClick={() => {
                  setPosts([...thread.posts, ""]);
                  setFocused(thread.posts.length);
                }}
              >
                <PlusIcon />
                <T>Add a post</T>
              </Button>
            </section>
            <ThreadPreview thread={thread} author={props.author} />
          </div>
        </div>
      )}
    </div>
  );
}

function PostCard(props: {
  readonly id: string;
  readonly index: number;
  readonly count: number;
  readonly text: string;
  readonly length: number;
  readonly limit: number;
  readonly autoFocus: boolean;
  readonly onChange: (text: string) => void;
  readonly onAddBelow: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props.id });
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>();
  const over = props.length > props.limit;
  const place = gt`Post ${{ index: props.index + 1 }} of ${{ count: props.count }}`;

  return (
    <li
      ref={setNodeRef}
      data-studio-post=""
      data-over={over ? "" : undefined}
      className={cn(
        "group/post relative rounded-xl border bg-(--studio-card) transition-shadow",
        over ? "border-destructive/50" : "border-(--studio-rule)",
        isDragging && "z-10 shadow-lg",
      )}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
    >
      <div className="flex items-center gap-1 px-2 pt-2 text-xs text-(--studio-muted)">
        <button
          ref={setActivatorNodeRef}
          type="button"
          aria-label={gt`Move post ${{ index: props.index + 1 }}`}
          className="flex size-6 cursor-grab touch-none items-center justify-center rounded-md outline-none hover:bg-(--studio-rule)/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVerticalIcon className="size-3.5" />
        </button>
        <span className="tabular-nums">
          {props.index + 1}/{props.count}
        </span>
        <span className="flex-1" />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Copy post ${{ index: props.index + 1 }}`}
          disabled={props.text.trim().length === 0}
          onClick={() => copyToClipboard(props.text.trim(), undefined)}
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Delete post ${{ index: props.index + 1 }}`}
          disabled={props.count === 1 && props.text.length === 0}
          onClick={props.onRemove}
        >
          <Trash2Icon />
        </Button>
      </div>
      <div className="px-4 pt-1 pb-2">
        <GrowingTextarea
          value={props.text}
          ariaLabel={place}
          placeholder={
            props.index === 0
              ? gt`The line that stops the scroll`
              : gt`One idea. Then the next card.`
          }
          autoFocus={props.autoFocus}
          className="min-h-16 w-full font-(family-name:--studio-serif) text-base/relaxed text-(--studio-ink)"
          onChange={props.onChange}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              props.onAddBelow();
            }
          }}
        />
      </div>
      <div
        className={cn(
          "px-4 pb-2.5 text-right text-xs tabular-nums",
          over ? "font-medium text-destructive" : "text-(--studio-muted)",
        )}
        aria-label={
          over
            ? gt`${{ extra: (props.length - props.limit).toLocaleString() }} characters too long`
            : gt`${{ length: props.length.toLocaleString() }} of ${{ limit: props.limit.toLocaleString() }} characters`
        }
      >
        {props.length.toLocaleString()} / {props.limit.toLocaleString()}
      </div>
    </li>
  );
}

/** How the thread will read once posted: one after another, long posts cut where the feed cuts. */
function ThreadPreview(props: { readonly thread: Thread; readonly author: string }) {
  const gt = useGT();
  const posts = props.thread.posts.filter((post) => post.trim().length > 0);
  const linkedin = props.thread.platform === "linkedin";
  const fold = linkedin ? LINKEDIN_FOLD : X_FOLD;
  const initial = (Array.from(props.author.trim())[0] ?? "?").toUpperCase();

  return (
    <section aria-label={gt`Preview`} className="min-w-0">
      <h2 className="mb-3 text-xs font-medium tracking-wide text-(--studio-muted) uppercase">
        <T context="heading above a preview of social posts">Preview</T>
      </h2>
      {posts.length === 0 ? (
        <p className="text-sm text-(--studio-muted)">
          <T>What you write shows up here the way it will read in the feed.</T>
        </p>
      ) : (
        <ol className={cn("flex flex-col", linkedin && "gap-3")}>
          {posts.map((post, index) => (
            <li
              // oxlint-disable-next-line react/no-array-index-key -- a preview row is its place in the thread
              key={index}
              className={cn(
                "flex gap-3 font-sans text-sm text-foreground",
                linkedin
                  ? "rounded-xl border border-(--studio-rule) bg-(--studio-card) p-4"
                  : "pb-4",
              )}
            >
              <div className="flex shrink-0 flex-col items-center gap-1">
                <span className="flex size-9 items-center justify-center rounded-full bg-(--studio-rule) text-sm font-medium text-(--studio-ink)">
                  {initial}
                </span>
                {!linkedin && index < posts.length - 1 ? (
                  <span aria-hidden className="w-px flex-1 bg-(--studio-rule)" />
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{props.author}</p>
                <PreviewText text={post.trim()} fold={fold} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function PreviewText(props: { readonly text: string; readonly fold: number }) {
  const [open, setOpen] = useState(false);
  const characters = Array.from(props.text);
  const folded = !open && characters.length > props.fold;
  return (
    <p className="mt-0.5 break-words whitespace-pre-wrap">
      {folded ? `${characters.slice(0, props.fold).join("").trimEnd()}… ` : props.text}
      {folded ? (
        <button
          type="button"
          className="cursor-pointer rounded-sm text-(--studio-muted) underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => setOpen(true)}
        >
          <T context="link that shows the rest of a long social post">see more</T>
        </button>
      ) : null}
    </p>
  );
}
