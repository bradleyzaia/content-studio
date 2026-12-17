import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { dateFromKey, journalEntryPath, type TalkModeMeta } from "@t3tools/shared/studio/vault";
import { T, useGT } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { useState } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { studioTalkPrompt } from "./studioAgent";
import type { VaultPiece } from "./studioVault";
import { useStudioAgentHandoff } from "./useStudioAgentHandoff";

import "./studio.css";

const NO_SOURCE = "none";

/**
 * Talk mode: pick how the agent should question you, say what is on your mind, and the
 * conversation opens as an ordinary thread with a page of the vault beside it.
 */
export function StudioTalk(props: {
  readonly project: { readonly environmentId: EnvironmentId; readonly id: ProjectId };
  readonly modes: ReadonlyArray<TalkModeMeta>;
  readonly pieces: ReadonlyArray<VaultPiece>;
  /** Day keys that have an entry, newest first. */
  readonly journalDays: ReadonlyArray<string>;
  readonly today: string;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const handoff = useStudioAgentHandoff(props.project);
  const [pickedMode, setPickedMode] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [source, setSource] = useState(NO_SOURCE);
  const [starting, setStarting] = useState(false);
  const mode = props.modes.find((candidate) => candidate.path === pickedMode) ?? props.modes[0];
  const dayLabel = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });

  const sources = [
    { value: NO_SOURCE, path: null, label: gt`Nothing, just talk` },
    ...props.journalDays.slice(0, 14).flatMap((day) => {
      const path = journalEntryPath(day);
      const date = dateFromKey(day);
      if (path === null || date === null) return [];
      return [
        {
          value: path,
          path,
          label:
            day === props.today
              ? gt`Today's journal entry`
              : gt`Journal, ${{ date: dayLabel.format(date) }}`,
        },
      ];
    }),
    ...props.pieces.map((piece) => ({
      value: piece.path,
      path: piece.path,
      label: piece.meta.title,
    })),
  ];
  const picked = sources.find((candidate) => candidate.value === source) ?? sources[0]!;

  const start = async () => {
    if (mode === undefined || starting) return;
    setStarting(true);
    // With nothing to start from, today's journal sits beside the talk to catch what comes out of it.
    await handoff({
      relativePath: picked.path ?? journalEntryPath(props.today) ?? mode.path,
      prompt: studioTalkPrompt({ modePath: mode.path, topic, sourcePath: picked.path }),
    });
    setStarting(false);
  };

  return (
    <div
      data-studio-canvas=""
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-6 py-12 sm:px-10">
        <header>
          <h2 className="font-(family-name:--studio-serif) text-4xl leading-tight font-semibold tracking-tight text-balance">
            <T>What do you want to talk through?</T>
          </h2>
          <p className="mt-2 text-sm text-(--studio-muted)">
            <T>
              Pick how you want to be questioned. The talk opens as a thread, so you can speak
              instead of type and switch models as you go.
            </T>
          </p>
        </header>

        {props.modes.length === 0 ? (
          <p className="text-sm text-(--studio-muted)" role="status">
            <T>
              This vault has no talk modes. Add a Markdown file to <code>content/brand/modes</code>{" "}
              that says how the agent should question you.
            </T>
          </p>
        ) : (
          <div
            role="radiogroup"
            aria-label={gt({ context: "ways the agent can question the writer" })`Talk mode`}
            className="grid gap-2 sm:grid-cols-2"
          >
            {props.modes.map((candidate) => (
              <button
                key={candidate.path}
                type="button"
                role="radio"
                aria-checked={candidate.path === mode?.path}
                onClick={() => setPickedMode(candidate.path)}
                className={cn(
                  "flex cursor-pointer flex-col gap-1 rounded-xl border border-(--studio-rule) px-4 py-3 text-left outline-none transition-colors",
                  "hover:border-(--studio-accent)/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  "aria-checked:border-(--studio-accent) aria-checked:bg-(--studio-accent)/8",
                )}
              >
                <span className="text-sm font-medium">{candidate.title}</span>
                <span className="text-xs leading-relaxed text-(--studio-muted)">
                  {candidate.summary}
                </span>
              </button>
            ))}
          </div>
        )}

        <textarea
          value={topic}
          rows={4}
          aria-label={gt`What is on your mind`}
          placeholder={gt`A decision you are stuck on, a story you keep telling, today's mess. Or leave this empty and just start.`}
          className="block field-sizing-content min-h-28 w-full resize-none rounded-xl border border-(--studio-rule) bg-transparent px-4 py-3 font-(family-name:--studio-serif) text-lg leading-relaxed outline-none placeholder:text-(--studio-muted)/70 focus-visible:border-(--studio-accent)"
          onChange={(event) => setTopic(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
            event.preventDefault();
            void start();
          }}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 text-sm text-(--studio-muted)">
            <span className="shrink-0">
              <T context="label before a choice of what a conversation starts from">Start from</T>
            </span>
            <Select
              value={picked.value}
              onValueChange={(value) => {
                if (value !== null) setSource(value);
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto max-w-64"
                aria-label={gt`What the talk starts from`}
              >
                <SelectValue>{picked.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {sources.map((candidate) => (
                  <SelectItem key={candidate.value} value={candidate.value}>
                    {candidate.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <Button disabled={mode === undefined || starting} onClick={() => void start()}>
            <MessagesSquareIcon />
            <T>Start talking</T>
          </Button>
        </div>
      </div>
    </div>
  );
}
