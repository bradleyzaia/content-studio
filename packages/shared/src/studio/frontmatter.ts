import { isMap, parseDocument } from "yaml";

const FRONTMATTER_BLOCK = /^﻿?---[ \t]*\r?\n((?:[\s\S]*?\r?\n)??)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

export type FrontmatterData = Readonly<Record<string, unknown>>;

export interface MarkdownParts {
  /** The YAML between the fences, without them; null when the file has no frontmatter. */
  readonly frontmatter: string | null;
  readonly data: FrontmatterData;
  readonly body: string;
}

function readData(frontmatter: string): FrontmatterData {
  const document = parseDocument(frontmatter, { prettyErrors: false });
  if (document.errors.length > 0 || !isMap(document.contents)) return {};
  const data: unknown = document.toJS();
  return data !== null && typeof data === "object" ? (data as FrontmatterData) : {};
}

/** Malformed YAML reads as no data, and its text is kept so a save never drops it. */
export function splitFrontmatter(source: string): MarkdownParts {
  const match = FRONTMATTER_BLOCK.exec(source);
  if (!match) return { frontmatter: null, data: {}, body: source.replace(/^﻿/, "") };
  const frontmatter = match[1] ?? "";
  return {
    frontmatter,
    data: readData(frontmatter),
    body: source.slice(match[0].length).replace(/^(?:[ \t]*\r?\n)+/, ""),
  };
}

export function joinFrontmatter(frontmatter: string | null, body: string): string {
  const text = body.replace(/^\s*\n/, "");
  if (frontmatter === null) return text;
  const yaml =
    frontmatter.length === 0 || frontmatter.endsWith("\n") ? frontmatter : `${frontmatter}\n`;
  return `---\n${yaml}---\n${text.length > 0 ? `\n${text}` : ""}`;
}

/**
 * Sets keys in place, so comments, key order and unknown keys survive. `undefined` removes a key.
 * Frontmatter that is not a YAML map is replaced, since nothing in it can be addressed.
 */
export function patchFrontmatter(
  frontmatter: string | null,
  patch: Readonly<Record<string, unknown>>,
): string | null {
  const document = parseDocument(frontmatter ?? "", { prettyErrors: false });
  if (document.errors.length > 0 || !isMap(document.contents)) {
    document.contents = document.createNode({}) as typeof document.contents;
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) document.delete(key);
    else document.set(key, value);
  }
  if (isMap(document.contents) && document.contents.items.length === 0) return null;
  return document.toString({ lineWidth: 0, flowCollectionPadding: false });
}
