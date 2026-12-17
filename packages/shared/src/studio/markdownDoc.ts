import type { Nodes, PhrasingContent, Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

/**
 * Markdown to the Studio editor's document and back. The document is ProseMirror JSON with
 * Tiptap's node names. Markdown the editor has no node for (tables, HTML, footnotes, reference
 * links) is carried verbatim in `rawMarkdown` nodes and marks, so opening and saving a file
 * never drops it.
 */
export interface StudioDocMark {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
}

export interface StudioDocNode {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly content?: ReadonlyArray<StudioDocNode>;
  readonly marks?: ReadonlyArray<StudioDocMark>;
  readonly text?: string;
}

/** The block node and the inline mark that carry markdown verbatim. */
export const RAW_MARKDOWN = "rawMarkdown";
export const RAW_INLINE = "rawInline";
export const STUDIO_IMAGE = "studioImage";

const parser = unified().use(remarkParse).use(remarkGfm);

const sourceOf = (source: string, node: Nodes): string => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? "" : source.slice(start, end);
};

const textNode = (text: string, marks: ReadonlyArray<StudioDocMark>): StudioDocNode =>
  marks.length > 0 ? { type: "text", text, marks } : { type: "text", text };

function inlineNodes(
  source: string,
  nodes: ReadonlyArray<PhrasingContent>,
  marks: ReadonlyArray<StudioDocMark>,
): StudioDocNode[] {
  const withMark = (mark: StudioDocMark) => [
    ...marks.filter((entry) => entry.type !== mark.type),
    mark,
  ];
  return nodes.flatMap((node): StudioDocNode[] => {
    switch (node.type) {
      case "text": {
        const text = node.value.replace(/[ \t]*\r?\n[ \t]*/g, " ");
        return text.length > 0 ? [textNode(text, marks)] : [];
      }
      case "emphasis":
        return inlineNodes(source, node.children, withMark({ type: "italic" }));
      case "strong":
        return inlineNodes(source, node.children, withMark({ type: "bold" }));
      case "delete":
        return inlineNodes(source, node.children, withMark({ type: "strike" }));
      case "link":
        return inlineNodes(
          source,
          node.children,
          withMark({ type: "link", attrs: { href: node.url, title: node.title ?? null } }),
        );
      case "inlineCode":
        // The editor's code mark stands alone; it cannot nest in bold or a link.
        return node.value.length > 0 ? [textNode(node.value, [{ type: "code" }])] : [];
      case "break":
        return [{ type: "hardBreak" }];
      case "image": {
        const link = marks.filter((mark) => mark.type === "link");
        return [
          {
            type: STUDIO_IMAGE,
            attrs: { src: node.url, alt: node.alt ?? "", title: node.title ?? null },
            ...(link.length > 0 ? { marks: link } : {}),
          },
        ];
      }
      default: {
        const raw = sourceOf(source, node);
        return raw.length > 0 ? [textNode(raw, [{ type: RAW_INLINE }])] : [];
      }
    }
  });
}

const rawBlock = (source: string, node: Nodes): StudioDocNode[] => {
  const raw = sourceOf(source, node);
  return raw.length > 0 ? [{ type: RAW_MARKDOWN, content: [{ type: "text", text: raw }] }] : [];
};

function blockNodes(source: string, nodes: ReadonlyArray<RootContent>): StudioDocNode[] {
  return nodes.flatMap((node): StudioDocNode[] => {
    switch (node.type) {
      case "paragraph": {
        const content = inlineNodes(source, node.children, []);
        return [content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" }];
      }
      case "heading": {
        const content = inlineNodes(source, node.children, []);
        return [{ type: "heading", attrs: { level: node.depth }, content }];
      }
      case "blockquote":
        return [{ type: "blockquote", content: blockNodes(source, node.children) }];
      case "thematicBreak":
        return [{ type: "horizontalRule" }];
      case "code": {
        const language = [node.lang, node.meta].filter(Boolean).join(" ") || null;
        return [
          {
            type: "codeBlock",
            attrs: { language },
            ...(node.value.length > 0 ? { content: [{ type: "text", text: node.value }] } : {}),
          },
        ];
      }
      case "list": {
        const tasks = node.children.filter((item) => typeof item.checked === "boolean").length;
        // The editor's task list holds only tasks, so a list mixing both kinds stays as written.
        if (tasks > 0 && tasks < node.children.length) return rawBlock(source, node);
        const isTaskList = tasks > 0;
        const items = node.children.map((item): StudioDocNode => {
          const children = blockNodes(source, item.children);
          // Both item kinds must open with a paragraph.
          const content =
            children[0]?.type === "paragraph" ? children : [{ type: "paragraph" }, ...children];
          return isTaskList
            ? { type: "taskItem", attrs: { checked: item.checked === true }, content }
            : { type: "listItem", content };
        });
        if (isTaskList) return [{ type: "taskList", content: items }];
        return node.ordered
          ? [{ type: "orderedList", attrs: { start: node.start ?? 1 }, content: items }]
          : [{ type: "bulletList", content: items }];
      }
      default:
        return rawBlock(source, node);
    }
  });
}

export function markdownToStudioDoc(markdown: string): StudioDocNode {
  const root: Root = parser.parse(markdown);
  const content = blockNodes(markdown, root.children);
  return { type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" }] };
}

const hasMark = (node: StudioDocNode, type: string) =>
  node.marks?.some((mark) => mark.type === type) === true;

function escapeText(text: string): string {
  return (
    text
      .replace(/\s*\n\s*/g, " ")
      // A backslash before punctuation would otherwise escape it.
      .replace(/\\(?=[!-/:-@[-`{-~])/g, "\\\\")
      .replace(/[*`]/g, "\\$&")
      // Underscores inside a word never open emphasis.
      .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
      .replace(/~(?=~)|(?<=~)~/g, "\\~")
      .replace(/\[(?=[^\]\n]*\](?:\(|\[|:))/g, "\\[")
      .replace(/<(?=[A-Za-z/!?])/g, "\\<")
      .replace(/&(?=(?:#\d+|#[xX][0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]*);)/g, "\\&")
  );
}

/** Text that opens a line must not read as a heading, quote, list item, rule or setext underline. */
function escapeLineStart(line: string): string {
  if (/^#{1,6}(?:\s|$)/.test(line) || /^>/.test(line)) return `\\${line}`;
  if (/^[-+](?:\s|$)/.test(line) || /^(?:=+|-+)\s*$/.test(line)) return `\\${line}`;
  return line.replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
}

const codeSpan = (text: string): string => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && text.trim().length > 0) ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
};

const linkDestination = (href: string, title: unknown): string => {
  const url = /[\s()<>]/.test(href) || href.length === 0 ? `<${href.replace(/[<>]/g, "")}>` : href;
  return typeof title === "string" && title.length > 0
    ? `${url} "${title.replace(/"/g, '\\"')}"`
    : url;
};

const WRAPPING_MARKS = ["link", "bold", "italic", "strike"] as const;
const DELIMITERS = { bold: "**", italic: "*", strike: "~~" } as const;

const markOf = (node: StudioDocNode, type: string) =>
  node.marks?.find((mark) => mark.type === type);

const sameMark = (left: StudioDocMark | undefined, right: StudioDocMark | undefined) =>
  left !== undefined &&
  right !== undefined &&
  left.attrs?.href === right.attrs?.href &&
  left.attrs?.title === right.attrs?.title;

function inlineLeaf(node: StudioDocNode): string {
  if (node.type === "hardBreak") return "\\\n";
  if (node.type === STUDIO_IMAGE) {
    const { src, alt, title } = node.attrs ?? {};
    const label = typeof alt === "string" ? alt.replace(/[[\]]/g, "\\$&") : "";
    return `![${label}](${linkDestination(typeof src === "string" ? src : "", title)})`;
  }
  const text = node.text ?? "";
  if (hasMark(node, RAW_INLINE)) return text;
  if (hasMark(node, "code")) return codeSpan(text);
  return escapeText(text);
}

/** Wraps each run of nodes sharing a mark once, outermost first, so delimiters always pair. */
function inlineMarkdown(nodes: ReadonlyArray<StudioDocNode>, applied: ReadonlySet<string>): string {
  let out = "";
  for (let index = 0; index < nodes.length;) {
    const node = nodes[index]!;
    const leaf = hasMark(node, "code") || hasMark(node, RAW_INLINE);
    const type = leaf
      ? undefined
      : WRAPPING_MARKS.find((mark) => !applied.has(mark) && hasMark(node, mark));
    if (type === undefined) {
      out += inlineLeaf(node);
      index += 1;
      continue;
    }
    const mark = markOf(node, type);
    let end = index + 1;
    while (end < nodes.length && sameMark(mark, markOf(nodes[end]!, type))) end += 1;
    const inner = inlineMarkdown(nodes.slice(index, end), new Set([...applied, type]));
    if (type === "link") {
      const href = typeof mark?.attrs?.href === "string" ? mark.attrs.href : "";
      const plain = nodes
        .slice(index, end)
        .map((entry) => entry.text ?? "")
        .join("");
      // A bare URL the parser linked by itself goes back as it was written.
      out +=
        plain === href && /^https?:\/\/[^\s<]*[\p{L}\p{N}/]$/u.test(href)
          ? href
          : `[${inner}](${linkDestination(href, mark?.attrs?.title)})`;
    } else {
      // Delimiters must hug the text, so surrounding spaces move outside them.
      const [, lead = "", core = "", trail = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner) ?? [];
      const delimiter = DELIMITERS[type];
      out += core.length > 0 ? `${lead}${delimiter}${core}${delimiter}${trail}` : inner;
    }
    index = end;
  }
  return out;
}

const inlineContent = (node: StudioDocNode): string => {
  const nodes = [...(node.content ?? [])];
  // A break that ends the block would leave a literal backslash behind.
  while (nodes.at(-1)?.type === "hardBreak") nodes.pop();
  return inlineMarkdown(nodes, new Set())
    .split("\n")
    .map((line, index) => escapeLineStart(index === 0 ? line.trimStart() : line))
    .join("\n")
    .trimEnd();
};

const indentAfterFirst = (text: string, first: string, rest: string): string =>
  text
    .split("\n")
    .map((line, index) => (index === 0 ? `${first}${line}` : line.length > 0 ? rest + line : line))
    .join("\n");

const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);

function listMarkdown(node: StudioDocNode): string {
  const items = node.content ?? [];
  const tight = items.every((item) =>
    (item.content ?? []).every((child, index) =>
      index === 0 ? child.type === "paragraph" : LIST_TYPES.has(child.type),
    ),
  );
  const start = typeof node.attrs?.start === "number" ? node.attrs.start : 1;
  return items
    .map((item, index) => {
      const marker =
        node.type === "orderedList"
          ? `${start + index}. `
          : node.type === "taskList"
            ? `- [${item.attrs?.checked === true ? "x" : " "}] `
            : "- ";
      const indent = " ".repeat(node.type === "orderedList" ? marker.length : 2);
      const body = blocksMarkdown(item.content ?? [], tight ? "\n" : "\n\n");
      return indentAfterFirst(body, marker, indent).trimEnd();
    })
    .join(tight ? "\n" : "\n\n");
}

function blockMarkdown(node: StudioDocNode): string | null {
  switch (node.type) {
    case "paragraph": {
      const text = inlineContent(node);
      return text.length > 0 ? text : null;
    }
    case "heading": {
      const level = typeof node.attrs?.level === "number" ? node.attrs.level : 1;
      const text = inlineContent(node).replace(/\\\n/g, " ");
      return `${"#".repeat(Math.min(6, Math.max(1, level)))} ${text}`.trimEnd();
    }
    case "blockquote":
      return blocksMarkdown(node.content ?? [], "\n\n")
        .split("\n")
        .map((line) => (line.length > 0 ? `> ${line}` : ">"))
        .join("\n");
    case "horizontalRule":
      return "---";
    case "codeBlock": {
      const text = (node.content ?? []).map((child) => child.text ?? "").join("");
      const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
      const fence = "`".repeat(longest + 1);
      const language = typeof node.attrs?.language === "string" ? node.attrs.language : "";
      return `${fence}${language}\n${text.length > 0 ? `${text}\n` : ""}${fence}`;
    }
    case "bulletList":
    case "orderedList":
    case "taskList":
      return (node.content?.length ?? 0) > 0 ? listMarkdown(node) : null;
    case RAW_MARKDOWN: {
      const text = (node.content ?? []).map((child) => child.text ?? "").join("");
      return text.trim().length > 0 ? text.replace(/\n+$/, "") : null;
    }
    default:
      return null;
  }
}

function blocksMarkdown(nodes: ReadonlyArray<StudioDocNode>, separator: string): string {
  let out = "";
  let previous: StudioDocNode | null = null;
  for (const node of nodes) {
    const text = blockMarkdown(node);
    if (text === null) continue;
    if (previous !== null) {
      // Two lists of one kind in a row would read back as one list.
      const merges = previous.type === node.type && LIST_TYPES.has(node.type);
      out += merges ? "\n\n<!-- -->\n\n" : separator;
    }
    out += text;
    previous = node;
  }
  return out;
}

/** Ends with one newline; an empty document is the empty string. */
export function studioDocToMarkdown(doc: StudioDocNode): string {
  const text = blocksMarkdown(doc.content ?? [], "\n\n");
  return text.length > 0 ? `${text}\n` : "";
}

/** The document's prose without markup, for word counts. */
export function studioDocText(doc: StudioDocNode): string {
  if (doc.type === RAW_MARKDOWN || doc.type === "codeBlock") return "";
  if (doc.type === "text") return hasMark(doc, RAW_INLINE) ? "" : (doc.text ?? "");
  return (doc.content ?? []).map(studioDocText).join(doc.type === "paragraph" ? "" : "\n");
}
