import { Extension, Mark, mergeAttributes, Node } from "@tiptap/core";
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
];
