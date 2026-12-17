/**
 * The JSON Canvas 1.0 format (jsoncanvas.org), which Obsidian also reads. Maps are stored as
 * `content/maps/<name>.canvas.json`.
 */
export type CanvasSide = "top" | "right" | "bottom" | "left";
export type CanvasEnd = "none" | "arrow";

interface CanvasNodeBase {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** A preset `"1"`–`"6"` or a hex color. */
  readonly color?: string;
}

export interface CanvasTextNode extends CanvasNodeBase {
  readonly type: "text";
  readonly text: string;
}

export interface CanvasFileNode extends CanvasNodeBase {
  readonly type: "file";
  /** A vault file, relative to the project root. */
  readonly file: string;
  readonly subpath?: string;
}

export interface CanvasLinkNode extends CanvasNodeBase {
  readonly type: "link";
  readonly url: string;
}

export interface CanvasGroupNode extends CanvasNodeBase {
  readonly type: "group";
  readonly label?: string;
}

export type CanvasNode = CanvasTextNode | CanvasFileNode | CanvasLinkNode | CanvasGroupNode;

export interface CanvasEdge {
  readonly id: string;
  readonly fromNode: string;
  readonly toNode: string;
  readonly fromSide?: CanvasSide;
  readonly toSide?: CanvasSide;
  readonly fromEnd?: CanvasEnd;
  readonly toEnd?: CanvasEnd;
  readonly color?: string;
  readonly label?: string;
}

export interface Canvas {
  readonly nodes: ReadonlyArray<CanvasNode>;
  readonly edges: ReadonlyArray<CanvasEdge>;
}

export const EMPTY_CANVAS: Canvas = { nodes: [], edges: [] };

const SIDES: ReadonlyArray<CanvasSide> = ["top", "right", "bottom", "left"];
const ENDS: ReadonlyArray<CanvasEnd> = ["none", "arrow"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { readonly [P in K]?: V };

const optionalText = <K extends string>(key: K, value: unknown) =>
  optional(key, typeof value === "string" ? value : undefined);

const optionalChoice = <K extends string, V extends string>(
  key: K,
  options: ReadonlyArray<V>,
  value: unknown,
) =>
  optional(
    key,
    options.find((option) => option === value),
  );

function readNode(value: unknown): CanvasNode | null {
  if (!isRecord(value) || typeof value.id !== "string" || value.id.length === 0) return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every((side) => typeof side === "number" && Number.isFinite(side)))
    return null;
  const base = {
    id: value.id,
    x: x as number,
    y: y as number,
    width: width as number,
    height: height as number,
    ...optionalText("color", value.color),
  };
  switch (value.type) {
    case "text":
      return { ...base, type: "text", text: typeof value.text === "string" ? value.text : "" };
    case "file":
      return typeof value.file === "string"
        ? { ...base, type: "file", file: value.file, ...optionalText("subpath", value.subpath) }
        : null;
    case "link":
      return typeof value.url === "string" ? { ...base, type: "link", url: value.url } : null;
    case "group":
      return { ...base, type: "group", ...optionalText("label", value.label) };
    default:
      return null;
  }
}

function readEdge(value: unknown, nodeIds: ReadonlySet<string>): CanvasEdge | null {
  if (!isRecord(value) || typeof value.id !== "string" || value.id.length === 0) return null;
  const { fromNode, toNode } = value;
  if (typeof fromNode !== "string" || typeof toNode !== "string") return null;
  if (!nodeIds.has(fromNode) || !nodeIds.has(toNode)) return null;
  return {
    id: value.id,
    fromNode,
    toNode,
    ...optionalChoice("fromSide", SIDES, value.fromSide),
    ...optionalChoice("toSide", SIDES, value.toSide),
    ...optionalChoice("fromEnd", ENDS, value.fromEnd),
    ...optionalChoice("toEnd", ENDS, value.toEnd),
    ...optionalText("color", value.color),
    ...optionalText("label", value.label),
  };
}

/**
 * Reads what it can: nodes and edges it does not understand are dropped, as are edges whose ends
 * are gone. Null means the text is not a canvas at all, which a caller must not save over.
 */
export function parseCanvas(source: string): Canvas | null {
  if (source.trim().length === 0) return EMPTY_CANVAS;
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const seen = new Set<string>();
  const nodes = (Array.isArray(value.nodes) ? value.nodes : []).flatMap((entry) => {
    const node = readNode(entry);
    if (node === null || seen.has(node.id)) return [];
    seen.add(node.id);
    return [node];
  });
  const edges = (Array.isArray(value.edges) ? value.edges : []).flatMap(
    (entry) => readEdge(entry, seen) ?? [],
  );
  return { nodes, edges };
}

/** Tab-indented with one node or edge per line, so a moved card is a one-line diff. */
export function serializeCanvas(canvas: Canvas): string {
  const list = (entries: ReadonlyArray<unknown>) =>
    entries.length === 0
      ? "[]"
      : `[\n${entries.map((entry) => `\t\t${JSON.stringify(entry)}`).join(",\n")}\n\t]`;
  return `{\n\t"nodes": ${list(canvas.nodes)},\n\t"edges": ${list(canvas.edges)}\n}\n`;
}

export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}

export interface CanvasRect extends CanvasPoint {
  readonly width: number;
  readonly height: number;
}

/** Cards rest on this grid, which keeps a map tidy and its diffs small. */
export const CANVAS_GRID = 20;

export const snapToGrid = (value: number) => Math.round(value / CANVAS_GRID) * CANVAS_GRID;

const center = (rect: CanvasRect): CanvasPoint => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});

export function canvasBounds(nodes: ReadonlyArray<CanvasRect>): CanvasRect | null {
  if (nodes.length === 0) return null;
  const left = Math.min(...nodes.map((node) => node.x));
  const top = Math.min(...nodes.map((node) => node.y));
  const right = Math.max(...nodes.map((node) => node.x + node.width));
  const bottom = Math.max(...nodes.map((node) => node.y + node.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function sidePoint(rect: CanvasRect, side: CanvasSide): CanvasPoint {
  const middle = center(rect);
  switch (side) {
    case "top":
      return { x: middle.x, y: rect.y };
    case "bottom":
      return { x: middle.x, y: rect.y + rect.height };
    case "left":
      return { x: rect.x, y: middle.y };
    case "right":
      return { x: rect.x + rect.width, y: middle.y };
  }
}

/** The side of `rect` that looks toward `point`. */
export function facingSide(rect: CanvasRect, point: CanvasPoint): CanvasSide {
  const middle = center(rect);
  const dx = (point.x - middle.x) / Math.max(rect.width, 1);
  const dy = (point.y - middle.y) / Math.max(rect.height, 1);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

const contains = (outer: CanvasRect, inner: CanvasRect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** The nodes that travel with a group: the ones that sit wholly inside it. */
export function groupMembers(
  group: CanvasGroupNode,
  nodes: ReadonlyArray<CanvasNode>,
): ReadonlyArray<CanvasNode> {
  return nodes.filter((node) => node.id !== group.id && contains(group, node));
}

/** The node under a point: a card before the group it lies in, and the last drawn first. */
export function nodeAt(nodes: ReadonlyArray<CanvasNode>, point: CanvasPoint): CanvasNode | null {
  const hit = nodes.filter((node) => contains(node, { ...point, width: 0, height: 0 }));
  return (
    hit.findLast((node) => node.type !== "group") ??
    [...hit].sort((left, right) => left.width * left.height - right.width * right.height)[0] ??
    null
  );
}

const SIDE_NORMALS: Record<CanvasSide, CanvasPoint> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

export interface CanvasCurve {
  readonly start: CanvasPoint;
  readonly startControl: CanvasPoint;
  readonly endControl: CanvasPoint;
  readonly end: CanvasPoint;
  /** Where a label sits. */
  readonly middle: CanvasPoint;
}

/** A cubic curve that leaves and arrives square to the sides it joins. */
export function curveBetween(
  start: CanvasPoint,
  startSide: CanvasSide,
  end: CanvasPoint,
  endSide: CanvasSide | null,
): CanvasCurve {
  const reach = Math.min(160, Math.max(40, Math.hypot(end.x - start.x, end.y - start.y) / 2));
  const push = (point: CanvasPoint, side: CanvasSide | null): CanvasPoint =>
    side === null
      ? point
      : {
          x: point.x + SIDE_NORMALS[side].x * reach,
          y: point.y + SIDE_NORMALS[side].y * reach,
        };
  const startControl = push(start, startSide);
  const endControl = push(end, endSide);
  return {
    start,
    startControl,
    endControl,
    end,
    middle: {
      x: (start.x + 3 * startControl.x + 3 * endControl.x + end.x) / 8,
      y: (start.y + 3 * startControl.y + 3 * endControl.y + end.y) / 8,
    },
  };
}

/** An edge's curve. Sides the file does not pin are the ones that face the other node. */
export function edgeCurve(
  edge: Pick<CanvasEdge, "fromSide" | "toSide">,
  from: CanvasRect,
  to: CanvasRect,
): CanvasCurve {
  const fromSide = edge.fromSide ?? facingSide(from, center(to));
  const toSide = edge.toSide ?? facingSide(to, center(from));
  return curveBetween(sidePoint(from, fromSide), fromSide, sidePoint(to, toSide), toSide);
}
