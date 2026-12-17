import * as Schema from "effect/Schema";

import { SecretRef, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const StudioPieceStatus = Schema.Literals([
  "idea",
  "extracting",
  "drafting",
  "review",
  "scheduled",
  "published",
]);
export type StudioPieceStatus = typeof StudioPieceStatus.Type;

export const StudioPieceFormat = Schema.Literals([
  "essay",
  "post",
  "thread",
  "short-video",
  "long-video",
]);

/** The forms a piece is written in, each a file in its folder. */
export const StudioPieceFile = Schema.Literals(["essay", "thread", "script"]);
export type StudioPieceFile = typeof StudioPieceFile.Type;

export const StudioThreadPlatform = Schema.Literals(["x", "x-long", "linkedin"]);

/** Places a piece can be sent. `substack` and `youtube` have no posting API, so they get a file to paste from. */
export const StudioChannel = Schema.Literals([
  "x",
  "linkedin",
  "ghost",
  "blog",
  "substack",
  "youtube",
]);
export type StudioChannel = typeof StudioChannel.Type;

/** Channels that post with a credential kept in the server's secret store. */
export const StudioConnectedChannel = Schema.Literals(["x", "linkedin", "ghost"]);
export type StudioConnectedChannel = typeof StudioConnectedChannel.Type;

export const StudioPieceSummary = Schema.Struct({
  slug: Schema.String,
  /** Path of the essay, relative to the project. */
  path: Schema.String,
  title: Schema.String,
  status: StudioPieceStatus,
  primaryFormat: StudioPieceFormat,
  channels: Schema.Array(Schema.String),
  pillar: Schema.NullOr(Schema.String),
  /** Where it is filed in the list of drafts: folder names joined by `/`. */
  folder: Schema.NullOr(Schema.String),
  scheduledAt: Schema.NullOr(Schema.String),
  publishedUrls: Schema.Array(Schema.String),
  /** Which of its forms have been written. */
  files: Schema.Array(StudioPieceFile),
});
export type StudioPieceSummary = typeof StudioPieceSummary.Type;

export const StudioListPiecesInput = Schema.Struct({
  status: Schema.optionalKey(StudioPieceStatus),
  /** Only scheduled pieces whose day has come. */
  due: Schema.optionalKey(Schema.Boolean),
});

export const StudioListPiecesResult = Schema.Struct({
  /** False when the project has no `content/` vault yet. */
  vault: Schema.Boolean,
  pieces: Schema.Array(StudioPieceSummary),
  connected: Schema.Array(StudioConnectedChannel),
});
export type StudioListPiecesResult = typeof StudioListPiecesResult.Type;

export const StudioCreatePieceInput = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  /** The essay's Markdown, without frontmatter. */
  body: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200_000))),
  status: Schema.optionalKey(StudioPieceStatus),
  primaryFormat: Schema.optionalKey(StudioPieceFormat),
  pillar: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  /** `YYYY-MM-DD`, or that with a time. */
  scheduledAt: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(40))),
});
export type StudioCreatePieceInput = typeof StudioCreatePieceInput.Type;

export const StudioScriptScene = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  /** What is on screen. */
  visual: Schema.optionalKey(Schema.String),
  /** What is said aloud. */
  audio: Schema.String,
});

export const StudioRepurposeInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  format: Schema.Literals(["thread", "script"]),
  platform: Schema.optionalKey(StudioThreadPlatform),
  /** The thread, one post each. Leave out to read the essay and the rules first. */
  posts: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(100))),
  /** The script, one scene each. Leave out to read the essay and the rules first. */
  scenes: Schema.optionalKey(Schema.Array(StudioScriptScene).check(Schema.isMaxLength(200))),
});
export type StudioRepurposeInput = typeof StudioRepurposeInput.Type;

export const StudioRepurposeResult = Schema.Struct({
  path: Schema.String,
  written: Schema.Boolean,
  /** With nothing written: the essay to work from. */
  essay: Schema.optionalKey(Schema.String),
  /** With nothing written: how to shape what comes next. */
  guidance: Schema.optionalKey(Schema.String),
  /** For a thread: each post's length against the platform's limit. */
  posts: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ index: Schema.Number, length: Schema.Number, limit: Schema.Number }),
    ),
  ),
  /** For a script: how long it runs when said aloud. */
  seconds: Schema.optionalKey(Schema.Number),
});
export type StudioRepurposeResult = typeof StudioRepurposeResult.Type;

export const StudioPublishInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  channel: StudioChannel,
  /** Without it nothing is sent: the result shows what would go out. */
  confirm: Schema.optionalKey(Schema.Boolean),
});
export type StudioPublishInput = typeof StudioPublishInput.Type;

export const StudioPublishResult = Schema.Struct({
  channel: StudioChannel,
  /** True once the piece is live, or its file is written for `blog`, `substack` and `youtube`. */
  published: Schema.Boolean,
  /** What goes out, in order. */
  preview: Schema.Array(Schema.String),
  urls: Schema.Array(Schema.String),
  /** A file written in the project, for channels that publish from one. */
  path: Schema.optionalKey(Schema.String),
  note: Schema.optionalKey(Schema.String),
});
export type StudioPublishResult = typeof StudioPublishResult.Type;

export const StudioConnectInput = Schema.Struct({
  channel: StudioConnectedChannel,
  /** From `request_secret`. Null forgets the channel's credential. */
  secretRef: Schema.NullOr(SecretRef),
  /** For `ghost`: the site's address. */
  url: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(2048))),
});
export type StudioConnectInput = typeof StudioConnectInput.Type;

export const StudioConnectResult = Schema.Struct({
  connected: Schema.Array(StudioConnectedChannel),
});
export type StudioConnectResult = typeof StudioConnectResult.Type;
