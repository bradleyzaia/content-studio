import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import {
  joinFrontmatter,
  patchFrontmatter,
  splitFrontmatter,
} from "@t3tools/shared/studio/frontmatter";
import { pieceSlugFromPath } from "@t3tools/shared/studio/vault";
import { getMessages, msg } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { FileSaveCoordinator } from "../files/fileSaveCoordinator";
import { toastManager } from "../ui/toast";
import { refreshStudioVaultIndex } from "./studioVaultIndex";
import {
  readVaultFile,
  type StudioVaultRef,
  vaultFailureMessage,
  writeVaultFile,
} from "./studioVault";

export interface StudioDocumentState {
  readonly status: "loading" | "ready" | "failed";
  /** The whole file as the writer last left it; empty for a file that is not on disk yet. */
  readonly contents: string;
  /** False until the file has been written or found on disk. */
  readonly exists: boolean;
  /** Counts replacements an editor did not make itself: a load, an outside edit, another view. */
  readonly revision: number;
  /** The view whose edit produced `contents`, or null when it came from disk. */
  readonly origin: string | null;
  readonly pending: boolean;
  readonly error: string | null;
}

const SAVE_DEBOUNCE_MS = 600;

const INITIAL_STATE: StudioDocumentState = {
  status: "loading",
  contents: "",
  exists: false,
  revision: 0,
  origin: null,
  pending: false,
  error: null,
};

/**
 * One vault file, shared by every view that shows it: one ordered write queue, and an edit in
 * one view reaches the others. Agents write the same files, so the disk copy is read again when
 * the window regains focus or a caller asks, but never over a draft that is not saved yet.
 */
class StudioDocumentSession {
  state = INITIAL_STATE;
  leases = 0;
  private readonly listeners = new Set<() => void>();
  private readonly coordinator: FileSaveCoordinator;
  private disk: string | null = null;
  private reading = false;
  private rereadAfter = false;
  private closed = false;
  private dismissFailure: (() => void) | null = null;

  constructor(
    private readonly vault: StudioVaultRef,
    private readonly relativePath: string,
    private readonly onClosed: () => void,
  ) {
    this.coordinator = new FileSaveCoordinator({
      debounceMs: SAVE_DEBOUNCE_MS,
      persist: (contents): Promise<AtomCommandResult<unknown, unknown>> =>
        writeVaultFile(vault, relativePath, contents),
      onPendingChange: (pending) => this.update({ pending }),
      onConfirmed: (contents) => {
        // The lists of pieces are read from frontmatter, so a change to it is a change to them.
        if (
          pieceSlugFromPath(relativePath) !== null &&
          splitFrontmatter(contents).frontmatter !== splitFrontmatter(this.disk ?? "").frontmatter
        ) {
          void refreshStudioVaultIndex(vault);
        }
        this.disk = contents;
        this.dismissFailure?.();
        this.dismissFailure = null;
        this.update({ exists: true });
      },
      onFailed: (result) => this.reportFailure(result),
      onSettled: () => {
        if (this.leases === 0) this.close();
      },
    });
    window.addEventListener("focus", this.onFocus);
    window.addEventListener("pagehide", this.onHide);
    void this.refresh();
  }

  private readonly onFocus = () => void this.refresh();
  // A closing tab drops the debounce timer, so the draft is written while the page still can.
  private readonly onHide = () => this.coordinator.flush();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = () => this.state;

  change(contents: string, origin: string): void {
    if (contents === this.state.contents) return;
    this.update({ contents, origin, revision: this.state.revision + 1 });
    this.coordinator.change(contents);
  }

  flush(): void {
    this.coordinator.flush();
  }

  /** Reads the disk copy and shows it unless a draft is still waiting to be written. */
  async refresh(): Promise<void> {
    if (this.reading) {
      this.rereadAfter = true;
      return;
    }
    this.reading = true;
    const read = await readVaultFile(this.vault, this.relativePath);
    this.reading = false;
    // An edit that landed during the read may not be in it, and nothing else would ask again.
    if (this.rereadAfter) {
      this.rereadAfter = false;
      void this.refresh();
    }
    if (read._tag === "failed") {
      if (this.state.status !== "loading") return;
      const m = await getMessages();
      this.update({
        status: "failed",
        error: vaultFailureMessage(read.result, m) ?? m(msg("This file could not be read.")),
      });
      return;
    }
    const contents = read._tag === "found" ? read.contents : "";
    const exists = read._tag === "found";
    if (this.coordinator.unconfirmedContents !== null) {
      this.update({ status: "ready", exists: this.state.exists || exists, error: null });
      return;
    }
    const changed = this.disk !== contents && this.state.contents !== contents;
    this.disk = contents;
    this.update({
      status: "ready",
      exists,
      error: null,
      ...(changed ? { contents, origin: null, revision: this.state.revision + 1 } : {}),
    });
  }

  /**
   * The last view to leave writes the draft, and the session stays until that write settles, so
   * a view opening the file meanwhile joins it instead of reading the older disk copy.
   */
  release(): void {
    this.leases -= 1;
    if (this.leases === 0) this.coordinator.flush();
  }

  private close(): void {
    // Disposing the coordinator settles it once more.
    if (this.closed) return;
    this.closed = true;
    window.removeEventListener("focus", this.onFocus);
    window.removeEventListener("pagehide", this.onHide);
    this.coordinator.dispose();
    this.onClosed();
  }

  private update(patch: Partial<StudioDocumentState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  // One visible error per file: a draft that keeps failing while the writer types does not stack them.
  private reportFailure(result: AtomCommandResult<unknown, unknown>): void {
    if (this.dismissFailure) return;
    let closed = false;
    let close: (() => void) | undefined;
    this.dismissFailure = () => {
      closed = true;
      close?.();
    };
    void getMessages().then((m) => {
      if (closed) return;
      const id = toastManager.add({
        type: "error",
        title: m(msg("Could not save your writing")),
        description:
          vaultFailureMessage(result, m) ?? m(msg("It is kept here and saved again as you type.")),
        onRemove: () => {
          this.dismissFailure = null;
        },
      });
      close = () => toastManager.close(id);
    });
  }
}

const sessions = new Map<string, StudioDocumentSession>();

const sessionKey = (vault: StudioVaultRef, relativePath: string) =>
  JSON.stringify([vault.environmentId, vault.cwd, relativePath]);

const closeWaiters = new Set<() => void>();

/**
 * Settles once no view and no unsaved draft holds a file in `directory`. A folder moved before
 * then would be written back into by the save that was still on its way.
 */
export function studioDocumentsClosed(vault: StudioVaultRef, directory: string): Promise<void> {
  const held = () =>
    [...sessions.keys()].some((key) => {
      const [environmentId, cwd, relativePath] = JSON.parse(key) as [string, string, string];
      return (
        environmentId === vault.environmentId &&
        cwd === vault.cwd &&
        relativePath.startsWith(`${directory}/`)
      );
    });
  return new Promise((resolve) => {
    const check = () => {
      if (held()) return;
      closeWaiters.delete(check);
      resolve();
    };
    closeWaiters.add(check);
    check();
  });
}

interface SessionStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getState: () => StudioDocumentState;
}

// One store per file, so `useSyncExternalStore` sees a stable `subscribe` and holds one lease per view.
const stores = new Map<string, SessionStore>();

function sessionStore(vault: StudioVaultRef, relativePath: string): SessionStore {
  const key = sessionKey(vault, relativePath);
  const existing = stores.get(key);
  if (existing) return existing;
  const store: SessionStore = {
    subscribe: (listener) => {
      const session =
        sessions.get(key) ??
        new StudioDocumentSession(vault, relativePath, () => {
          if (sessions.get(key) === session) sessions.delete(key);
          for (const waiter of closeWaiters) waiter();
        });
      sessions.set(key, session);
      session.leases += 1;
      const unsubscribe = session.subscribe(listener);
      return () => {
        unsubscribe();
        session.release();
      };
    },
    getState: () => sessions.get(key)?.state ?? INITIAL_STATE,
  };
  stores.set(key, store);
  return store;
}

/**
 * Sets frontmatter keys on a file whether or not a view has it open, through the same write
 * queue a view uses. A file that does not exist yet is left alone.
 */
export function patchStudioFrontmatter(
  vault: StudioVaultRef,
  relativePath: string,
  patch: Readonly<Record<string, unknown>>,
): void {
  const key = sessionKey(vault, relativePath);
  let done = false;
  const apply = () => {
    const session = sessions.get(key);
    if (done || !session || session.state.status === "loading") return;
    done = true;
    if (session.state.status === "ready" && session.state.exists) {
      const parts = splitFrontmatter(session.state.contents);
      session.change(
        joinFrontmatter(patchFrontmatter(parts.frontmatter, patch), parts.body),
        "frontmatter",
      );
    }
    queueMicrotask(() => release());
  };
  const release = sessionStore(vault, relativePath).subscribe(apply);
  apply();
}

export interface StudioDocumentHandle {
  readonly state: StudioDocumentState;
  readonly change: (contents: string, origin: string) => void;
  readonly flush: () => void;
  readonly refresh: () => void;
}

/**
 * `refreshKey` is anything that changes when the file may have changed outside this client, such
 * as a thread's workspace revision.
 */
export function useStudioDocument(
  vault: StudioVaultRef,
  relativePath: string,
  refreshKey?: string | null,
): StudioDocumentHandle {
  const key = sessionKey(vault, relativePath);
  const store = sessionStore(vault, relativePath);
  const state = useSyncExternalStore(store.subscribe, store.getState);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an outside change to the workspace is the cue to read the file from disk again
  useEffect(() => {
    if (refreshKey != null) void sessions.get(key)?.refresh();
  }, [refreshKey, key]);

  return {
    state,
    change: (contents, origin) => sessions.get(key)?.change(contents, origin),
    flush: () => sessions.get(key)?.flush(),
    refresh: () => void sessions.get(key)?.refresh(),
  };
}

/**
 * A file edited as a structure instead of as text. What is being typed is kept as typed, since
 * the file holds a tidied copy: a space at the end of a line would not survive the trip through it.
 * A change from outside this view replaces it.
 */
export function useStudioModel<Model>(
  document: StudioDocumentHandle,
  origin: string,
  parse: (source: string) => Model,
  write: (source: string, model: Model) => string,
): readonly [Model, (next: Model) => void] {
  const [local, setLocal] = useState<{ readonly model: Model; readonly source: string } | null>(
    null,
  );
  const { contents } = document.state;
  const model = local !== null && local.source === contents ? local.model : parse(contents);
  const commit = (next: Model) => {
    const source = write(contents, next);
    setLocal({ model: next, source });
    document.change(source, origin);
  };
  return [model, commit];
}
