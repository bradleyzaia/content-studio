import { isPieceSlug, journalEntryPath } from "@t3tools/shared/studio/vault";
import { createFileRoute } from "@tanstack/react-router";

import { STUDIO_MODES, StudioPage, type StudioSearch } from "../components/studio/StudioPage";

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

export const Route = createFileRoute("/_chat/studio")({
  // Every key is always set, so a number or blank in the URL cannot fall through unvalidated.
  validateSearch: (raw: Record<string, unknown>): StudioSearch => ({
    env: text(raw.env),
    project: text(raw.project),
    mode: STUDIO_MODES.find(
      (mode) => mode !== "write" && mode === raw.mode,
    ) as StudioSearch["mode"],
    piece: typeof raw.piece === "string" && isPieceSlug(raw.piece) ? raw.piece : undefined,
    map: typeof raw.map === "string" && isPieceSlug(raw.map) ? raw.map : undefined,
    format: raw.format === "thread" || raw.format === "script" ? raw.format : undefined,
    day: typeof raw.day === "string" && journalEntryPath(raw.day) !== null ? raw.day : undefined,
  }),
  component: StudioPage,
});
