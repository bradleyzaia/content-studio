// oxlint-disable t3code/no-untranslated-copy -- prompts sent to the agent stay in English
import {
  pieceFilePath,
  SCRIPT_DEFAULT_WPM,
  THREAD_POST_LIMITS,
  type ThreadPlatform,
} from "@t3tools/shared/studio/formats";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { STUDIO_VAULT_PATHS } from "@t3tools/shared/studio/vault";

import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";

export type StudioAgentAction = "tighten" | "challenge" | "hook" | "ask";

const quote = (passage: string) =>
  passage
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");

const VOICE = serializeComposerFileLink(STUDIO_VAULT_PATHS.voice);

/**
 * What an action on a highlighted passage asks the agent. Sent to a model, so it stays English.
 * "Ask agent" ends open for the writer to finish the question.
 */
export function studioPassagePrompt(
  action: StudioAgentAction,
  relativePath: string,
  passage: string,
): string {
  const file = serializeComposerFileLink(relativePath);
  const cited = quote(passage);
  switch (action) {
    case "tighten":
      return `Tighten this passage from ${file}. Keep my meaning and my voice (${VOICE}), cut the filler, and edit the file in place. Then show me the before and after.\n\n${cited}`;
    case "challenge":
      return `Challenge this passage from ${file}. Steelman the strongest counterargument, quote back anything vague or clichéd, and tell me what concrete proof would make it land. Do not edit the file yet.\n\n${cited}`;
    case "hook":
      return `Find a sharper hook for this passage from ${file}. Give me five options in my voice (${VOICE}), strongest first, each under 20 words. Do not edit the file yet.\n\n${cited}`;
    case "ask":
      return `About this passage from ${file}:\n\n${cited}\n\n`;
  }
}

/** Turns a journal entry into a piece with the agent, which interviews before it drafts. */
export function studioExtractPrompt(journalPath: string, piecePath: string): string {
  return `Help me extract a piece of content from my journal entry ${serializeComposerFileLink(journalPath)}. The draft lives in ${serializeComposerFileLink(piecePath)}. Read the entry and my voice (${VOICE}), then ask me one sharp question at a time to pull out the story, the stakes and the lesson. When I say "draft it", write the piece into the draft file in my voice.`;
}

const PILLARS = serializeComposerFileLink(STUDIO_VAULT_PATHS.pillars);

/** Opens a Talk session: the agent takes on a mode from the vault and interviews the writer. */
export function studioTalkPrompt(input: {
  readonly modePath: string;
  readonly topic: string;
  readonly sourcePath: string | null;
}): string {
  const topic = input.topic.trim();
  return [
    `Let's talk something through. Take the role described in ${serializeComposerFileLink(input.modePath)} and follow it exactly. Read it first, along with my voice (${VOICE}) and my pillars (${PILLARS}).`,
    topic.length > 0 ? `What is on my mind:\n\n${quote(topic)}` : null,
    input.sourcePath === null ? null : `Start from ${serializeComposerFileLink(input.sourcePath)}.`,
    "Keep every turn short enough to say aloud, and ask one thing at a time. Do not write or edit any file until I ask you to crystallize. Begin now.",
  ]
    .filter((part) => part !== null)
    .join("\n\n");
}

export type StudioCrystallizeTarget = "page" | "draft" | "map";

/** Asks the agent to distill the conversation so far into the vault. */
export function studioCrystallizePrompt(
  target: StudioCrystallizeTarget,
  relativePath: string,
  dateKey: string,
): string {
  switch (target) {
    case "page":
      return `Crystallize this conversation into ${serializeComposerFileLink(relativePath)}. Keep what is already there, then add the story, the stakes and the lesson we found, in my voice (${VOICE}). Edit the file in place.`;
    case "draft":
      return `Crystallize this conversation into a new piece. Create \`${STUDIO_VAULT_PATHS.pieces}/<slug>/index.md\`, where <slug> is the title in lowercase words joined by hyphens. Start the file with YAML frontmatter: \`id: piece_${dateKey.replaceAll("-", "")}_<slug>\`, \`title\`, \`status: drafting\`, \`primaryFormat\` (essay, post, thread, short-video or long-video), \`channels: []\`. Then write the first full draft in my voice (${VOICE}), built on the specifics I gave you, not on general advice.`;
    case "map":
      return `Crystallize this conversation into a mind map. Create \`${STUDIO_VAULT_PATHS.maps}/<name>.canvas.json\` in JSON Canvas 1.0 format: \`{"nodes": [...], "edges": [...]}\`. One idea per text node (\`{"id", "type": "text", "text", "x", "y", "width": 260, "height": 120}\`), 25 words at most. Put related ideas inside a labeled group node (\`{"id", "type": "group", "label", "x", "y", "width", "height"}\`) that encloses them, and join ideas that depend on each other with edges (\`{"id", "fromNode", "toNode", "label"}\`). Lay nodes out on a 20px grid with 40px gaps and no overlaps.`;
  }
}

export type StudioSynthesis = "outline" | "thesis" | "thread" | "essay" | "script";

export interface StudioSynthesisCard {
  readonly kind: "text" | "file" | "link" | "group";
  /** A card's words, a vault path, an address or a group's name. */
  readonly text: string;
}

const SYNTHESIS_FORMATS = { thread: "thread", essay: "essay", script: "short-video" } as const;

/** Hands cards of a mind map to the agent to find what they add up to, or to draft from them. */
export function studioSynthesisPrompt(
  kind: StudioSynthesis,
  mapRelativePath: string,
  cards: ReadonlyArray<StudioSynthesisCard>,
): string {
  const list = cards
    .flatMap((card) => {
      const text = card.text.replace(/\s+/g, " ").trim();
      if (text.length === 0) return [];
      switch (card.kind) {
        case "text":
          return [`- ${text}`];
        case "file":
          return [`- ${serializeComposerFileLink(card.text)}`];
        case "link":
          return [`- <${text}>`];
        case "group":
          return [`- Group: ${text}`];
      }
    })
    .join("\n");
  const intro = `These cards are from my mind map ${serializeComposerFileLink(mapRelativePath)}. Read the map file for how they connect, and my voice (${VOICE}).\n\n${list}`;
  switch (kind) {
    case "outline":
      return `${intro}\n\nFind the argument these cards are making and give me an outline: a working title, the thesis in one sentence, then three to five sections with the cards that belong in each. Tell me what is missing. Do not write any file yet.`;
    case "thesis":
      return `${intro}\n\nTell me the hidden thesis: the one claim these cards circle but never state. Give me three wordings, strongest first, and name the card that best proves each. Do not write any file yet.`;
    case "thread":
    case "essay":
    case "script":
      return `${intro}\n\nTurn these cards into a new piece. Create \`${STUDIO_VAULT_PATHS.pieces}/<slug>/index.md\`, where <slug> is the title in lowercase words joined by hyphens, starting with YAML frontmatter: \`id: piece_<YYYYMMDD>_<slug>\`, \`title\`, \`status: drafting\`, \`primaryFormat: ${SYNTHESIS_FORMATS[kind]}\`, \`channels: []\`, \`sourceMap: ${mapRelativePath}\`. Then write the first full draft in my voice, built on what the cards say.`;
  }
}

export type StudioRepurpose =
  | "thread-draft"
  | "thread-fit"
  | "thread-hook"
  | "script-draft"
  | "script-shots"
  | "script-tighten";

const THREAD_FORMAT =
  "The file is Markdown: optional YAML frontmatter with `platform` (`x`, `x-long` or `linkedin`), then one post after another, parted by a line that holds only `---`.";
const SCRIPT_FORMAT =
  "The file is Markdown: one scene after another, parted by a line that holds only `---`. A scene may open with a `## ` heading that names it. Lines that start with `>` say what is on screen, and every other line is said aloud.";

const PLATFORM_NAMES = { x: "X", "x-long": "X long posts", linkedin: "LinkedIn" } as const;

/** Asks the agent to make or rework one of a piece's other formats, in the piece's own folder. */
export function studioRepurposePrompt(
  kind: StudioRepurpose,
  slug: string,
  detail: { readonly platform?: ThreadPlatform; readonly wpm?: number } = {},
): string {
  const essay = serializeComposerFileLink(pieceFilePath(slug, "essay"));
  const thread = serializeComposerFileLink(pieceFilePath(slug, "thread"));
  const script = serializeComposerFileLink(pieceFilePath(slug, "script"));
  const platform = detail.platform ?? "x";
  const limit = THREAD_POST_LIMITS[platform];
  const wpm = detail.wpm ?? SCRIPT_DEFAULT_WPM;
  switch (kind) {
    case "thread-draft":
      return `Turn my essay ${essay} into a thread in ${thread}, creating the file if it is not there. ${THREAD_FORMAT} Write it for ${PLATFORM_NAMES[platform]} and set \`platform: ${platform}\`: at most ${limit} characters a post, one idea a post, a first post that earns the second, and no hashtags. Use my voice (${VOICE}).`;
    case "thread-fit":
      return `Some posts in ${thread} run past ${limit} characters, the most ${PLATFORM_NAMES[platform]} takes. Tighten only those until they fit, keeping their point and my voice (${VOICE}), and leave the other posts as they are. Edit the file in place. ${THREAD_FORMAT}`;
    case "thread-hook":
      return `Read ${thread} and give me five sharper openings for its first post, each at most ${limit} characters, strongest first, with one line on why each would stop a scroll. Do not edit the file. I will pick one.`;
    case "script-draft":
      return `Turn my essay ${essay} into a video script in ${script}, creating the file if it is not there. ${SCRIPT_FORMAT} Write it to be said aloud at about ${wpm} words a minute: short sentences, a hook in the first five seconds, one beat a scene, and for each scene the shots that carry it. Use my voice (${VOICE}).`;
    case "script-shots":
      return `Read ${script} and write what is on screen for every scene that says nothing about it yet: the shot, the B-roll or the text overlay that carries the line. Keep every spoken line as it is. Edit the file in place. ${SCRIPT_FORMAT}`;
    case "script-tighten":
      return `Cut ${script} by about a fifth without losing a beat: shorter sentences, no throat-clearing, nothing said twice. Keep the on-screen lines in step with what is left, and keep my voice (${VOICE}). Edit the file in place. ${SCRIPT_FORMAT}`;
  }
}

export type StudioPublishing = "due" | "connect" | "schedule";

/** Asks the agent to send pieces out with the Studio tools. Nothing goes out before a go-ahead. */
export function studioPublishingPrompt(kind: StudioPublishing): string {
  switch (kind) {
    case "due":
      return "List the Studio pieces that are due with `studio_list_pieces` (`due: true`). For each one, run `studio_publish` without `confirm` for every channel in its `channels` and show me what would go out. When a piece names no channel, ask me where it goes. Publish with `confirm: true` only after I say go.";
    case "connect":
      return "I want to connect a publishing channel to Studio: X, LinkedIn or Ghost. Ask me which one, tell me what credential it needs and where to find it, ask for it with `request_secret` and never in chat, then store it with `studio_connect`.";
    case "schedule":
      return "Set up a scheduled task that runs every morning at 9 and publishes the Studio pieces that are due: it lists them with `studio_list_pieces` (`due: true`) and sends each to the channels in its `channels` with `studio_publish` and `confirm: true`, leaving alone any piece that names no channel. Before you schedule it, tell me which channels are connected and show me a dry run of what is due today.";
  }
}

/** Adds to what the writer already typed in that composer, never over it. */
export function appendComposerPrompt(target: ComposerThreadTarget, prompt: string): void {
  const store = useComposerDraftStore.getState();
  const existing = store.getComposerDraft(target)?.prompt ?? "";
  store.setPrompt(
    target,
    existing.trim().length === 0 ? prompt : `${existing.trimEnd()}\n\n${prompt}`,
  );
}
