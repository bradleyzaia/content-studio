import {
  readVaultFolders,
  STUDIO_VAULT_PATHS,
  type TalkModeMeta,
} from "@t3tools/shared/studio/vault";
import { useSyncExternalStore } from "react";

import {
  listJournalDays,
  listMaps,
  listPieces,
  listTalkModes,
  readVaultFile,
  type StudioVaultRef,
  type VaultPiece,
} from "./studioVault";

export interface StudioVaultIndexState {
  /** `missing`: the project has no vault yet. `unavailable`: its files could not be read. */
  readonly status: "loading" | "missing" | "unavailable" | "ready";
  /** Newest first. */
  readonly pieces: ReadonlyArray<VaultPiece>;
  /** The folders drafts are filed in, in the writer's order. */
  readonly folders: ReadonlyArray<string>;
  /** Day keys that have an entry, newest first. */
  readonly journalDays: ReadonlyArray<string>;
  readonly talkModes: ReadonlyArray<TalkModeMeta>;
  /** Map names, in alphabetical order. */
  readonly maps: ReadonlyArray<string>;
}

const EMPTY = { pieces: [], folders: [], journalDays: [], talkModes: [], maps: [] } as const;
const LOADING: StudioVaultIndexState = { status: "loading", ...EMPTY };

/** A piece's id starts with the day it was made, so ids order pieces by age. */
const byNewest = (left: VaultPiece, right: VaultPiece) =>
  (right.meta.id ?? "").localeCompare(left.meta.id ?? "") || left.slug.localeCompare(right.slug);

/**
 * What a vault holds, read from its files. Agents and Git change those files too, so the list is
 * read again whenever the window regains focus.
 */
class StudioVaultIndex {
  private state = LOADING;
  private readonly listeners = new Set<() => void>();
  private generation = 0;

  constructor(private readonly vault: StudioVaultRef) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      window.addEventListener("focus", this.refresh);
      void this.refresh();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) window.removeEventListener("focus", this.refresh);
    };
  };

  getState = () => this.state;

  refresh = async (): Promise<void> => {
    const generation = ++this.generation;
    const config = await readVaultFile(this.vault, STUDIO_VAULT_PATHS.config);
    if (generation !== this.generation) return;
    if (config._tag !== "found") {
      this.set({
        status: config._tag === "missing" ? "missing" : "unavailable",
        ...EMPTY,
      });
      return;
    }
    const [pieces, journalDays, talkModes, maps] = await Promise.all([
      listPieces(this.vault),
      listJournalDays(this.vault),
      listTalkModes(this.vault),
      listMaps(this.vault),
    ]);
    if (generation !== this.generation) return;
    this.set({
      status: "ready",
      pieces: pieces.toSorted(byNewest),
      folders: readVaultFolders(config.contents),
      journalDays,
      talkModes,
      maps,
    });
  };

  private set(next: StudioVaultIndexState): void {
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}

const indexes = new Map<string, StudioVaultIndex>();

function vaultIndex(vault: StudioVaultRef): StudioVaultIndex {
  const key = JSON.stringify([vault.environmentId, vault.cwd]);
  let index = indexes.get(key);
  if (!index) {
    index = new StudioVaultIndex(vault);
    indexes.set(key, index);
  }
  return index;
}

export function refreshStudioVaultIndex(vault: StudioVaultRef): Promise<void> {
  return vaultIndex(vault).refresh();
}

const NO_VAULT_STATE: StudioVaultIndexState = { status: "missing", ...EMPTY };
const NO_VAULT = { subscribe: () => () => {}, getState: () => NO_VAULT_STATE };

/** `null` reads nothing, for a caller that only sometimes needs the vault. */
export function useStudioVaultIndex(vault: StudioVaultRef | null): StudioVaultIndexState {
  const index = vault === null ? NO_VAULT : vaultIndex(vault);
  return useSyncExternalStore(index.subscribe, index.getState);
}
