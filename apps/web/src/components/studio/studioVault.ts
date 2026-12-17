import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  executeAtomQuery,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectEntry } from "@t3tools/contracts";
import { EMPTY_CANVAS, serializeCanvas } from "@t3tools/shared/studio/canvas";
import { splitFrontmatter } from "@t3tools/shared/studio/frontmatter";
import {
  journalDateKeyFromPath,
  mapNameFromPath,
  mapPath,
  newPieceSource,
  pieceFolderPath,
  pieceIndexPath,
  type PieceMeta,
  type PieceStatus,
  readPieceMeta,
  readTalkMode,
  slugifyTitle,
  STUDIO_VAULT_PATHS,
  type TalkModeMeta,
  trashedPiecePath,
  uniqueSlug,
  vaultScaffold,
  writeVaultFolders,
} from "@t3tools/shared/studio/vault";
import type { M } from "gt-react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";

/** A project folder on one environment; the vault is its `content/` directory. */
export interface StudioVaultRef {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export type VaultRead =
  | { readonly _tag: "found"; readonly contents: string }
  | { readonly _tag: "missing" }
  | { readonly _tag: "failed"; readonly result: AtomCommandResult<unknown, unknown> };

export function vaultFailureMessage(
  result: AtomCommandResult<unknown, unknown>,
  m: M,
): string | null {
  return result._tag === "Failure" && !isAtomCommandInterrupted(result)
    ? (thrownErrorMessage(squashAtomCommandFailure(result), m) ?? null)
    : null;
}

export async function readVaultFile(
  vault: StudioVaultRef,
  relativePath: string,
): Promise<VaultRead> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.readFile({
      environmentId: vault.environmentId,
      input: { cwd: vault.cwd, relativePath, allowMissing: true },
    }),
    { refresh: true, reportFailure: false, reportDefect: false },
  );
  if (result._tag !== "Success") return { _tag: "failed", result };
  return result.value.exists === false
    ? { _tag: "missing" }
    : { _tag: "found", contents: result.value.contents };
}

export function writeVaultFile(vault: StudioVaultRef, relativePath: string, contents: string) {
  return runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
    environmentId: vault.environmentId,
    input: { cwd: vault.cwd, relativePath, contents },
  });
}

/** The folder's own entries; a folder that is not there lists as empty. */
export async function listVaultDirectory(
  vault: StudioVaultRef,
  directoryPath: string,
): Promise<ReadonlyArray<ProjectEntry>> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.listEntries({
      environmentId: vault.environmentId,
      input: { cwd: vault.cwd, directoryPath },
    }),
    { refresh: true, reportFailure: false, reportDefect: false },
  );
  if (result._tag !== "Success") return [];
  return result.value.entries.filter(
    (entry) => entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))) === directoryPath,
  );
}

const childDirectories = async (vault: StudioVaultRef, directoryPath: string) =>
  (await listVaultDirectory(vault, directoryPath))
    .filter((entry) => entry.kind === "directory")
    .map((entry) => entry.path);

/** Writes the starter files that are not there yet, and never over one that is. */
export async function initVault(
  vault: StudioVaultRef,
): Promise<AtomCommandResult<unknown, unknown> | null> {
  for (const file of vaultScaffold()) {
    const existing = await readVaultFile(vault, file.path);
    if (existing._tag === "failed") return existing.result;
    if (existing._tag === "found") continue;
    const written = await writeVaultFile(vault, file.path, file.contents);
    if (written._tag !== "Success") return written;
  }
  return null;
}

/** Every journal day that has an entry, newest first. */
export async function listJournalDays(vault: StudioVaultRef): Promise<ReadonlyArray<string>> {
  const years = await childDirectories(vault, STUDIO_VAULT_PATHS.journal);
  const months = (await Promise.all(years.map((year) => childDirectories(vault, year)))).flat();
  const entries = (
    await Promise.all(months.map((month) => listVaultDirectory(vault, month)))
  ).flat();
  return entries
    .flatMap((entry) => (entry.kind === "file" ? (journalDateKeyFromPath(entry.path) ?? []) : []))
    .toSorted((left, right) => right.localeCompare(left));
}

/** Replaces the folders `studio.json` lists and keeps everything else in it. */
export async function saveVaultFolders(
  vault: StudioVaultRef,
  folders: ReadonlyArray<string>,
): Promise<AtomCommandResult<unknown, unknown> | null> {
  const config = await readVaultFile(vault, STUDIO_VAULT_PATHS.config);
  if (config._tag === "failed") return config.result;
  const written = await writeVaultFile(
    vault,
    STUDIO_VAULT_PATHS.config,
    writeVaultFolders(config._tag === "found" ? config.contents : "", folders),
  );
  return written._tag === "Success" ? null : written;
}

export interface VaultPiece {
  readonly slug: string;
  readonly path: string;
  readonly meta: PieceMeta;
}

export async function listPieces(vault: StudioVaultRef): Promise<ReadonlyArray<VaultPiece>> {
  const folders = await childDirectories(vault, STUDIO_VAULT_PATHS.pieces);
  const pieces = await Promise.all(
    folders.map(async (folder): Promise<VaultPiece | null> => {
      const slug = folder.slice(folder.lastIndexOf("/") + 1);
      const path = pieceIndexPath(slug);
      const file = await readVaultFile(vault, path);
      if (file._tag !== "found") return null;
      return { slug, path, meta: readPieceMeta(splitFrontmatter(file.contents).data, slug) };
    }),
  );
  return pieces.filter((piece) => piece !== null);
}

/** The Talk modes in `content/brand/modes`, in file order. */
export async function listTalkModes(vault: StudioVaultRef): Promise<ReadonlyArray<TalkModeMeta>> {
  const entries = await listVaultDirectory(vault, STUDIO_VAULT_PATHS.modes);
  const modes = await Promise.all(
    entries
      .filter((entry) => entry.kind === "file" && entry.path.endsWith(".md"))
      .map(async (entry) => {
        const file = await readVaultFile(vault, entry.path);
        return file._tag === "found" ? readTalkMode(entry.path, file.contents) : null;
      }),
  );
  return modes.filter((mode) => mode !== null);
}

/** The names of the maps in `content/maps`. */
export async function listMaps(vault: StudioVaultRef): Promise<ReadonlyArray<string>> {
  const entries = await listVaultDirectory(vault, STUDIO_VAULT_PATHS.maps);
  return entries
    .flatMap((entry) => (entry.kind === "file" ? (mapNameFromPath(entry.path) ?? []) : []))
    .toSorted((left, right) => left.localeCompare(right));
}

/** Starts an empty map. An empty name becomes the day's. */
export async function createMap(
  vault: StudioVaultRef,
  input: { readonly name: string; readonly dateKey: string },
): Promise<{ readonly name: string } | { readonly failure: AtomCommandResult<unknown, unknown> }> {
  const name = uniqueSlug(
    slugifyTitle(input.name) || `map-${input.dateKey}`,
    new Set(await listMaps(vault)),
  );
  const written = await writeVaultFile(vault, mapPath(name), serializeCanvas(EMPTY_CANVAS));
  return written._tag === "Success" ? { name } : { failure: written };
}

/** Moves a piece's folder, with every form and asset in it, to the vault's trash. */
export async function trashPiece(
  vault: StudioVaultRef,
  slug: string,
): Promise<AtomCommandResult<unknown, unknown> | null> {
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const moved = await runAtomCommand(appAtomRegistry, projectEnvironment.moveEntry, {
    environmentId: vault.environmentId,
    input: {
      cwd: vault.cwd,
      relativePath: pieceFolderPath(slug),
      toRelativePath: trashedPiecePath(slug, stamp),
    },
  });
  return moved._tag === "Success" ? null : moved;
}

export interface CreatePieceInput {
  readonly title: string;
  readonly dateKey: string;
  readonly body?: string;
  readonly status?: PieceStatus;
  readonly sourceJournal?: string;
  readonly folder?: string;
}

export async function createPiece(
  vault: StudioVaultRef,
  input: CreatePieceInput,
): Promise<{ readonly path: string } | { readonly failure: AtomCommandResult<unknown, unknown> }> {
  const folders = await childDirectories(vault, STUDIO_VAULT_PATHS.pieces);
  const taken = new Set(folders.map((folder) => folder.slice(folder.lastIndexOf("/") + 1)));
  const slug = uniqueSlug(slugifyTitle(input.title) || `draft-${input.dateKey}`, taken);
  const path = pieceIndexPath(slug);
  const written = await writeVaultFile(
    vault,
    path,
    newPieceSource({
      slug,
      title: input.title,
      dateKey: input.dateKey,
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.status === undefined ? {} : { status: input.status }),
      ...(input.sourceJournal === undefined ? {} : { sourceJournal: input.sourceJournal }),
      ...(input.folder === undefined ? {} : { folder: input.folder }),
    }),
  );
  return written._tag === "Success" ? { path } : { failure: written };
}
