// oxlint-disable effecttsgo/global-date -- Journal days are calendar days in the writer's own zone.
import { joinFrontmatter, patchFrontmatter, type FrontmatterData } from "./frontmatter.ts";

/** Everything Studio owns lives under this folder of a project, as plain files in its Git repo. */
const STUDIO_VAULT_ROOT = "content";

export const STUDIO_VAULT_PATHS = {
  config: `${STUDIO_VAULT_ROOT}/studio.json`,
  brand: `${STUDIO_VAULT_ROOT}/brand`,
  voice: `${STUDIO_VAULT_ROOT}/brand/voice.md`,
  pillars: `${STUDIO_VAULT_ROOT}/brand/pillars.md`,
  modes: `${STUDIO_VAULT_ROOT}/brand/modes`,
  journal: `${STUDIO_VAULT_ROOT}/journal`,
  maps: `${STUDIO_VAULT_ROOT}/maps`,
  pieces: `${STUDIO_VAULT_ROOT}/pieces`,
  /** Deleted pieces, kept so a delete can be taken back by hand. */
  trash: `${STUDIO_VAULT_ROOT}/.trash`,
} as const;

export const PIECE_STATUSES = [
  "idea",
  "extracting",
  "drafting",
  "review",
  "scheduled",
  "published",
] as const;
export type PieceStatus = (typeof PIECE_STATUSES)[number];

const PIECE_FORMATS = ["essay", "post", "thread", "short-video", "long-video"] as const;
export type PieceFormat = (typeof PIECE_FORMATS)[number];

export const JOURNAL_MOODS = ["energized", "focused", "calm", "restless", "drained"] as const;
export type JournalMood = (typeof JOURNAL_MOODS)[number];

export const JOURNAL_ENERGY_LEVELS = [1, 2, 3, 4, 5] as const;
export type JournalEnergy = (typeof JOURNAL_ENERGY_LEVELS)[number];

export interface PieceMeta {
  readonly id: string | null;
  readonly title: string;
  readonly status: PieceStatus;
  readonly primaryFormat: PieceFormat;
  readonly channels: ReadonlyArray<string>;
  readonly pillar: string | null;
  readonly scheduledAt: string | null;
  readonly sourceJournal: string | null;
  readonly sourceMap: string | null;
  readonly threadId: string | null;
  /** Where the piece is filed in the list of drafts; null at the top. */
  readonly folder: string | null;
}

export interface JournalMeta {
  readonly mood: JournalMood | null;
  readonly energy: JournalEnergy | null;
  readonly tags: ReadonlyArray<string>;
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

const textList = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.flatMap((entry) => text(entry) ?? []) : [];

const oneOf = <T extends string | number>(options: ReadonlyArray<T>, value: unknown): T | null =>
  options.find((option) => option === value) ?? null;

/** A date a YAML parser turned into a `Date` still reads as its ISO text. */
const timestamp = (value: unknown): string | null =>
  value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : text(value);

export function readPieceMeta(data: FrontmatterData, fallbackTitle: string): PieceMeta {
  return {
    id: text(data.id),
    title: text(data.title) ?? fallbackTitle,
    status: oneOf(PIECE_STATUSES, data.status) ?? "idea",
    primaryFormat: oneOf(PIECE_FORMATS, data.primaryFormat) ?? "essay",
    channels: textList(data.channels),
    pillar: text(data.pillar),
    scheduledAt: timestamp(data.scheduledAt),
    sourceJournal: text(data.sourceJournal),
    sourceMap: text(data.sourceMap),
    threadId: text(data.threadId),
    folder: folderPath(data.folder),
  };
}

/**
 * A place in the list of drafts: folder names joined by `/`, outermost first. Folders group
 * pieces in the list only, so filing a piece never moves its files.
 */
export function folderPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const names = value
    .split("/")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  return names.length === 0 ? null : names.join("/");
}

export function folderParent(path: string): string | null {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? null : path.slice(0, cut);
}

export function folderName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Where `path` ends up once the folder `from` is `to`; a null `to` lifts its contents to the top. */
export function movedFolderPath(
  path: string | null,
  from: string,
  to: string | null,
): string | null {
  if (path === null) return null;
  if (path === from) return to;
  if (!path.startsWith(`${from}/`)) return path;
  const rest = path.slice(from.length + 1);
  return to === null ? rest : `${to}/${rest}`;
}

const folderDepth = (path: string | null) => (path === null ? 0 : path.split("/").length);

/**
 * The folders `from` can be moved into, with null for the top of the list: never itself, a folder
 * it holds or the one it is already in, nowhere that would nest it deeper than `maxDepth`, and
 * nowhere that has a folder of its name already, which the move would silently merge it into.
 */
export function folderDestinations(
  folders: ReadonlyArray<string>,
  from: string,
  maxDepth: number,
): ReadonlyArray<string | null> {
  const height = Math.max(
    1,
    ...folders
      .filter((path) => path.startsWith(`${from}/`))
      .map((path) => folderDepth(path) - folderDepth(from) + 1),
  );
  const name = folderName(from);
  return [null, ...folders].filter(
    (parent) =>
      parent !== from &&
      parent !== folderParent(from) &&
      !(parent ?? "").startsWith(`${from}/`) &&
      !folders.includes(parent === null ? name : `${parent}/${name}`) &&
      folderDepth(parent) + height <= maxDepth,
  );
}

const configObject = (config: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(config);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

/** The folders `studio.json` lists, in the writer's order. A folder with no pieces lives only here. */
export function readVaultFolders(config: string): ReadonlyArray<string> {
  const { folders } = configObject(config);
  return Array.isArray(folders)
    ? [...new Set(folders.flatMap((entry) => folderPath(entry) ?? []))]
    : [];
}

export function writeVaultFolders(config: string, folders: ReadonlyArray<string>): string {
  return `${JSON.stringify({ ...configObject(config), folders: [...new Set(folders)] }, null, 2)}\n`;
}

export interface FolderNode<Piece> {
  /** Empty for the top of the list. */
  readonly path: string;
  readonly folders: ReadonlyArray<FolderNode<Piece>>;
  readonly pieces: ReadonlyArray<Piece>;
}

/**
 * The list of drafts as a tree. A folder a piece names is part of it even when `studio.json` does
 * not list it, as when an agent or a hand edit filed the piece.
 */
export function folderTree<Piece>(
  folders: ReadonlyArray<string>,
  pieces: ReadonlyArray<Piece>,
  folderOf: (piece: Piece) => string | null,
): FolderNode<Piece> {
  const paths = new Set<string>();
  for (const path of [...folders, ...pieces.flatMap((piece) => folderOf(piece) ?? [])]) {
    const names = path.split("/");
    names.forEach((_, index) => paths.add(names.slice(0, index + 1).join("/")));
  }
  const node = (path: string | null): FolderNode<Piece> => ({
    path: path ?? "",
    folders: [...paths].filter((candidate) => folderParent(candidate) === path).map(node),
    pieces: pieces.filter((piece) => folderOf(piece) === path),
  });
  return node(null);
}

export function readJournalMeta(data: FrontmatterData): JournalMeta {
  return {
    mood: oneOf(JOURNAL_MOODS, data.mood),
    energy: oneOf(JOURNAL_ENERGY_LEVELS, data.energy),
    tags: textList(data.tags),
  };
}

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar day in the writer's own time zone, as `YYYY-MM-DD`. */
export function localDateKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayKey(): string {
  return localDateKey(new Date());
}

/** Local noon, so the day never shifts when the date is formatted in the same time zone. */
export function dateFromKey(dateKey: string): Date | null {
  const match = DATE_KEY.exec(dateKey);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return localDateKey(date) === dateKey ? date : null;
}

/** The six weeks a month's calendar page shows, as day keys, from the Sunday on or before the 1st. */
export function monthGrid(monthKey: string): ReadonlyArray<string> {
  const first = dateFromKey(`${monthKey}-01`);
  if (first === null) return [];
  return Array.from({ length: 42 }, (_, index) =>
    localDateKey(new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay() + index)),
  );
}

/** The month `by` months away, as `YYYY-MM`. */
export function shiftMonth(monthKey: string, by: number): string {
  const first = dateFromKey(`${monthKey}-01`);
  if (first === null) return monthKey;
  return localDateKey(new Date(first.getFullYear(), first.getMonth() + by, 1)).slice(0, 7);
}

export function journalEntryPath(dateKey: string): string | null {
  const match = DATE_KEY.exec(dateKey);
  if (!match || dateFromKey(dateKey) === null) return null;
  return `${STUDIO_VAULT_PATHS.journal}/${match[1]}/${match[2]}/${dateKey}.md`;
}

export function journalDateKeyFromPath(path: string): string | null {
  const match = /^content\/journal\/(\d{4})\/(\d{2})\/(\d{4}-\d{2}-\d{2})\.md$/.exec(path);
  if (!match) return null;
  const dateKey = match[3]!;
  return dateKey.startsWith(`${match[1]}-${match[2]}-`) && dateFromKey(dateKey) ? dateKey : null;
}

export function pieceIndexPath(slug: string): string {
  return `${STUDIO_VAULT_PATHS.pieces}/${slug}/index.md`;
}

export function pieceFolderPath(slug: string): string {
  return `${STUDIO_VAULT_PATHS.pieces}/${slug}`;
}

/** Where a deleted piece's folder goes. `stamp` keeps two deletes of one slug apart. */
export function trashedPiecePath(slug: string, stamp: string): string {
  return `${STUDIO_VAULT_PATHS.trash}/${slug}-${stamp}`;
}

export function pieceSlugFromPath(path: string): string | null {
  return /^content\/pieces\/([^/]+)\/index\.md$/.exec(path)?.[1] ?? null;
}

/** A piece's folder name: one path segment that stays inside `content/pieces`. */
export function isPieceSlug(value: string): boolean {
  return value.length > 0 && value.length <= 128 && !/[/\\]/.test(value) && !/^\.+$/.test(value);
}

/** A short name for a vault file where its title is not loaded: the day, the piece's slug, or the file name. */
export function vaultFileLabel(path: string): string {
  return (
    journalDateKeyFromPath(path) ??
    pieceSlugFromPath(path) ??
    mapNameFromPath(path) ??
    path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "")
  );
}

export interface TalkModeMeta {
  readonly path: string;
  readonly title: string;
  /** The opening lines of the mode's instructions, as a one-line description. */
  readonly summary: string;
}

const MODE_SUMMARY_MAX_LENGTH = 140;

/** A Talk mode is a Markdown file in `content/brand/modes`: a heading, then how the agent should act. */
export function readTalkMode(path: string, markdown: string): TalkModeMeta {
  const lines = markdown.split("\n").map((line) => line.trim());
  const heading = lines.find((line) => /^#{1,6}\s+\S/.test(line));
  const body = lines.find((line) => line.length > 0 && !line.startsWith("#")) ?? "";
  const firstSentence = /^.*?[.!?](?=\s|$)/.exec(body)?.[0] ?? body;
  return {
    path,
    title: heading?.replace(/^#{1,6}\s+/, "") ?? vaultFileLabel(path),
    summary:
      firstSentence.length <= MODE_SUMMARY_MAX_LENGTH
        ? firstSentence
        : `${firstSentence.slice(0, MODE_SUMMARY_MAX_LENGTH).trimEnd()}…`,
  };
}

/** `content/maps/<name>.canvas.json` */
export function mapPath(name: string): string {
  return `${STUDIO_VAULT_PATHS.maps}/${name}.canvas.json`;
}

export function mapNameFromPath(path: string): string | null {
  return /^content\/maps\/([^/]+)\.canvas\.json$/.exec(path)?.[1] ?? null;
}

const TITLE_MAX_LENGTH = 72;

/** A working title from the first line of some writing, cut at a word. Empty when there is none. */
export function titleFromMarkdown(markdown: string): string {
  const line =
    markdown
      .split("\n")
      .map((candidate) =>
        candidate
          .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, "")
          .replace(/[*_`~[\]]/g, "")
          .trim(),
      )
      .find((candidate) => candidate.length > 0) ?? "";
  if (line.length <= TITLE_MAX_LENGTH) return line;
  const cut = line.slice(0, TITLE_MAX_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 24 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.!?-]+$/, "")}…`;
}

const SLUG_MAX_LENGTH = 64;

/** Lowercase words joined by dashes; marks are folded and anything else that is not a letter or digit separates. */
export function slugifyTitle(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, SLUG_MAX_LENGTH).replace(/-+$/, "");
}

/** `slug`, or the first `slug-2`, `slug-3`… that is free. */
export function uniqueSlug(slug: string, taken: ReadonlySet<string>): string {
  if (!taken.has(slug)) return slug;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${slug}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export interface NewPieceInput {
  readonly slug: string;
  readonly title: string;
  readonly dateKey: string;
  readonly body?: string;
  readonly status?: PieceStatus;
  readonly primaryFormat?: PieceFormat;
  readonly sourceJournal?: string;
  readonly sourceMap?: string;
  readonly folder?: string;
}

export function newPieceSource(input: NewPieceInput): string {
  const frontmatter = patchFrontmatter(null, {
    id: `piece_${input.dateKey.replaceAll("-", "")}_${input.slug}`,
    title: input.title,
    status: input.status ?? "drafting",
    primaryFormat: input.primaryFormat ?? "essay",
    channels: [],
    sourceJournal: input.sourceJournal,
    sourceMap: input.sourceMap,
    folder: input.folder,
  });
  return joinFrontmatter(frontmatter, input.body ?? "");
}

export interface VaultScaffoldFile {
  readonly path: string;
  readonly contents: string;
}

const VOICE_TEMPLATE = `# Voice

How I sound when I write. Agents read this before drafting or editing anything in this vault.

## Cadence

- Short sentences. One idea each.
- Concrete before abstract: the story first, the lesson after.

## Always

- Specific numbers, names and moments over general claims.
- Say what I got wrong.

## Never

- Hype words, hollow openers, or advice I have not lived.
`;

const PILLARS_TEMPLATE = `# Pillars

What I write about, who it is for, and why they should listen.

## Audience

Who reads this, and what they are trying to do.

## Pillars

1. **Building in public**: what shipped, what broke, what it taught me.
2. **Craft**: how the work actually gets done.
3. **Conviction**: the bets I am making and why.
`;

const MODE_TEMPLATES: ReadonlyArray<VaultScaffoldFile> = [
  {
    path: `${STUDIO_VAULT_PATHS.modes}/grill.md`,
    contents: `# Grill Me

Be a sharp, skeptical editor. Steelman the strongest counterargument to what I say. Call out vague claims and founder clichés by quoting them back to me. Ask for the concrete proof: the number, the moment, the name. One challenge at a time.
`,
  },
  {
    path: `${STUDIO_VAULT_PATHS.modes}/excavate.md`,
    contents: `# Excavate

Be a warm, curious interviewer. Ask one sharp question at a time to pull out the story behind what I just said: what happened, what it felt like, what I learned. Follow the most specific thread. Never summarize until I ask.
`,
  },
  {
    path: `${STUDIO_VAULT_PATHS.modes}/expand.md`,
    contents: `# Expand & Structure

Take my messy brain-dump and shape it. Offer three distinct angles it could become, each with a one-line hook, then an outline for the strongest one. Keep my words where they are good.
`,
  },
  {
    path: `${STUDIO_VAULT_PATHS.modes}/debrief.md`,
    contents: `# Daily Debrief

Run a five-minute end-of-day debrief, one question at a time: What shipped? What broke? What surprised you? What would you tell a founder one year behind you? Then name the one idea worth turning into content.
`,
  },
];

/** The files a new vault starts with. Existing files are never part of an init write. */
export function vaultScaffold(): ReadonlyArray<VaultScaffoldFile> {
  return [
    {
      path: STUDIO_VAULT_PATHS.config,
      contents: `${JSON.stringify({ version: 1, wordsPerMinute: 150, channels: ["x", "linkedin", "blog"] }, null, 2)}\n`,
    },
    { path: STUDIO_VAULT_PATHS.voice, contents: VOICE_TEMPLATE },
    { path: STUDIO_VAULT_PATHS.pillars, contents: PILLARS_TEMPLATE },
    ...MODE_TEMPLATES,
  ];
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

export function countWords(text: string): number {
  return text.match(WORD)?.length ?? 0;
}

/** Words a reader reads: fenced code, link targets and HTML tags are left out. */
export function countMarkdownWords(markdown: string): number {
  return countWords(
    markdown
      .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, " ")
      .replace(/\]\([^)\n]*\)/g, "]")
      .replace(/<[^>\n]+>/g, " "),
  );
}

/** Whole minutes at a silent-reading pace, and at least one for any text. */
export function readingMinutes(words: number, wordsPerMinute = 230): number {
  return words === 0 ? 0 : Math.max(1, Math.round(words / wordsPerMinute));
}
