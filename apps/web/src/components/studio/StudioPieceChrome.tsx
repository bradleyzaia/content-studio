import type { PieceFile } from "@t3tools/shared/studio/formats";
import type { PieceStatus } from "@t3tools/shared/studio/vault";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";

import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";

export function usePieceStatusLabels(): Record<PieceStatus, string> {
  const gt = useGT();
  return {
    idea: gt({ context: "stage of a piece of writing: only an idea so far" })`Idea`,
    extracting: gt({
      context: "stage of a piece of writing: the story is being drawn out in an interview",
    })`Extracting`,
    drafting: gt({ context: "stage of a piece of writing: being written" })`Drafting`,
    review: gt({ context: "stage of a piece of writing: being reviewed" })`In review`,
    scheduled: gt({ context: "stage of a piece of writing: set to publish at a date" })`Scheduled`,
    published: gt({ context: "stage of a piece of writing: published" })`Published`,
  };
}

const PIECE_FILE_ORDER = ["essay", "thread", "script"] as const satisfies ReadonlyArray<PieceFile>;

/** Switches between the forms one piece is written in: its essay, its thread, its video script. */
export function PieceFormatMenu(props: {
  readonly value: PieceFile;
  readonly onChange: (next: PieceFile) => void;
}) {
  const gt = useGT();
  const labels: Record<PieceFile, string> = {
    essay: gt({ context: "a piece of writing in its long form" })`Essay`,
    thread: gt({ context: "a piece of writing as a series of social posts" })`Thread`,
    script: gt({ context: "a piece of writing as a script for a video" })`Video script`,
  };
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="compact" variant="ghost" />}
        aria-label={gt`Format: ${{ format: labels[props.value] }}`}
      >
        {labels[props.value]}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={props.value}
          onValueChange={(value) => {
            const next = PIECE_FILE_ORDER.find((candidate) => candidate === value);
            if (next !== undefined) props.onChange(next);
          }}
        >
          {PIECE_FILE_ORDER.map((value) => (
            <MenuRadioItem key={value} value={value} closeOnClick>
              {labels[value]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** The quiet row above a page: what is saved on the left, what can be done on the right. */
export function StudioBar(props: { readonly status: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-1 px-3 text-xs text-(--studio-muted)">
      <div className="flex min-w-0 flex-1 items-center gap-2 pl-1" role="status">
        {props.status}
      </div>
      {props.children}
    </div>
  );
}

/** A text box as tall as what is written in it. */
export function GrowingTextarea(props: {
  readonly value: string;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  readonly autoFocus?: boolean;
  readonly disabled?: boolean;
  /** Type styles, shared with the hidden copy that sets the height. */
  readonly className?: string;
  readonly onChange: (value: string) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  return (
    <div className="grid min-w-0">
      <div
        aria-hidden
        className={cn(
          "invisible col-start-1 row-start-1 break-words whitespace-pre-wrap",
          props.className,
        )}
      >
        {`${props.value} `}
      </div>
      <textarea
        value={props.value}
        aria-label={props.ariaLabel}
        placeholder={props.placeholder}
        autoFocus={props.autoFocus}
        disabled={props.disabled}
        rows={1}
        className={cn(
          "col-start-1 row-start-1 resize-none overflow-hidden bg-transparent break-words outline-none placeholder:text-(--studio-muted)/70",
          props.className,
        )}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={props.onKeyDown}
      />
    </div>
  );
}
