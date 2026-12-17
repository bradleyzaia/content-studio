import { toHtml } from "hast-util-to-html";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

import { joinFrontmatter, patchFrontmatter, splitFrontmatter } from "./frontmatter.ts";
import { countMarkdownWords, STUDIO_VAULT_PATHS } from "./vault.ts";

export const PIECE_FILES = { essay: "index.md", thread: "thread.md", script: "script.md" } as const;
export type PieceFile = keyof typeof PIECE_FILES;

export function pieceFilePath(slug: string, file: PieceFile): string {
  return `${STUDIO_VAULT_PATHS.pieces}/${slug}/${PIECE_FILES[file]}`;
}

/** Which piece and which of its forms a vault path is, if it is one. */
export function pieceFileFromPath(
  path: string,
): { readonly slug: string; readonly file: PieceFile } | null {
  const match = /^content\/pieces\/([^/]+)\/([^/]+)$/.exec(path);
  const file = match
    ? (Object.keys(PIECE_FILES) as Array<PieceFile>).find((key) => PIECE_FILES[key] === match[2])
    : undefined;
  return match && file !== undefined ? { slug: match[1]!, file } : null;
}

export function pieceAssetsPath(slug: string): string {
  return `${STUDIO_VAULT_PATHS.pieces}/${slug}/assets`;
}

/** Posts and scenes are parted by a rule on a line of its own. */
const RULE = /^[ \t]*-{3,}[ \t]*$/m;

const parts = (body: string): ReadonlyArray<string> => {
  const chunks = body
    .split(RULE)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0);
  return chunks.length > 0 ? chunks : [""];
};

const writeBody = (source: string, patch: Readonly<Record<string, unknown>>, body: string) =>
  joinFrontmatter(patchFrontmatter(splitFrontmatter(source).frontmatter, patch), `${body}\n`);

export const THREAD_PLATFORMS = ["x", "x-long", "linkedin"] as const;
export type ThreadPlatform = (typeof THREAD_PLATFORMS)[number];

/** The most one post may hold, in the platform's own count. */
export const THREAD_POST_LIMITS: Record<ThreadPlatform, number> = {
  x: 280,
  "x-long": 25_000,
  linkedin: 3_000,
};

/** LinkedIn folds a post behind "see more" after about this many characters. */
export const LINKEDIN_FOLD = 210;

export interface Thread {
  readonly platform: ThreadPlatform;
  readonly posts: ReadonlyArray<string>;
}

export function parseThread(markdown: string): Thread {
  const { data, body } = splitFrontmatter(markdown);
  const platform = THREAD_PLATFORMS.find((candidate) => candidate === data.platform) ?? "x";
  return { platform, posts: parts(body) };
}

/** Writes a thread over `source`, keeping frontmatter keys Studio does not know. */
export function writeThread(source: string, thread: Thread): string {
  const posts = thread.posts.map((post) => post.trim()).filter((post) => post.length > 0);
  return writeBody(source, { platform: thread.platform }, posts.join("\n\n---\n\n"));
}

const URL_IN_POST = /https?:\/\/[^\s]+/g;

/** X counts these code points as one character and every other one as two. */
const countsOnce = (codePoint: number) =>
  codePoint <= 4351 ||
  (codePoint >= 8192 && codePoint <= 8205) ||
  (codePoint >= 8208 && codePoint <= 8223) ||
  (codePoint >= 8242 && codePoint <= 8247);

/**
 * A post's length as its platform counts it. On X a link is 23 whatever its length and wide
 * characters count double; a joined emoji counts a little high here, which errs toward fitting.
 */
export function postLength(text: string, platform: ThreadPlatform): number {
  const trimmed = text.trim();
  if (platform === "linkedin") return Array.from(trimmed).length;
  const links = trimmed.match(URL_IN_POST)?.length ?? 0;
  let length = links * 23;
  for (const character of trimmed.replace(URL_IN_POST, "")) {
    length += countsOnce(character.codePointAt(0) ?? 0) ? 1 : 2;
  }
  return length;
}

export const SCRIPT_DEFAULT_WPM = 150;
export const SCRIPT_WPM_RANGE = { min: 100, max: 220 } as const;

export interface ScriptScene {
  readonly title: string;
  /** What is on screen. Kept in the file as a quote block. */
  readonly visual: string;
  /** What is said. */
  readonly audio: string;
}

export interface Script {
  readonly wpm: number;
  readonly scenes: ReadonlyArray<ScriptScene>;
}

function parseScene(chunk: string): ScriptScene {
  const visual: Array<string> = [];
  const audio: Array<string> = [];
  let title = "";
  for (const line of chunk.split(/\r?\n/)) {
    const heading = /^#{1,6}[ \t]+(.*)$/.exec(line);
    if (heading && title.length === 0 && visual.length === 0 && audio.join("").trim() === "") {
      title = heading[1]!.trim();
    } else if (/^[ \t]*>/.test(line)) {
      visual.push(line.replace(/^[ \t]*>[ \t]?/, ""));
    } else {
      audio.push(line);
    }
  }
  return { title, visual: visual.join("\n").trim(), audio: audio.join("\n").trim() };
}

export function parseScript(markdown: string): Script {
  const { data, body } = splitFrontmatter(markdown);
  const wpm =
    typeof data.wpm === "number" && Number.isFinite(data.wpm)
      ? Math.min(SCRIPT_WPM_RANGE.max, Math.max(SCRIPT_WPM_RANGE.min, Math.round(data.wpm)))
      : SCRIPT_DEFAULT_WPM;
  return { wpm, scenes: parts(body).map(parseScene) };
}

const sceneSource = (scene: ScriptScene) =>
  [
    scene.title.trim().length > 0 ? `## ${scene.title.trim()}` : "",
    scene.visual
      .trim()
      .split(/\r?\n/)
      .filter((line, index, lines) => line.length > 0 || lines.length > 1)
      .map((line) => (line.length > 0 ? `> ${line}` : ">"))
      .join("\n"),
    scene.audio.trim(),
  ]
    .filter((block) => block.length > 0)
    .join("\n\n");

/** Writes a script over `source`, keeping frontmatter keys Studio does not know. */
export function writeScript(source: string, script: Script): string {
  return writeBody(
    source,
    { wpm: script.wpm === SCRIPT_DEFAULT_WPM ? undefined : script.wpm },
    script.scenes
      .map(sceneSource)
      .filter((scene) => scene.length > 0)
      .join("\n\n---\n\n"),
  );
}

/** How long a scene takes to say, in seconds. */
export function sceneSeconds(scene: ScriptScene, wpm: number): number {
  return Math.round((countMarkdownWords(scene.audio) / wpm) * 60);
}

/** Seconds as a clock: `0:45`, `12:07`. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export interface Shot {
  readonly scene: number;
  readonly title: string;
  readonly visual: string;
  /** Seconds into the video at which the scene starts. */
  readonly start: number;
  readonly seconds: number;
}

/** Every scene that shows something, with where it falls in the running time. */
export function shotList(script: Script): ReadonlyArray<Shot> {
  let start = 0;
  return script.scenes.flatMap((scene, index) => {
    const seconds = sceneSeconds(scene, script.wpm);
    const shot = { scene: index + 1, title: scene.title, visual: scene.visual, start, seconds };
    start += seconds;
    return scene.visual.length > 0 ? [shot] : [];
  });
}

export function shotListText(script: Script): string {
  return shotList(script)
    .map((shot) => {
      const title = shot.title.length > 0 ? ` ${shot.title}` : "";
      return `${shot.scene}.${title} (${formatClock(shot.start)}, ${shot.seconds}s)\n${shot.visual}`;
    })
    .join("\n\n");
}

export interface OutlineEntry {
  /** 1 for `#`, 2 for `##`, and so on. */
  readonly depth: number;
  readonly title: string;
  /** Words from this heading to the next one. */
  readonly words: number;
}

/** An essay's headings in order, each with the weight of what is written under it. */
export function essayOutline(markdown: string): ReadonlyArray<OutlineEntry> {
  const entries: Array<{ depth: number; title: string; lines: Array<string> }> = [];
  let fenced = false;
  for (const line of splitFrontmatter(markdown).body.split(/\r?\n/)) {
    if (/^[ \t]*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = fenced ? null : /^(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(line);
    if (heading) entries.push({ depth: heading[1]!.length, title: heading[2]!, lines: [] });
    else entries.at(-1)?.lines.push(line);
  }
  return entries.map((entry) => ({
    depth: entry.depth,
    title: entry.title,
    words: countMarkdownWords(entry.lines.join("\n")),
  }));
}

/** Lengths past which a search result cuts a title or a description short. */
export const SEO_LIMITS = { title: 60, description: 160 } as const;

export interface EssayMeta {
  readonly description: string;
  readonly tags: ReadonlyArray<string>;
  readonly canonicalUrl: string;
}

export function readEssayMeta(data: Readonly<Record<string, unknown>>): EssayMeta {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    description: text(data.description),
    tags: Array.isArray(data.tags)
      ? data.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
    canonicalUrl: text(data.canonicalUrl),
  };
}

/** The essay without its frontmatter, as publishing tools take it. */
export function essayMarkdown(source: string, title: string): string {
  const body = splitFrontmatter(source).body.trim();
  return /^#[ \t]/.test(body) || title.trim().length === 0
    ? `${body}\n`
    : `# ${title.trim()}\n\n${body}\n`;
}

/** The essay as HTML, for editors that take a paste (Substack, Ghost, LinkedIn articles). */
export function essayHtml(source: string, title: string): string {
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);
  const tree = processor.runSync(processor.parse(essayMarkdown(source, title)));
  return toHtml(tree);
}
