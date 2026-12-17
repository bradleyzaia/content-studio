import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  dateFromKey,
  localDateKey,
  monthGrid,
  PIECE_STATUSES,
  type PieceFormat,
  type PieceMeta,
  type PieceStatus,
  shiftMonth,
} from "@t3tools/shared/studio/vault";
import { part, plural, T, useGT } from "gt-react";
import {
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  KanbanIcon,
  PlusIcon,
  SendIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import { Calendar } from "../ui/calendar";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Menu, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { studioPublishingPrompt } from "./studioAgent";
import { patchStudioFrontmatter } from "./studioDocumentSession";
import { StudioBar, usePieceStatusLabels } from "./StudioPieceChrome";
import type { StudioVaultRef, VaultPiece } from "./studioVault";

import "./studio.css";

// useSensor keeps options by identity, so these stay outside the component.
const POINTER_OPTIONS = { activationConstraint: { distance: 6 } };

const UNSCHEDULED = "unscheduled";

type PipelineView = "board" | "calendar";

interface Override {
  readonly status: PieceStatus;
  readonly scheduledAt: string | null;
  /** What the vault said when the change was made; once it says something else, it wins. */
  readonly base: string;
}

const basis = (meta: PieceMeta) => `${meta.status}|${meta.scheduledAt ?? ""}`;

/** The day a piece is set to go out, whether its date carries a time or not. */
const scheduledDay = (meta: PieceMeta): string | null => {
  const day = meta.scheduledAt?.slice(0, 10) ?? "";
  return dateFromKey(day) === null ? null : day;
};

function useFormatLabels(): Record<PieceFormat, string> {
  const gt = useGT();
  return {
    essay: gt({ context: "kind of content: a long written piece" })`Essay`,
    post: gt({ context: "kind of content: a single social post" })`Post`,
    thread: gt({ context: "kind of content: a series of social posts" })`Thread`,
    "short-video": gt({ context: "kind of content: a video under a minute or so" })`Short video`,
    "long-video": gt({ context: "kind of content: a longer video" })`Long video`,
  };
}

/**
 * Every piece and where it stands: a board to move work from idea to published, and a calendar
 * of what goes out when. Both write the piece's own frontmatter, so agents see the same plan.
 */
export function StudioPipeline(props: {
  readonly vault: StudioVaultRef;
  readonly pieces: ReadonlyArray<VaultPiece>;
  readonly today: string;
  readonly creating: boolean;
  readonly onOpen: (slug: string) => void;
  readonly onNewDraft: () => void;
  readonly onAgentPrompt: (prompt: string) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const statusLabels = usePieceStatusLabels();
  const [view, setView] = useState<PipelineView>("board");
  const [month, setMonth] = useState(props.today.slice(0, 7));
  const [overrides, setOverrides] = useState<Readonly<Record<string, Override>>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, POINTER_OPTIONS));

  // A move shows at once; the vault's own list catches up when the file is saved.
  const pieces = props.pieces.map((piece) => {
    const override = overrides[piece.slug];
    return override !== undefined && override.base === basis(piece.meta)
      ? { ...piece, meta: { ...piece.meta, ...override } }
      : piece;
  });
  const bySlug = new Map(pieces.map((piece) => [piece.slug, piece]));

  const apply = (
    slug: string,
    change: { readonly status?: PieceStatus; readonly scheduledAt?: string | null },
  ) => {
    const piece = bySlug.get(slug);
    const source = props.pieces.find((candidate) => candidate.slug === slug);
    if (!piece || !source) return;
    const status = change.status ?? piece.meta.status;
    const scheduledAt =
      change.scheduledAt === undefined ? piece.meta.scheduledAt : change.scheduledAt;
    if (status === piece.meta.status && scheduledAt === piece.meta.scheduledAt) return;
    setOverrides({ ...overrides, [slug]: { status, scheduledAt, base: basis(source.meta) } });
    patchStudioFrontmatter(props.vault, piece.path, {
      status,
      scheduledAt: scheduledAt ?? undefined,
    });
  };

  const move = (slug: string, status: PieceStatus) => apply(slug, { status });

  /** A date puts a piece on the calendar as scheduled; taking it away sends it back to review. */
  const schedule = (slug: string, day: string | null) => {
    const piece = bySlug.get(slug);
    if (!piece) return;
    const { status, scheduledAt } = piece.meta;
    if (day === null) {
      apply(slug, { scheduledAt: null, ...(status === "scheduled" ? { status: "review" } : {}) });
      return;
    }
    apply(slug, {
      // A time of day set by hand or by an agent stays with the new day.
      scheduledAt: `${day}${scheduledDay(piece.meta) === null ? "" : (scheduledAt?.slice(10) ?? "")}`,
      ...(status === "published" ? {} : { status: "scheduled" }),
    });
  };

  const onDragEnd = (event: DragEndEvent) => {
    setDragging(null);
    const slug = String(event.active.id);
    const target = event.over === null ? null : String(event.over.id);
    if (target === null) return;
    if (target === UNSCHEDULED) schedule(slug, null);
    else if (target.startsWith("day:")) schedule(slug, target.slice(4));
    else {
      const status = PIECE_STATUSES.find((candidate) => `status:${candidate}` === target);
      if (status !== undefined) move(slug, status);
    }
  };

  const dayLabel = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  const dateLabel = (meta: PieceMeta): string | null => {
    const day = scheduledDay(meta);
    const date = day === null ? null : dateFromKey(day);
    return date === null ? null : dayLabel.format(date);
  };
  const scheduled = pieces.filter(
    (piece) => piece.meta.status !== "published" && scheduledDay(piece.meta) !== null,
  ).length;
  const dragged = dragging === null ? undefined : bySlug.get(dragging);

  const card = (piece: VaultPiece, compact: boolean) => (
    <PieceCard
      key={piece.slug}
      piece={piece}
      compact={compact}
      dateLabel={dateLabel(piece.meta)}
      today={props.today}
      statusLabels={statusLabels}
      onOpen={() => props.onOpen(piece.slug)}
      onMove={(status) => move(piece.slug, status)}
      onSchedule={(day) => schedule(piece.slug, day)}
    />
  );

  return (
    <div data-studio-canvas="" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <StudioBar
        status={
          pieces.length > 0 ? (
            <span className="truncate tabular-nums">
              {gt`${plural({ count: pieces.length }, { one: part`1 piece`, other: part`${{ pieces: pieces.length }} pieces` })} · ${{ scheduled }} on the calendar`}
            </span>
          ) : null
        }
      >
        {view === "calendar" ? (
          <>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Previous month`}
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              size="compact"
              variant="ghost"
              disabled={month === props.today.slice(0, 7)}
              onClick={() => setMonth(props.today.slice(0, 7))}
            >
              <T context="button that shows the current month">This month</T>
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Next month`}
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <ChevronRightIcon />
            </Button>
          </>
        ) : null}
        <ToggleGroup
          aria-label={gt`How the pipeline is laid out`}
          size="sm"
          value={[view]}
          onValueChange={(next) => {
            if (next[0] === "board" || next[0] === "calendar") setView(next[0]);
          }}
        >
          <Toggle value="board">
            <T context="pipeline laid out as columns of cards">Board</T>
          </Toggle>
          <Toggle value="calendar">
            <T context="pipeline laid out as a month of days">Calendar</T>
          </Toggle>
        </ToggleGroup>
        <Menu>
          <SharedTooltipTrigger
            label={gt`Publish with an agent`}
            side="bottom"
            render={
              <MenuTrigger
                render={
                  <Button size="icon-xs" variant="ghost" aria-label={gt`Publish with an agent`} />
                }
              />
            }
          >
            <SendIcon />
          </SharedTooltipTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => props.onAgentPrompt(studioPublishingPrompt("due"))}>
              <T>Publish what is due</T>
            </MenuItem>
            <MenuItem onClick={() => props.onAgentPrompt(studioPublishingPrompt("schedule"))}>
              <T>Publish every morning</T>
            </MenuItem>
            <MenuItem onClick={() => props.onAgentPrompt(studioPublishingPrompt("connect"))}>
              <T>Connect X, LinkedIn or Ghost</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`New draft`}
          disabled={props.creating}
          onClick={props.onNewDraft}
        >
          <PlusIcon />
        </Button>
      </StudioBar>

      {pieces.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <KanbanIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>Nothing in the pipeline yet</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Every draft shows up here, from a loose idea to the day it goes out.</T>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button disabled={props.creating} onClick={props.onNewDraft}>
              <PlusIcon />
              <T>New draft</T>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <DndContext
          sensors={sensors}
          onDragStart={(event) => setDragging(String(event.active.id))}
          onDragCancel={() => setDragging(null)}
          onDragEnd={onDragEnd}
        >
          {view === "board" ? (
            <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-4 pt-2 pb-4">
              {PIECE_STATUSES.map((status) => {
                const column = pieces.filter((piece) => piece.meta.status === status);
                return (
                  <DropZone
                    key={status}
                    id={`status:${status}`}
                    label={statusLabels[status]}
                    className="flex min-w-52 flex-1 flex-col rounded-xl bg-(--studio-rule)/35"
                  >
                    <h2 className="flex items-center gap-2 px-3 pt-2.5 pb-1.5 text-xs font-medium text-(--studio-muted)">
                      <span className="truncate">{statusLabels[status]}</span>
                      <span className="tabular-nums opacity-70">{column.length}</span>
                    </h2>
                    <ul className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto scrollbar-gutter-both px-2 pb-2">
                      {column.map((piece) => (
                        <li key={piece.slug}>{card(piece, false)}</li>
                      ))}
                    </ul>
                  </DropZone>
                );
              })}
            </div>
          ) : (
            <div className="@container flex min-h-0 flex-1 flex-col">
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto scrollbar-gutter-both px-4 pt-2 pb-4 @4xl:flex-row">
                <MonthGrid
                  month={month}
                  today={props.today}
                  locale={locale}
                  renderDay={(day) =>
                    pieces
                      .filter((piece) => scheduledDay(piece.meta) === day)
                      .map((piece) => card(piece, true))
                  }
                />
                <DropZone
                  id={UNSCHEDULED}
                  label={gt`Not on the calendar`}
                  className="flex shrink-0 flex-col rounded-xl bg-(--studio-rule)/35 @4xl:w-64"
                >
                  <h2 className="px-3 pt-2.5 pb-1.5 text-xs font-medium text-(--studio-muted)">
                    <T>Not on the calendar</T>
                  </h2>
                  <ul className="flex min-h-16 flex-col gap-2 px-2 pb-2">
                    {pieces
                      .filter(
                        (piece) =>
                          piece.meta.status !== "published" && scheduledDay(piece.meta) === null,
                      )
                      .map((piece) => (
                        <li key={piece.slug}>{card(piece, false)}</li>
                      ))}
                  </ul>
                </DropZone>
              </div>
            </div>
          )}
          <DragOverlay dropAnimation={null}>
            {dragged ? (
              <div className="cursor-grabbing rounded-lg border border-(--studio-accent) bg-(--studio-card) px-2.5 py-2 text-sm font-medium text-(--studio-ink) shadow-lg">
                {dragged.meta.title}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}
    </div>
  );
}

function DropZone(props: {
  readonly id: string;
  readonly label: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: props.id });
  return (
    <section
      ref={setNodeRef}
      aria-label={props.label}
      data-over={isOver ? "" : undefined}
      className={cn(props.className, "outline-(--studio-accent) data-over:outline-2")}
    >
      {props.children}
    </section>
  );
}

function PieceCard(props: {
  readonly piece: VaultPiece;
  /** A one-line chip, as a day of the calendar holds it. */
  readonly compact: boolean;
  readonly dateLabel: string | null;
  readonly today: string;
  readonly statusLabels: Record<PieceStatus, string>;
  readonly onOpen: () => void;
  readonly onMove: (status: PieceStatus) => void;
  readonly onSchedule: (day: string | null) => void;
}) {
  const gt = useGT();
  const formatLabels = useFormatLabels();
  const { meta, slug } = props.piece;
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: slug });
  const day = scheduledDay(meta);
  const date = day === null ? null : dateFromKey(day);
  const late = day !== null && day < props.today && meta.status !== "published";

  if (props.compact) {
    return (
      <button
        ref={setNodeRef}
        type="button"
        className={cn(
          "block w-full cursor-pointer touch-none truncate rounded-md border border-(--studio-rule) bg-(--studio-card) px-1.5 py-0.5 text-left text-xs text-(--studio-ink) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          meta.status === "published" && "opacity-60",
          isDragging && "opacity-40",
        )}
        onClick={props.onOpen}
        {...listeners}
      >
        {meta.title}
      </button>
    );
  }

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "cursor-grab touch-none rounded-lg border border-(--studio-rule) bg-(--studio-card) p-2.5 shadow-xs/5",
        isDragging && "opacity-40",
      )}
      {...listeners}
    >
      <button
        type="button"
        className="line-clamp-3 w-full cursor-pointer rounded-sm text-left text-sm font-medium text-(--studio-ink) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={props.onOpen}
      >
        {meta.title}
      </button>
      <div
        className="mt-1.5 flex items-center gap-1 text-xs text-(--studio-muted)"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="min-w-0 flex-1 truncate">
          {meta.pillar === null
            ? formatLabels[meta.primaryFormat]
            : `${formatLabels[meta.primaryFormat]} · ${meta.pillar}`}
        </span>
        <Popover>
          <PopoverTrigger
            render={
              <Button
                size="compact"
                variant="ghost"
                aria-label={
                  props.dateLabel === null
                    ? gt`Pick the day ${{ title: meta.title }} goes out`
                    : gt`${{ title: meta.title }} goes out ${{ date: props.dateLabel }}. Change the day`
                }
              />
            }
          >
            <CalendarIcon />
            {props.dateLabel === null ? null : (
              <span className={cn("tabular-nums", late && "text-destructive")}>
                {props.dateLabel}
              </span>
            )}
          </PopoverTrigger>
          <PopoverPopup align="end">
            <div className="flex flex-col gap-2">
              <Calendar
                mode="single"
                {...(date === null ? {} : { selected: date, defaultMonth: date })}
                onSelect={(next) => {
                  if (next) props.onSchedule(localDateKey(next));
                }}
              />
              {day === null ? null : (
                <Button variant="outline" size="sm" onClick={() => props.onSchedule(null)}>
                  <T>Take it off the calendar</T>
                </Button>
              )}
            </div>
          </PopoverPopup>
        </Popover>
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Move ${{ title: meta.title }} to another stage`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuRadioGroup
              value={meta.status}
              onValueChange={(value) => {
                const status = PIECE_STATUSES.find((candidate) => candidate === value);
                if (status !== undefined) props.onMove(status);
              }}
            >
              {PIECE_STATUSES.map((status) => (
                <MenuRadioItem key={status} value={status} closeOnClick>
                  {props.statusLabels[status]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );
}

function MonthGrid(props: {
  readonly month: string;
  readonly today: string;
  readonly locale: string | undefined;
  readonly renderDay: (day: string) => ReactNode;
}) {
  const days = monthGrid(props.month);
  const first = dateFromKey(`${props.month}-01`);
  const weekday = new Intl.DateTimeFormat(props.locale, { weekday: "short" });
  const title = new Intl.DateTimeFormat(props.locale, { month: "long", year: "numeric" });
  const full = new Intl.DateTimeFormat(props.locale, { dateStyle: "full" });

  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label={first ? title.format(first) : ""}>
      <h2 className="px-1 pb-2 font-(family-name:--studio-serif) text-xl font-semibold text-(--studio-ink)">
        {first ? title.format(first) : null}
      </h2>
      <div className="grid grid-cols-7 text-xs text-(--studio-muted)">
        {days.slice(0, 7).map((day) => {
          const date = dateFromKey(day);
          return (
            <span key={day} className="px-1.5 pb-1">
              {date ? weekday.format(date) : null}
            </span>
          );
        })}
      </div>
      <div className="grid flex-1 auto-rows-fr grid-cols-7 overflow-hidden rounded-xl border border-(--studio-rule)">
        {days.map((day, index) => {
          const date = dateFromKey(day);
          return (
            <DayCell
              key={day}
              day={day}
              label={date ? full.format(date) : day}
              number={date ? date.getDate() : 0}
              outside={!day.startsWith(props.month)}
              today={day === props.today}
              edge={{ top: index >= 7, left: index % 7 !== 0 }}
            >
              {props.renderDay(day)}
            </DayCell>
          );
        })}
      </div>
    </section>
  );
}

function DayCell(props: {
  readonly day: string;
  readonly label: string;
  readonly number: number;
  readonly outside: boolean;
  readonly today: boolean;
  readonly edge: { readonly top: boolean; readonly left: boolean };
  readonly children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `day:${props.day}` });
  return (
    <div
      ref={setNodeRef}
      role="group"
      aria-label={props.label}
      data-over={isOver ? "" : undefined}
      className={cn(
        "flex min-h-24 min-w-0 flex-col gap-1 border-(--studio-rule) p-1.5 data-over:bg-(--studio-accent)/10",
        props.edge.top && "border-t",
        props.edge.left && "border-l",
        props.outside && "bg-(--studio-rule)/20",
      )}
    >
      <span
        className={cn(
          "flex size-6 items-center justify-center self-end rounded-full text-xs tabular-nums",
          props.today
            ? "bg-(--studio-ink) font-medium text-(--studio-paper)"
            : props.outside
              ? "text-(--studio-muted)/60"
              : "text-(--studio-muted)",
        )}
      >
        {props.number}
      </span>
      {props.children}
    </div>
  );
}
