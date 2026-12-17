import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import { pieceFileFromPath } from "@t3tools/shared/studio/formats";
import {
  journalDateKeyFromPath,
  journalEntryPath,
  mapNameFromPath,
  mapPath,
} from "@t3tools/shared/studio/vault";

import type { StudioVaultIndexState } from "./studioVaultIndex";

export interface StudioDocumentMatch {
  readonly path: string;
  readonly label: string;
  readonly kind: "draft" | "map" | "journal";
}

const RESULT_LIMIT = 6;

/**
 * The vault documents a mention can name: drafts by title, maps by name and journal entries by
 * day. Before anything is typed it offers the newest drafts.
 */
export function matchStudioDocuments(
  index: Pick<StudioVaultIndexState, "pieces" | "maps" | "journalDays">,
  rawQuery: string,
): ReadonlyArray<StudioDocumentMatch> {
  const query = foldSearchQuery(rawQuery);
  const named = (name: string) => foldSearchQuery(name).includes(query);
  const drafts = index.pieces
    .filter((piece) => query.length === 0 || named(piece.meta.title) || named(piece.slug))
    .map((piece) => ({ path: piece.path, label: piece.meta.title, kind: "draft" as const }));
  if (query.length === 0) return drafts.slice(0, RESULT_LIMIT);
  const maps = index.maps
    .filter(named)
    .map((name) => ({ path: mapPath(name), label: name, kind: "map" as const }));
  const days = index.journalDays.flatMap((day) => {
    const path = day.includes(query) ? journalEntryPath(day) : null;
    return path === null ? [] : [{ path, label: day, kind: "journal" as const }];
  });
  return [...drafts, ...maps, ...days].slice(0, RESULT_LIMIT);
}

/** Whether a path is a document Studio's editor opens: a piece's file, a journal entry or a map. */
export function isStudioDocumentPath(path: string): boolean {
  return (
    pieceFileFromPath(path) !== null ||
    journalDateKeyFromPath(path) !== null ||
    mapNameFromPath(path) !== null
  );
}
