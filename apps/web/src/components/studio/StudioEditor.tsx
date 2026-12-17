import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import {
  markdownToStudioDoc,
  studioDocToMarkdown,
  type StudioDocNode,
} from "@t3tools/shared/studio/markdownDoc";
import { useGT } from "gt-react";
import { MessageCircleIcon, ScissorsIcon, ZapIcon, SwordsIcon } from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import type { StudioAgentAction } from "./studioAgent";
import { markOutsideEdit, STUDIO_EDITOR_EXTENSIONS } from "./studioEditorExtensions";

import "./studio.css";

const EMIT_DEBOUNCE_MS = 150;
const SELECTION_SETTLE_MS = 140;
/** Half the widest the selection bar gets, so it never hangs off the column. */
const SELECTION_BAR_HALF_WIDTH = 190;

export interface StudioEditorHandle {
  readonly focus: () => void;
  readonly element: () => HTMLElement | null;
  /** The characters on either side of the caret, which decide how dictated text is spaced. */
  readonly caretContext: () => { readonly before: string; readonly after: string };
  readonly insertText: (text: string) => void;
}

interface SelectionBar {
  readonly passage: string;
  readonly top: number;
  readonly left: number;
  readonly below: boolean;
}

const toMarkdown = (doc: ProseMirrorNode) => studioDocToMarkdown(doc.toJSON() as StudioDocNode);

function measureSelection(editor: Editor, wrapper: HTMLElement | null): SelectionBar | null {
  const { from, to, empty } = editor.state.selection;
  if (empty || wrapper === null || !editor.isFocused) return null;
  const passage = toMarkdown(editor.state.doc.cut(from, to)).trim();
  if (passage.length === 0) return null;
  const start = editor.view.coordsAtPos(from);
  const end = editor.view.coordsAtPos(to, -1);
  const bounds = wrapper.getBoundingClientRect();
  const top = Math.min(start.top, end.top);
  const oneLine = Math.abs(start.top - end.top) < 4;
  const center = oneLine ? (start.left + end.right) / 2 - bounds.left : bounds.width / 2;
  const below = top < 120;
  return {
    passage,
    below,
    top: (below ? Math.max(start.bottom, end.bottom) : top) - bounds.top,
    left: Math.min(
      Math.max(center, SELECTION_BAR_HALF_WIDTH),
      Math.max(SELECTION_BAR_HALF_WIDTH, bounds.width - SELECTION_BAR_HALF_WIDTH),
    ),
  };
}

export function StudioEditor(props: {
  readonly markdown: string;
  /** Counts every replacement of `markdown`; one this editor did not type is loaded into it. */
  readonly revision: number;
  readonly ownRevision: boolean;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly focusMode: boolean;
  readonly autoFocus?: boolean;
  readonly handleRef?: Ref<StudioEditorHandle>;
  readonly onChange: (markdown: string) => void;
  readonly onAgentAction?: ((action: StudioAgentAction, passage: string) => void) | undefined;
}) {
  const gt = useGT();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const emitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The newest document outlives the editor, whose view is gone by the time an unmount flushes.
  const unsentDoc = useRef<ProseMirrorNode | null>(null);
  const [selectionBar, setSelectionBar] = useState<SelectionBar | null>(null);

  const emit = useStableCallback(() => {
    if (emitTimer.current !== null) clearTimeout(emitTimer.current);
    emitTimer.current = null;
    const doc = unsentDoc.current;
    unsentDoc.current = null;
    if (doc !== null) props.onChange(toMarkdown(doc));
  });
  const scheduleEmit = useStableCallback((doc: ProseMirrorNode) => {
    unsentDoc.current = doc;
    if (emitTimer.current !== null) clearTimeout(emitTimer.current);
    emitTimer.current = setTimeout(emit, EMIT_DEBOUNCE_MS);
  });
  // Shown once the selection rests, so it does not chase a drag or a held Shift+Arrow.
  const scheduleSelectionBar = useStableCallback((current: Editor) => {
    if (selectionTimer.current !== null) clearTimeout(selectionTimer.current);
    setSelectionBar(null);
    if (current.state.selection.empty || props.onAgentAction === undefined) return;
    selectionTimer.current = setTimeout(() => {
      selectionTimer.current = null;
      if (!current.isDestroyed) setSelectionBar(measureSelection(current, wrapperRef.current));
    }, SELECTION_SETTLE_MS);
  });

  const editor = useEditor(
    {
      extensions: STUDIO_EDITOR_EXTENSIONS,
      content: markdownToStudioDoc(props.markdown) as JSONContent,
      autofocus: props.autoFocus === true ? "end" : false,
      editorProps: {
        attributes: {
          class: "studio-prose",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": props.ariaLabel,
        },
        // Keeps the line being written away from the edges of the page.
        scrollThreshold: 96,
        scrollMargin: 96,
      },
      onUpdate: ({ editor: current }) => scheduleEmit(current.state.doc),
      onSelectionUpdate: ({ editor: current }) => scheduleSelectionBar(current),
      onBlur: ({ editor: current }) => {
        emit();
        scheduleSelectionBar(current);
      },
    },
    [],
  );
  const isEmpty = useEditorState({ editor, selector: (snapshot) => snapshot.editor.isEmpty });

  const appliedRevision = useRef(props.revision);
  const { revision, ownRevision, markdown } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads text that changed outside this editor (an agent's edit, another view) into the ProseMirror document
  useEffect(() => {
    if (appliedRevision.current === revision) return;
    appliedRevision.current = revision;
    if (ownRevision || toMarkdown(editor.state.doc) === markdown) return;
    if (emitTimer.current !== null) clearTimeout(emitTimer.current);
    emitTimer.current = null;
    unsentDoc.current = null;
    const before = editor.state.doc;
    editor.commands.setContent(markdownToStudioDoc(markdown) as JSONContent, { emitUpdate: false });
    const changedAt = markOutsideEdit(editor, before);
    // Follows the edit only while the writer is not in the page themselves.
    if (changedAt !== null && !editor.isFocused) {
      const block = editor.view.nodeDOM(changedAt);
      if (block instanceof HTMLElement) block.scrollIntoView({ block: "center" });
    }
  }, [editor, revision, ownRevision, markdown]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the last keystrokes when the editor unmounts inside its debounce
  useEffect(
    () => () => {
      emit();
      if (selectionTimer.current !== null) clearTimeout(selectionTimer.current);
    },
    [emit],
  );

  useImperativeHandle(props.handleRef, () => ({
    // Tiptap's own focus command waits a frame, long enough for the next keystroke to land elsewhere.
    focus: () => editor.view.focus(),
    element: () => wrapperRef.current,
    caretContext: () => {
      const { doc, selection } = editor.state;
      const { from, to } = selection;
      return {
        before: doc.textBetween(Math.max(0, from - 1), from, "\n", " "),
        after: doc.textBetween(to, Math.min(doc.content.size, to + 1), "\n", " "),
      };
    },
    insertText: (text) => {
      const { from, to } = editor.state.selection;
      editor.view.dispatch(editor.state.tr.insertText(text, from, to).scrollIntoView());
      editor.commands.focus();
    },
  }));

  const runAction = (action: StudioAgentAction) => {
    if (selectionBar === null) return;
    props.onAgentAction?.(action, selectionBar.passage);
    setSelectionBar(null);
  };
  const actions = [
    { action: "tighten", label: gt`Tighten`, icon: ScissorsIcon },
    { action: "challenge", label: gt`Challenge this`, icon: SwordsIcon },
    { action: "hook", label: gt`Sharper hook`, icon: ZapIcon },
    { action: "ask", label: gt`Ask agent`, icon: MessageCircleIcon },
  ] as const;

  return (
    <div
      ref={wrapperRef}
      data-studio-editor=""
      className="relative"
      data-focus-mode={props.focusMode ? "" : undefined}
    >
      {isEmpty ? (
        <p
          aria-hidden
          data-studio-placeholder=""
          className="pointer-events-none absolute inset-x-0 top-0"
        >
          {props.placeholder}
        </p>
      ) : null}
      <EditorContent editor={editor} />
      {selectionBar ? (
        <div
          role="toolbar"
          aria-label={gt`Ask an agent about the selection`}
          className={cn(
            "absolute z-20 flex w-max -translate-x-1/2 items-center gap-0.5 rounded-xl border border-border/70 bg-popover p-1 text-popover-foreground shadow-lg/10",
            selectionBar.below ? "mt-2" : "-mt-2 -translate-y-full",
          )}
          style={{ top: selectionBar.top, left: selectionBar.left }}
          // Keeps the selection: a pressed button would otherwise take focus and collapse it.
          onMouseDown={(event) => event.preventDefault()}
        >
          {actions.map(({ action, label, icon: Icon }) => (
            <Button key={action} size="compact" variant="ghost" onClick={() => runAction(action)}>
              <Icon />
              {label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
