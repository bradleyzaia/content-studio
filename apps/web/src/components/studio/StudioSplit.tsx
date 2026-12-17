import { ChevronLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

import { Button } from "../ui/button";

/**
 * A list beside the page. A narrow window shows one of the two at a time: the page, with a way
 * back to the list above it, or the list alone.
 */
export function StudioSplit(props: {
  readonly rail: ReactNode;
  readonly railLabel: string;
  readonly browseLabel: ReactNode;
  readonly browsing: boolean;
  readonly onBrowse: () => void;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <nav
        aria-label={props.railLabel}
        className={cn(
          "min-h-0 shrink-0 flex-col overflow-y-auto overscroll-contain border-r bg-background md:flex md:w-64",
          props.browsing ? "flex w-full" : "hidden",
        )}
      >
        {props.rail}
      </nav>
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col md:flex",
          props.browsing ? "hidden" : "flex",
        )}
      >
        <div className="flex h-9 shrink-0 items-center border-b px-2 md:hidden">
          <Button size="compact" variant="ghost" onClick={props.onBrowse}>
            <ChevronLeftIcon />
            {props.browseLabel}
          </Button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

export function StudioRailHeading(props: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between gap-2 pr-2 pl-4">
      <h2 className="truncate text-xs font-medium text-muted-foreground">{props.children}</h2>
      {props.action}
    </div>
  );
}

export function StudioRailRow(props: {
  readonly current: boolean;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={props.current ? "page" : undefined}
      onClick={props.onClick}
      className="flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=page]:bg-accent"
    >
      <span className="truncate font-medium">{props.title}</span>
      {props.detail ? (
        <span className="truncate text-xs text-muted-foreground">{props.detail}</span>
      ) : null}
    </button>
  );
}
