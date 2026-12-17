import { type Editor, Extension, Mark, mergeAttributes, Node } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { RAW_INLINE, RAW_MARKDOWN, STUDIO_IMAGE } from "@t3tools/shared/studio/markdownDoc";

/** Markdown the editor has no node for (a table, an HTML block), edited as its source. */
const RawMarkdownBlock = Node.create({
  name: RAW_MARKDOWN,
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  parseHTML: () => [{ tag: "pre[data-raw-markdown]", preserveWhitespace: "full" }],
  renderHTML: ({ HTMLAttributes }) => [
    "pre",
    mergeAttributes(HTMLAttributes, { "data-raw-markdown": "", spellcheck: "false" }),
    0,
  ],
});

const RawMarkdownInline = Mark.create({
  name: RAW_INLINE,
  excludes: "_",
  inclusive: false,
  code: true,
  parseHTML: () => [{ tag: "span[data-raw-markdown]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "span",
    mergeAttributes(HTMLAttributes, { "data-raw-markdown": "", spellcheck: "false" }),
    0,
  ],
});

const isRemoteImage = (src: unknown): src is string =>
  typeof src === "string" && /^(?:https?:|data:image\/)/i.test(src);

/**
 * An image a browser can load is shown; a vault-relative one is shown as its path, since the
 * file lives on the project's machine and not at a URL.
 */
const StudioImage = Node.create({
  name: STUDIO_IMAGE,
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,
  addAttributes: () => ({
    src: { default: "" },
    alt: { default: "" },
    title: { default: null },
  }),
  parseHTML: () => [{ tag: "img[src]" }],
  renderHTML: ({ node, HTMLAttributes }) => {
    const { src, alt, title } = node.attrs as { src: string; alt: string; title: string | null };
    return isRemoteImage(src)
      ? ["img", mergeAttributes(HTMLAttributes, { src, alt, title, loading: "lazy" })]
      : ["span", { "data-studio-image": "", title: title ?? src }, alt.length > 0 ? alt : src];
  },
});

const currentBlockKey = new PluginKey("studioCurrentBlock");

/** Marks the top-level block holding the caret, which focus mode keeps lit while the rest dims. */
const StudioCurrentBlock = Extension.create({
  name: "studioCurrentBlock",
  addProseMirrorPlugins: () => [
    new Plugin({
      key: currentBlockKey,
      props: {
        decorations(state) {
          const { $head } = state.selection;
          if ($head.depth === 0) return null;
          const start = $head.before(1);
          const node = state.doc.nodeAt(start);
          return node === null
            ? null
            : DecorationSet.create(state.doc, [
                Decoration.node(start, start + node.nodeSize, { class: "studio-current-block" }),
              ]);
        },
      },
    }),
  ],
});

interface BlockRange {
  readonly from: number;
  readonly to: number;
}

const outsideEditKey = new PluginKey<DecorationSet>("studioOutsideEdit");

/** Lights the blocks an edit from outside the editor just changed, until the writer types. */
const StudioOutsideEdit = Extension.create({
  name: "studioOutsideEdit",
  addProseMirrorPlugins: () => [
    new Plugin({
      key: outsideEditKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, shown) {
          const ranges = tr.getMeta(outsideEditKey) as ReadonlyArray<BlockRange> | undefined;
          if (ranges === undefined) return tr.docChanged ? DecorationSet.empty : shown;
          return DecorationSet.create(
            tr.doc,
            ranges.map(({ from, to }) =>
              Decoration.node(from, to, { class: "studio-outside-edit" }),
            ),
          );
        },
      },
      props: { decorations: (state) => outsideEditKey.getState(state) },
    }),
  ],
});

/**
 * Marks the top-level blocks the document has that `before` did not, and returns where the first
 * one starts, or null when nothing was added or rewritten.
 */
export function markOutsideEdit(editor: Editor, before: ProseMirrorNode): number | null {
  const after = editor.state.doc;
  let start = 0;
  while (
    start < before.childCount &&
    start < after.childCount &&
    before.child(start).eq(after.child(start))
  ) {
    start += 1;
  }
  let end = after.childCount;
  for (
    let old = before.childCount;
    old > start && end > start && before.child(old - 1).eq(after.child(end - 1));
    old -= 1
  ) {
    end -= 1;
  }
  const ranges: BlockRange[] = [];
  let position = 0;
  for (let index = 0; index < end; index += 1) {
    const size = after.child(index).nodeSize;
    if (index >= start) ranges.push({ from: position, to: position + size });
    position += size;
  }
  editor.view.dispatch(editor.state.tr.setMeta(outsideEditKey, ranges));
  return ranges[0]?.from ?? null;
}

/**
 * Tab starts a bullet from a plain line and nests a list item under the one above it. It never
 * leaves the page; Shift+Tab, which the list items handle, is the way back out.
 */
const StudioTabLists = Extension.create({
  name: "studioTabLists",
  // Ahead of the list items' own Tab, which lets the key through when an item cannot nest.
  priority: 200,
  addKeyboardShortcuts: () => ({
    Tab: ({ editor }) => {
      const { $from } = editor.state.selection;
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        const { name } = $from.node(depth).type;
        if (name === "listItem" || name === "taskItem") {
          editor.commands.sinkListItem(name);
          return true;
        }
      }
      if ($from.parent.type.spec.code === true) {
        return editor.commands.command(({ tr }) => {
          tr.insertText("  ");
          return true;
        });
      }
      if ($from.parent.type.name === "paragraph") editor.commands.toggleBulletList();
      return true;
    },
  }),
});

/** Strikethrough on the chord word processors use, beside the editor's own Mod+Shift+S. */
const StudioStrikeChord = Extension.create({
  name: "studioStrikeChord",
  addKeyboardShortcuts: () => ({
    "Mod-Shift-x": ({ editor }) => editor.commands.toggleStrike(),
  }),
});

export const STUDIO_EDITOR_EXTENSIONS = [
  StarterKit.configure({
    // Markdown has no underline, so it could not be saved.
    underline: false,
    link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: "noopener noreferrer" } },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  RawMarkdownBlock,
  RawMarkdownInline,
  StudioImage,
  StudioCurrentBlock,
  StudioTabLists,
  StudioStrikeChord,
  StudioOutsideEdit,
];
