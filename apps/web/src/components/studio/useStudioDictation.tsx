import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { type RefObject, useRef } from "react";

import { ComposerSpeechControls } from "~/components/chat/ComposerSpeechButton";
import { VoiceInputSetup } from "~/components/chat/VoiceInputSetup";
import { useDictationShortcut } from "~/speech/useDictationShortcut";
import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import { primaryServerKeybindingsAtom } from "~/state/server";

import type { StudioEditorHandle } from "./StudioEditor";

/**
 * Talks into the page with T3's own voice input. The recorder works on a plain-text draft, so it
 * is given only the characters around the caret, which is all it needs to space the transcript,
 * and what it adds is typed into the document at the caret.
 */
export function useStudioDictation(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly ownerKey: string;
  readonly label: string;
  readonly editorRef: RefObject<StudioEditorHandle | null>;
  readonly targetRef: RefObject<HTMLElement | null>;
  readonly disabled: boolean;
}) {
  const { editorRef } = input;
  const caret = useRef<{ readonly before: string; readonly after: string } | null>(null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const speech = useEnvironmentSpeechInput({
    environmentId: input.environmentId,
    projectId: input.projectId,
    ownerKey: input.ownerKey,
    label: input.label,
    disabled: input.disabled,
    readsActivity: false,
    readDraft: () => {
      const context = caret.current ??
        editorRef.current?.caretContext() ?? { before: "", after: "" };
      caret.current = context;
      const at = context.before.length;
      return { text: context.before + context.after, selection: { start: at, end: at } };
    },
    commitDraft: (text) => {
      const context = caret.current ?? { before: "", after: "" };
      caret.current = null;
      const spoken = text.slice(context.before.length, text.length - context.after.length);
      const needsSpace = /\S$/.test(context.before) && /^\S/.test(spoken);
      editorRef.current?.insertText(needsSpace ? ` ${spoken}` : spoken);
    },
  });
  // Each recording reads the caret where it starts, not where an abandoned one left off.
  const start = () => {
    caret.current = null;
    return speech.start();
  };
  const shortcutLabel = useDictationShortcut({
    keybindings,
    speech: { ...speech, start },
    disabled: input.disabled,
    terminalOpen: false,
    modelPickerOpen: false,
    targetRef: input.targetRef,
  });
  return { ...speech, start, shortcutLabel };
}

export function StudioDictationControls({
  speech,
  disabled,
}: {
  readonly speech: ReturnType<typeof useStudioDictation>;
  readonly disabled: boolean;
}) {
  return (
    <>
      {speech.available || speech.state.phase !== "idle" ? (
        <ComposerSpeechControls
          size="compact"
          state={speech.state}
          shortcutLabel={speech.shortcutLabel}
          disabled={disabled}
          onStart={() => void speech.start()}
          onPrewarm={speech.prewarm}
          onStop={() => void speech.stop()}
          onCancel={speech.cancel}
          onSkipPostProcessing={speech.skipPostProcessing}
        />
      ) : null}
      <VoiceInputSetup
        environmentId={speech.transcriptionEnvironmentId}
        open={speech.setup.open}
        step={speech.setup.step}
        status={speech.status}
        model={speech.setup.model}
        language={speech.setup.language}
        downloading={speech.setup.downloading}
        error={speech.setup.error}
        onOpenChange={speech.setup.setOpen}
        onRetryCatalog={speech.setup.retryCatalog}
        onDownload={() => void speech.setup.download()}
        onCancelDownload={() => void speech.setup.cancelDownload()}
        onStartRecording={() => void speech.setup.startRecording()}
      />
    </>
  );
}
