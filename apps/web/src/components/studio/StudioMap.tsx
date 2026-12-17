import {
  type Canvas,
  type CanvasEdge,
  type CanvasNode,
  type CanvasPoint,
  type CanvasSide,
  canvasBounds,
  curveBetween,
  edgeCurve,
  facingSide,
  groupMembers,
  nodeAt,
  parseCanvas,
  serializeCanvas,
  sidePoint,
  snapToGrid,
} from "@t3tools/shared/studio/canvas";
import {
  dateFromKey,
  journalDateKeyFromPath,
  journalEntryPath,
  pieceSlugFromPath,
  vaultFileLabel,
} from "@t3tools/shared/studio/vault";
import { T, useGT } from "gt-react";
import {
  BrainCircuitIcon,
  FilePlus2Icon,
  FileTextIcon,
  LinkIcon,
  MinusIcon,
  NotebookPenIcon,
  PlusIcon,
  ScanIcon,
  SquareDashedIcon,
  StickyNoteIcon,
  Trash2Icon,
} from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useEffectEvent,
  useId,
  useState,
} from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn, randomUUID } from "~/lib/utils";

import { Button } from "../ui/button";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { type StudioSynthesis, studioSynthesisPrompt } from "./studioAgent";
import { useStudioDocument } from "./studioDocumentSession";
import type { StudioVaultRef, VaultPiece } from "./studioVault";

import "./studio.css";

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.5;
const CARD = { width: 260, height: 120 };
const MIN_SIZE = { width: 120, height: 60 };
const GROUP_PADDING = 40;
const SIDES: ReadonlyArray<CanvasSide> = ["top", "right", "bottom", "left"];
const COLORS = ["1", "2", "3", "4", "5", "6"] as const;
/** A press that travels less than this is a click, not a drag. */
const DRAG_SLOP = 3;

interface View {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

type Gesture =
  | {
      readonly kind: "pan";
      readonly startX: number;
      readonly startY: number;
      readonly view: View;
      readonly moved: boolean;
    }
  | {
      readonly kind: "move";
      readonly ids: ReadonlyArray<string>;
      readonly startX: number;
      readonly startY: number;
      readonly dx: number;
      readonly dy: number;
    }
  | {
      readonly kind: "resize";
      readonly id: string;
      readonly startX: number;
      readonly startY: number;
      readonly dw: number;
      readonly dh: number;
    }
  | {
      readonly kind: "connect";
      readonly from: string;
      readonly side: CanvasSide;
      readonly point: CanvasPoint;
    };

/** The room left around a card that lands beside others. */
const FREE_GAP = 20;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const newId = () => randomUUID().replaceAll("-", "").slice(0, 16);

const isHexColor = (color: string | undefined) =>
  color !== undefined && /^#[0-9a-f]{3,8}$/i.test(color);

function arrowHead(tip: CanvasPoint, from: CanvasPoint): string {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const wing = (offset: number) =>
    `${tip.x - 11 * Math.cos(angle + offset)},${tip.y - 11 * Math.sin(angle + offset)}`;
  return `${wing(0.42)} ${tip.x},${tip.y} ${wing(-0.42)}`;
}

/**
 * A mind map: cards, groups and the lines between them on a surface that pans and zooms. The
 * file is a JSON Canvas, so agents and Obsidian read and write the same map.
 */
export function StudioMap(props: {
  readonly vault: StudioVaultRef;
  readonly relativePath: string;
  readonly refreshKey?: string | null;
  readonly pieces?: ReadonlyArray<VaultPiece>;
  /** Day keys that have an entry, newest first. */
  readonly journalDays?: ReadonlyArray<string>;
  readonly onOpenFile?: ((relativePath: string) => void) | undefined;
  readonly onAgentPrompt: (prompt: string) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const viewId = useId();
  const { relativePath } = props;
  const session = useStudioDocument(props.vault, relativePath, props.refreshKey);
  const { state } = session;
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [selected, setSelected] = useState<ReadonlyArray<string>>([]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);

  const parsed = parseCanvas(state.contents);
  const canvas: Canvas = parsed ?? { nodes: [], edges: [] };
  const readable = state.status === "ready" && parsed !== null;
  const bounds = canvasBounds(canvas.nodes);
  // Until the writer moves it, the view rests on the middle of what the map holds.
  const current: View = view ?? {
    x: bounds === null ? 0 : bounds.x + bounds.width / 2,
    y: bounds === null ? 0 : bounds.y + bounds.height / 2,
    zoom: 1,
  };

  const commit = (next: Canvas) => {
    // The first edit pins the view, so the map does not slide as its middle moves.
    if (view === null) setView(current);
    session.change(serializeCanvas(next), viewId);
  };

  const toWorld = (clientX: number, clientY: number): CanvasPoint => {
    const rect = surface?.getBoundingClientRect();
    if (!rect) return { x: current.x, y: current.y };
    return {
      x: current.x + (clientX - rect.left - rect.width / 2) / current.zoom,
      y: current.y + (clientY - rect.top - rect.height / 2) / current.zoom,
    };
  };

  /** A node as it is drawn right now, mid-drag included. */
  const shown = (node: CanvasNode): CanvasNode => {
    if (gesture?.kind === "move" && gesture.ids.includes(node.id)) {
      return { ...node, x: node.x + gesture.dx, y: node.y + gesture.dy };
    }
    if (gesture?.kind === "resize" && gesture.id === node.id) {
      return {
        ...node,
        width: Math.max(MIN_SIZE.width, node.width + gesture.dw),
        height: Math.max(MIN_SIZE.height, node.height + gesture.dh),
      };
    }
    return node;
  };
  const nodes = canvas.nodes.map(shown);
  const byId = new Map(nodes.map((node) => [node.id, node]));

  /** What a selection means for moving or handing to an agent: groups bring their cards. */
  const withMembers = (ids: ReadonlyArray<string>): ReadonlyArray<string> => {
    const all = new Set(ids);
    for (const id of ids) {
      const node = canvas.nodes.find((candidate) => candidate.id === id);
      if (node?.type !== "group") continue;
      for (const member of groupMembers(node, canvas.nodes)) all.add(member.id);
    }
    return [...all];
  };

  const capture = (event: ReactPointerEvent) => {
    surface?.setPointerCapture(event.pointerId);
    surface?.focus({ preventScroll: true });
  };

  const beginPan = (event: ReactPointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    capture(event);
    setGesture({
      kind: "pan",
      startX: event.clientX,
      startY: event.clientY,
      view: current,
      moved: false,
    });
  };

  const beginMove = (event: ReactPointerEvent, node: CanvasNode) => {
    if (event.button !== 0 || editing === node.id) return;
    event.stopPropagation();
    capture(event);
    const next = event.shiftKey
      ? selected.includes(node.id)
        ? selected.filter((id) => id !== node.id)
        : [...selected, node.id]
      : selected.includes(node.id)
        ? selected
        : [node.id];
    setSelected(next);
    setSelectedEdge(null);
    if (editing !== null) setEditing(null);
    if (!next.includes(node.id)) return;
    setGesture({
      kind: "move",
      ids: withMembers(next),
      startX: event.clientX,
      startY: event.clientY,
      dx: 0,
      dy: 0,
    });
  };

  const beginResize = (event: ReactPointerEvent, node: CanvasNode) => {
    event.stopPropagation();
    capture(event);
    setGesture({
      kind: "resize",
      id: node.id,
      startX: event.clientX,
      startY: event.clientY,
      dw: 0,
      dh: 0,
    });
  };

  const beginConnect = (event: ReactPointerEvent, node: CanvasNode, side: CanvasSide) => {
    event.stopPropagation();
    capture(event);
    setGesture({
      kind: "connect",
      from: node.id,
      side,
      point: toWorld(event.clientX, event.clientY),
    });
  };

  const onPointerMove = (event: ReactPointerEvent) => {
    if (gesture === null) return;
    const dx = event.clientX - ("startX" in gesture ? gesture.startX : 0);
    const dy = event.clientY - ("startY" in gesture ? gesture.startY : 0);
    switch (gesture.kind) {
      case "pan":
        if (!gesture.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
        setGesture({ ...gesture, moved: true });
        setView({
          ...gesture.view,
          x: gesture.view.x - dx / gesture.view.zoom,
          y: gesture.view.y - dy / gesture.view.zoom,
        });
        return;
      case "move":
        setGesture({ ...gesture, dx: dx / current.zoom, dy: dy / current.zoom });
        return;
      case "resize":
        setGesture({ ...gesture, dw: dx / current.zoom, dh: dy / current.zoom });
        return;
      case "connect":
        setGesture({ ...gesture, point: toWorld(event.clientX, event.clientY) });
    }
  };

  const onPointerUp = (event: ReactPointerEvent) => {
    if (gesture === null) return;
    surface?.releasePointerCapture(event.pointerId);
    setGesture(null);
    switch (gesture.kind) {
      case "pan":
        if (!gesture.moved) {
          setSelected([]);
          setSelectedEdge(null);
          setEditing(null);
        }
        return;
      case "move":
        if (Math.hypot(gesture.dx, gesture.dy) * current.zoom < DRAG_SLOP) return;
        commit({
          ...canvas,
          nodes: canvas.nodes.map((node) =>
            gesture.ids.includes(node.id)
              ? { ...node, x: snapToGrid(node.x + gesture.dx), y: snapToGrid(node.y + gesture.dy) }
              : node,
          ),
        });
        return;
      case "resize":
        commit({
          ...canvas,
          nodes: canvas.nodes.map((node) =>
            node.id === gesture.id
              ? {
                  ...node,
                  width: Math.max(MIN_SIZE.width, snapToGrid(node.width + gesture.dw)),
                  height: Math.max(MIN_SIZE.height, snapToGrid(node.height + gesture.dh)),
                }
              : node,
          ),
        });
        return;
      case "connect": {
        const from = canvas.nodes.find((node) => node.id === gesture.from);
        if (!from) return;
        const start = sidePoint(from, gesture.side);
        const hit = nodeAt(
          canvas.nodes.filter((node) => node.id !== from.id),
          gesture.point,
        );
        // Let go over empty space and the line grows a new card there.
        const target: CanvasNode = hit ?? {
          id: newId(),
          type: "text",
          text: "",
          x: snapToGrid(gesture.point.x - CARD.width / 2),
          y: snapToGrid(gesture.point.y - CARD.height / 2),
          ...CARD,
        };
        if (hit === null && Math.hypot(gesture.point.x - start.x, gesture.point.y - start.y) < 24) {
          return;
        }
        const edge: CanvasEdge = {
          id: newId(),
          fromNode: from.id,
          fromSide: gesture.side,
          toNode: target.id,
          toSide: facingSide(target, start),
        };
        commit({
          nodes: hit === null ? [...canvas.nodes, target] : canvas.nodes,
          edges: [...canvas.edges, edge],
        });
        if (hit === null) {
          setSelected([target.id]);
          setEditing(target.id);
        }
      }
    }
  };

  const onWheel = useEffectEvent((event: WheelEvent) => {
    if (!surface || !readable) return;
    // A card being edited scrolls its own text.
    if (event.target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    if (!(event.ctrlKey || event.metaKey)) {
      setView({
        ...current,
        x: current.x + event.deltaX / current.zoom,
        y: current.y + event.deltaY / current.zoom,
      });
      return;
    }
    const rect = surface.getBoundingClientRect();
    const zoom = clamp(current.zoom * Math.exp(-event.deltaY * 0.01), MIN_ZOOM, MAX_ZOOM);
    const offsetX = event.clientX - rect.left - rect.width / 2;
    const offsetY = event.clientY - rect.top - rect.height / 2;
    // The point under the pointer stays under the pointer.
    setView({
      zoom,
      x: current.x + offsetX / current.zoom - offsetX / zoom,
      y: current.y + offsetY / current.zoom - offsetY / zoom,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React's wheel listener is passive, and zooming the map must stop the browser from zooming the page
  useEffect(() => {
    if (!surface) return;
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => surface.removeEventListener("wheel", onWheel);
  }, [surface]);

  const zoomBy = (factor: number) =>
    setView({ ...current, zoom: clamp(current.zoom * factor, MIN_ZOOM, MAX_ZOOM) });

  const fit = () => {
    const rect = surface?.getBoundingClientRect();
    if (!rect || bounds === null) {
      setView({ x: 0, y: 0, zoom: 1 });
      return;
    }
    setView({
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
      zoom: clamp(
        Math.min(rect.width / (bounds.width + 160), rect.height / (bounds.height + 160)),
        MIN_ZOOM,
        1,
      ),
    });
  };

  const addNode = (node: CanvasNode, edit: boolean) => {
    commit({ ...canvas, nodes: [...canvas.nodes, node] });
    setSelected([node.id]);
    setSelectedEdge(null);
    setEditing(edit ? node.id : null);
  };

  /** New cards land in the middle of the view, or in the nearest gap when a card is there. */
  const freeSpot = (size: { readonly width: number; readonly height: number }): CanvasPoint => {
    const origin = {
      x: snapToGrid(current.x - size.width / 2),
      y: snapToGrid(current.y - size.height / 2),
    };
    const cards = canvas.nodes.filter((node) => node.type !== "group");
    const taken = (spot: CanvasPoint) =>
      cards.some(
        (node) =>
          spot.x < node.x + node.width + FREE_GAP &&
          node.x < spot.x + size.width + FREE_GAP &&
          spot.y < node.y + node.height + FREE_GAP &&
          node.y < spot.y + size.height + FREE_GAP,
      );
    for (let ring = 0; ring <= 6; ring += 1) {
      for (let column = -ring; column <= ring; column += 1) {
        for (let row = -ring; row <= ring; row += 1) {
          if (Math.max(Math.abs(column), Math.abs(row)) !== ring) continue;
          const spot = {
            x: origin.x + column * snapToGrid(size.width + FREE_GAP * 2),
            y: origin.y + row * snapToGrid(size.height + FREE_GAP * 2),
          };
          if (!taken(spot)) return spot;
        }
      }
    }
    return origin;
  };

  const addCard = () =>
    addNode({ id: newId(), type: "text", text: "", ...freeSpot(CARD), ...CARD }, true);

  const addFile = (file: string) =>
    addNode(
      { id: newId(), type: "file", file, ...freeSpot(CARD), width: CARD.width, height: 80 },
      false,
    );

  const addGroup = () => {
    const around = canvasBounds(canvas.nodes.filter((node) => selected.includes(node.id)));
    const frame =
      around === null
        ? { ...freeSpot({ width: 480, height: 320 }), width: 480, height: 320 }
        : {
            x: around.x - GROUP_PADDING,
            y: around.y - GROUP_PADDING,
            width: around.width + GROUP_PADDING * 2,
            height: around.height + GROUP_PADDING * 2,
          };
    const group: CanvasNode = { id: newId(), type: "group", label: "", ...frame };
    // Groups are drawn first, so they sit behind the cards they hold.
    commit({ ...canvas, nodes: [group, ...canvas.nodes] });
    setSelected([group.id]);
    setSelectedEdge(null);
    setEditing(group.id);
  };

  const removeSelection = () => {
    if (selectedEdge !== null) {
      commit({ ...canvas, edges: canvas.edges.filter((edge) => edge.id !== selectedEdge) });
      setSelectedEdge(null);
      return;
    }
    if (selected.length === 0) return;
    commit({
      nodes: canvas.nodes.filter((node) => !selected.includes(node.id)),
      edges: canvas.edges.filter(
        (edge) => !selected.includes(edge.fromNode) && !selected.includes(edge.toNode),
      ),
    });
    setSelected([]);
  };

  const patchNode = (id: string, patch: (node: CanvasNode) => CanvasNode) =>
    commit({ ...canvas, nodes: canvas.nodes.map((node) => (node.id === id ? patch(node) : node)) });

  const setColor = (color: string | undefined) =>
    commit({
      ...canvas,
      nodes: canvas.nodes.map((node) => {
        if (!selected.includes(node.id)) return node;
        const { color: _color, ...rest } = node;
        return color === undefined ? rest : { ...rest, color };
      }),
    });

  const finishText = (node: CanvasNode, text: string) => {
    setEditing(null);
    if (node.type === "text" && text !== node.text)
      patchNode(node.id, (target) => ({ ...target, text }));
    if (node.type === "group" && text !== (node.label ?? "")) {
      patchNode(node.id, (target) => {
        const { label: _label, ...rest } = target as Extract<CanvasNode, { type: "group" }>;
        return text.trim().length === 0 ? rest : { ...rest, label: text.trim() };
      });
    }
  };

  const finishEdgeLabel = (edge: CanvasEdge, label: string) => {
    setEditing(null);
    if (label.trim() === (edge.label ?? "")) return;
    commit({
      ...canvas,
      edges: canvas.edges.map((candidate) => {
        if (candidate.id !== edge.id) return candidate;
        const { label: _label, ...rest } = candidate;
        return label.trim().length === 0 ? rest : { ...rest, label: label.trim() };
      }),
    });
  };

  /** Double-click: write on a card, name a group, open a file or a link. */
  const editNode = (node: CanvasNode) => {
    if (node.type === "text" || node.type === "group") {
      setSelected([node.id]);
      setEditing(node.id);
    }
    if (node.type === "file") props.onOpenFile?.(node.file);
    if (node.type === "link" && /^https?:\/\//i.test(node.url)) {
      window.open(node.url, "_blank", "noopener,noreferrer");
    }
  };

  const pieceTitles = new Map((props.pieces ?? []).map((piece) => [piece.path, piece.meta.title]));
  const dayLabel = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const fileLabel = (file: string): string => {
    const day = journalDateKeyFromPath(file);
    const date = day === null ? null : dateFromKey(day);
    return date !== null ? dayLabel.format(date) : (pieceTitles.get(file) ?? vaultFileLabel(file));
  };

  const synthesize = (kind: StudioSynthesis) => {
    const ids = selected.length === 0 ? null : withMembers(selected);
    const cards = canvas.nodes
      .filter((node) => ids === null || ids.includes(node.id))
      .map((node) => {
        switch (node.type) {
          case "text":
            return { kind: "text" as const, text: node.text };
          case "file":
            return { kind: "file" as const, text: node.file };
          case "link":
            return { kind: "link" as const, text: node.url };
          case "group":
            return { kind: "group" as const, text: node.label ?? "" };
        }
      });
    session.flush();
    props.onAgentPrompt(studioSynthesisPrompt(kind, relativePath, cards));
  };

  const draft =
    gesture?.kind === "connect"
      ? (() => {
          const from = byId.get(gesture.from);
          return from
            ? curveBetween(sidePoint(from, gesture.side), gesture.side, gesture.point, null)
            : null;
        })()
      : null;

  const colorLabels: Record<(typeof COLORS)[number], string> = {
    "1": gt({ context: "a card color" })`Red`,
    "2": gt({ context: "a card color" })`Orange`,
    "3": gt({ context: "a card color" })`Yellow`,
    "4": gt({ context: "a card color" })`Green`,
    "5": gt({ context: "a card color" })`Blue`,
    "6": gt({ context: "a card color" })`Purple`,
  };
  const synthesisLabels: ReadonlyArray<readonly [StudioSynthesis, string]> = [
    ["outline", gt`Outline what these say`],
    ["thesis", gt`Find the hidden thesis`],
    ["thread", gt`Turn into a thread`],
    ["essay", gt`Turn into an essay`],
    ["script", gt`Turn into a video script`],
  ];

  return (
    <div data-studio-canvas="" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={setSurface}
        data-studio-map=""
        role="application"
        aria-label={gt`Mind map`}
        tabIndex={0}
        className={cn(
          "relative min-h-0 flex-1 touch-none overflow-hidden outline-none select-none",
          gesture?.kind === "pan" && gesture.moved ? "cursor-grabbing" : "cursor-default",
        )}
        style={{
          backgroundSize: `${20 * current.zoom}px ${20 * current.zoom}px`,
          backgroundPosition: `calc(50% - ${current.x * current.zoom}px) calc(50% - ${current.y * current.zoom}px)`,
        }}
        onPointerDown={readable ? beginPan : undefined}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setGesture(null)}
        onDoubleClick={(event) => {
          if (!readable || editing !== null) return;
          const point = toWorld(event.clientX, event.clientY);
          // A press on a card captures the pointer, so its double-click can arrive here instead.
          const hit = nodeAt(canvas.nodes, point);
          if (hit !== null) {
            editNode(hit);
            return;
          }
          addNode(
            {
              id: newId(),
              type: "text",
              text: "",
              x: snapToGrid(point.x - CARD.width / 2),
              y: snapToGrid(point.y - CARD.height / 2),
              ...CARD,
            },
            true,
          );
        }}
        onKeyDown={(event) => {
          if (editing !== null || event.target !== event.currentTarget) return;
          if (event.key === "Delete" || event.key === "Backspace") {
            event.preventDefault();
            removeSelection();
          }
          if (event.key === "Escape" && (selected.length > 0 || selectedEdge !== null)) {
            event.stopPropagation();
            setSelected([]);
            setSelectedEdge(null);
          }
        }}
      >
        <div
          className="pointer-events-none absolute top-1/2 left-1/2 origin-top-left"
          style={{
            transform: `translate(${-current.x * current.zoom}px, ${-current.y * current.zoom}px) scale(${current.zoom})`,
          }}
        >
          {nodes
            .filter((node) => node.type === "group")
            .map((node) => (
              <MapNode
                key={node.id}
                node={node}
                label={node.type === "group" ? (node.label ?? "") : ""}
                selected={selected.includes(node.id)}
                editing={editing === node.id}
                onPointerDown={(event) => beginMove(event, node)}
                onResize={(event) => beginResize(event, node)}
                onConnect={(event, side) => beginConnect(event, node, side)}
                onEdit={() => editNode(node)}
                onFinish={(text) => finishText(node, text)}
              />
            ))}
          <svg className="absolute top-0 left-0 size-px overflow-visible" aria-hidden>
            {canvas.edges.map((edge) => {
              const from = byId.get(edge.fromNode);
              const to = byId.get(edge.toNode);
              if (!from || !to) return null;
              const curve = edgeCurve(edge, from, to);
              const path = `M ${curve.start.x} ${curve.start.y} C ${curve.startControl.x} ${curve.startControl.y}, ${curve.endControl.x} ${curve.endControl.y}, ${curve.end.x} ${curve.end.y}`;
              return (
                <g
                  key={edge.id}
                  data-canvas-edge=""
                  data-selected={selectedEdge === edge.id ? "" : undefined}
                >
                  <path d={path} data-canvas-edge-line="" />
                  {edge.toEnd === "none" ? null : (
                    <polyline
                      points={arrowHead(curve.end, curve.endControl)}
                      data-canvas-edge-line=""
                    />
                  )}
                  {edge.fromEnd === "arrow" ? (
                    <polyline
                      points={arrowHead(curve.start, curve.startControl)}
                      data-canvas-edge-line=""
                    />
                  ) : null}
                  <path
                    d={path}
                    data-canvas-edge-hit=""
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      surface?.focus({ preventScroll: true });
                      setSelected([]);
                      setSelectedEdge(edge.id);
                    }}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      setEditing(`edge:${edge.id}`);
                    }}
                  />
                </g>
              );
            })}
            {draft ? (
              <path
                d={`M ${draft.start.x} ${draft.start.y} C ${draft.startControl.x} ${draft.startControl.y}, ${draft.endControl.x} ${draft.endControl.y}, ${draft.end.x} ${draft.end.y}`}
                data-canvas-edge-line=""
                data-canvas-edge-draft=""
              />
            ) : null}
          </svg>
          {canvas.edges.map((edge) => {
            const from = byId.get(edge.fromNode);
            const to = byId.get(edge.toNode);
            const editingLabel = editing === `edge:${edge.id}`;
            if (!from || !to || (!editingLabel && !edge.label)) return null;
            const { middle } = edgeCurve(edge, from, to);
            return (
              <div
                key={edge.id}
                data-canvas-edge-label=""
                className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs"
                style={{ left: middle.x, top: middle.y }}
                onPointerDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  setEditing(`edge:${edge.id}`);
                }}
              >
                {editingLabel ? (
                  <input
                    autoFocus
                    defaultValue={edge.label ?? ""}
                    aria-label={gt`Line label`}
                    className="w-32 bg-transparent text-center outline-none"
                    onPointerDown={(event) => event.stopPropagation()}
                    onBlur={(event) => finishEdgeLabel(edge, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === "Escape")
                        event.currentTarget.blur();
                    }}
                  />
                ) : (
                  edge.label
                )}
              </div>
            );
          })}
          {nodes
            .filter((node) => node.type !== "group")
            .map((node) => (
              <MapNode
                key={node.id}
                node={node}
                label={
                  node.type === "file" ? fileLabel(node.file) : node.type === "link" ? node.url : ""
                }
                selected={selected.includes(node.id)}
                editing={editing === node.id}
                onPointerDown={(event) => beginMove(event, node)}
                onResize={(event) => beginResize(event, node)}
                onConnect={(event, side) => beginConnect(event, node, side)}
                onEdit={() => editNode(node)}
                onFinish={(text) => finishText(node, text)}
              />
            ))}
        </div>

        {state.status === "loading" ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Spinner />
          </div>
        ) : state.status === "failed" || parsed === null ? (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm"
            role="alert"
          >
            <p>
              {state.error ?? <T>This file is not a map Studio can read. It is left as it is.</T>}
            </p>
            <Button size="sm" variant="outline" onClick={session.refresh}>
              <T>Try again</T>
            </Button>
          </div>
        ) : canvas.nodes.length === 0 ? (
          <p className="pointer-events-none absolute inset-x-0 top-1/2 px-6 text-center font-(family-name:--studio-serif) text-lg text-(--studio-muted) italic">
            <T>Double-click anywhere to drop your first idea.</T>
          </p>
        ) : null}
      </div>

      {readable ? (
        <div
          role="toolbar"
          aria-label={gt`Map tools`}
          className="absolute top-3 left-3 flex items-center gap-0.5 rounded-xl border border-border/70 bg-popover p-1 text-popover-foreground shadow-lg/5"
        >
          <SharedTooltipTrigger
            label={gt`Add a card`}
            side="bottom"
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Add a card`}
                onClick={addCard}
              />
            }
          >
            <StickyNoteIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={selected.length > 0 ? gt`Group the selection` : gt`Add a group`}
            side="bottom"
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={selected.length > 0 ? gt`Group the selection` : gt`Add a group`}
                onClick={addGroup}
              />
            }
          >
            <SquareDashedIcon />
          </SharedTooltipTrigger>
          <Menu>
            <SharedTooltipTrigger
              label={gt`Add a journal entry or a piece`}
              side="bottom"
              render={
                <MenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`Add a journal entry or a piece`}
                    />
                  }
                />
              }
            >
              <FilePlus2Icon />
            </SharedTooltipTrigger>
            <MenuPopup align="start">
              {(props.pieces ?? []).length === 0 && (props.journalDays ?? []).length === 0 ? (
                <MenuItem disabled>
                  <T>Nothing written yet</T>
                </MenuItem>
              ) : null}
              {(props.pieces ?? []).length > 0 ? (
                <MenuGroup>
                  <MenuGroupLabel>
                    <T context="heading of the list of pieces of writing">Drafts</T>
                  </MenuGroupLabel>
                  {(props.pieces ?? []).slice(0, 12).map((piece) => (
                    <MenuItem key={piece.path} onClick={() => addFile(piece.path)}>
                      {piece.meta.title}
                    </MenuItem>
                  ))}
                </MenuGroup>
              ) : null}
              {(props.journalDays ?? []).length > 0 ? (
                <MenuGroup>
                  <MenuGroupLabel>
                    <T context="the writer's daily journal">Journal</T>
                  </MenuGroupLabel>
                  {(props.journalDays ?? []).slice(0, 8).map((day) => {
                    const path = journalEntryPath(day);
                    return path === null ? null : (
                      <MenuItem key={day} onClick={() => addFile(path)}>
                        {fileLabel(path)}
                      </MenuItem>
                    );
                  })}
                </MenuGroup>
              ) : null}
            </MenuPopup>
          </Menu>
          <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Zoom out`}
            onClick={() => zoomBy(1 / 1.25)}
          >
            <MinusIcon />
          </Button>
          <span className="w-9 text-center text-xs text-muted-foreground tabular-nums">
            {Math.round(current.zoom * 100)}%
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Zoom in`}
            onClick={() => zoomBy(1.25)}
          >
            <PlusIcon />
          </Button>
          <SharedTooltipTrigger
            label={gt`Fit the map in view`}
            side="bottom"
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Fit the map in view`}
                onClick={fit}
              />
            }
          >
            <ScanIcon />
          </SharedTooltipTrigger>
        </div>
      ) : null}

      {readable && canvas.nodes.length > 0 ? (
        <div
          role="toolbar"
          aria-label={gt`Selection`}
          className="absolute top-3 right-3 flex items-center gap-0.5 rounded-xl border border-border/70 bg-popover p-1 text-popover-foreground shadow-lg/5"
        >
          {selected.length > 0 ? (
            <>
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  data-canvas-color={color}
                  data-canvas-swatch=""
                  aria-label={colorLabels[color]}
                  className="size-5 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => setColor(color)}
                />
              ))}
              <button
                type="button"
                data-canvas-swatch=""
                aria-label={gt`No color`}
                className="size-5 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => setColor(undefined)}
              />
              <span aria-hidden className="mx-1 h-4 w-px bg-border" />
            </>
          ) : null}
          {selected.length > 0 || selectedEdge !== null ? (
            <SharedTooltipTrigger
              label={gt`Delete`}
              side="bottom"
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Delete`}
                  onClick={removeSelection}
                />
              }
            >
              <Trash2Icon />
            </SharedTooltipTrigger>
          ) : null}
          <Menu>
            <MenuTrigger render={<Button size="compact" variant="ghost" />}>
              <BrainCircuitIcon />
              {selected.length > 0 ? (
                <T context="button that hands the selected cards of a mind map to an agent">
                  Synthesize selection
                </T>
              ) : (
                <T context="button that hands a whole mind map to an agent">Synthesize map</T>
              )}
            </MenuTrigger>
            <MenuPopup align="end">
              {synthesisLabels.map(([kind, label]) => (
                <MenuItem key={kind} onClick={() => synthesize(kind)}>
                  {label}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </div>
      ) : null}
    </div>
  );
}

function MapNode(props: {
  readonly node: CanvasNode;
  /** A group's name, a file's title or a link's address. */
  readonly label: string;
  readonly selected: boolean;
  readonly editing: boolean;
  readonly onPointerDown: (event: ReactPointerEvent) => void;
  readonly onResize: (event: ReactPointerEvent) => void;
  readonly onConnect: (event: ReactPointerEvent, side: CanvasSide) => void;
  /** Double-click: edit a card or a group's name, open a file or a link. */
  readonly onEdit: () => void;
  readonly onFinish: (text: string) => void;
}) {
  const gt = useGT();
  const { node } = props;
  const preset = COLORS.find((color) => color === node.color);
  const FileIcon =
    node.type === "file" && pieceSlugFromPath(node.file) === null ? NotebookPenIcon : FileTextIcon;

  return (
    <div
      data-canvas-node=""
      data-canvas-kind={node.type}
      data-canvas-color={preset ?? (isHexColor(node.color) ? "custom" : undefined)}
      data-selected={props.selected ? "" : undefined}
      className="group/node pointer-events-auto absolute rounded-xl"
      style={{
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        ...(preset === undefined && isHexColor(node.color)
          ? { ["--canvas-tint" as string]: node.color }
          : {}),
      }}
      onPointerDown={props.onPointerDown}
      onDoubleClick={(event) => {
        event.stopPropagation();
        props.onEdit();
      }}
    >
      {node.type === "group" ? (
        <div className="absolute bottom-full left-1 mb-1 max-w-full text-xs font-medium text-(--studio-muted)">
          {props.editing ? (
            <input
              autoFocus
              defaultValue={props.label}
              aria-label={gt`Group name`}
              placeholder={gt`Name this group`}
              className="w-48 bg-transparent outline-none"
              onPointerDown={(event) => event.stopPropagation()}
              onBlur={(event) => props.onFinish(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
              }}
            />
          ) : (
            <span className="block truncate">
              {props.label || <T context="a group of cards with no name yet">Untitled group</T>}
            </span>
          )}
        </div>
      ) : node.type === "text" ? (
        props.editing ? (
          <textarea
            autoFocus
            defaultValue={node.text}
            aria-label={gt`Card text`}
            className="block size-full resize-none rounded-xl bg-transparent px-3.5 py-3 font-(family-name:--studio-serif) text-base leading-snug outline-none select-text"
            onPointerDown={(event) => event.stopPropagation()}
            onBlur={(event) => props.onFinish(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (
                event.key === "Escape" ||
                (event.key === "Enter" && (event.metaKey || event.ctrlKey))
              ) {
                event.currentTarget.blur();
              }
            }}
          />
        ) : (
          <p className="size-full overflow-hidden px-3.5 py-3 font-(family-name:--studio-serif) text-base leading-snug whitespace-pre-wrap">
            {node.text}
          </p>
        )
      ) : (
        <div className="flex size-full items-center gap-2.5 overflow-hidden px-3.5">
          {node.type === "file" ? (
            <FileIcon className="size-4 shrink-0 text-(--studio-muted)" />
          ) : (
            <LinkIcon className="size-4 shrink-0 text-(--studio-muted)" />
          )}
          <span className="min-w-0 truncate text-sm font-medium">{props.label}</span>
        </div>
      )}
      {props.editing
        ? null
        : SIDES.map((side) => (
            <span
              key={side}
              data-canvas-handle={side}
              className="absolute size-3 cursor-crosshair rounded-full opacity-0 transition-opacity group-hover/node:opacity-100 group-data-selected/node:opacity-100"
              onPointerDown={(event) => props.onConnect(event, side)}
            />
          ))}
      {props.editing ? null : (
        <span
          data-canvas-resize=""
          className="absolute right-1 bottom-1 size-3 cursor-nwse-resize opacity-0 group-hover/node:opacity-100 group-data-selected/node:opacity-100"
          onPointerDown={props.onResize}
        />
      )}
    </div>
  );
}
