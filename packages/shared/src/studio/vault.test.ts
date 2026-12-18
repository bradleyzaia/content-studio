import { describe, expect, it } from "vite-plus/test";

import { edgeCurve, groupMembers, nodeAt, parseCanvas, serializeCanvas } from "./canvas.ts";
import {
  essayHtml,
  essayOutline,
  parseScript,
  parseThread,
  postLength,
  sceneSeconds,
  shotList,
  writeScript,
  writeThread,
} from "./formats.ts";
import { joinFrontmatter, patchFrontmatter, splitFrontmatter } from "./frontmatter.ts";
import {
  countWords,
  folderDestinations,
  folderTree,
  journalDateKeyFromPath,
  journalEntryPath,
  movedFolderPath,
  newPieceSource,
  pieceSlugFromPath,
  readJournalMeta,
  readPieceMeta,
  readVaultFolders,
  slugifyTitle,
  uniqueSlug,
  writeVaultFolders,
} from "./vault.ts";

describe("studio frontmatter", () => {
  it("patches keys in place and keeps comments, order and unknown keys", () => {
    const source = "---\n# my piece\ntitle: Old\ncustom: [1, 2]\nstatus: idea\n---\n\nBody\n";
    const parts = splitFrontmatter(source);
    expect(parts.body).toBe("Body\n");
    expect(parts.data).toEqual({ title: "Old", custom: [1, 2], status: "idea" });

    const patched = patchFrontmatter(parts.frontmatter, { status: "drafting", mood: "calm" });
    expect(joinFrontmatter(patched, parts.body)).toBe(
      "---\n# my piece\ntitle: Old\ncustom: [1, 2]\nstatus: drafting\nmood: calm\n---\n\nBody\n",
    );
  });

  it("drops the block when its last key is removed and keeps malformed YAML untouched", () => {
    expect(joinFrontmatter(patchFrontmatter("mood: calm\n", { mood: undefined }), "Body\n")).toBe(
      "Body\n",
    );
    const broken = "---\ntitle: [unclosed\n---\nBody\n";
    const parts = splitFrontmatter(broken);
    expect(parts.data).toEqual({});
    expect(joinFrontmatter(parts.frontmatter, parts.body)).toBe(
      "---\ntitle: [unclosed\n---\n\nBody\n",
    );
    expect(splitFrontmatter("No frontmatter\n---\n")).toEqual({
      frontmatter: null,
      data: {},
      body: "No frontmatter\n---\n",
    });
  });
});

describe("studio vault", () => {
  it("maps journal days and piece slugs to their files and back", () => {
    expect(journalEntryPath("2026-12-16")).toBe("content/journal/2026/12/2026-12-16.md");
    expect(journalEntryPath("2026-02-30")).toBeNull();
    expect(journalDateKeyFromPath("content/journal/2026/12/2026-12-16.md")).toBe("2026-12-16");
    expect(journalDateKeyFromPath("content/journal/2026/11/2026-12-16.md")).toBeNull();
    expect(pieceSlugFromPath("content/pieces/why-we-built/index.md")).toBe("why-we-built");
    expect(pieceSlugFromPath("content/pieces/why-we-built/thread.md")).toBeNull();
  });

  it("slugs titles and reads a new piece's own frontmatter", () => {
    expect(slugifyTitle("  Why we’re Building — in Público! ")).toBe(
      "why-we-re-building-in-publico",
    );
    expect(uniqueSlug("draft", new Set(["draft", "draft-2"]))).toBe("draft-3");

    const source = newPieceSource({
      slug: "why-we-built",
      title: "Why we built: this",
      dateKey: "2026-12-16",
      body: "First line\n",
      sourceJournal: "content/journal/2026/12/2026-12-16.md",
    });
    const parts = splitFrontmatter(source);
    expect(parts.body).toBe("First line\n");
    expect(readPieceMeta(parts.data, "fallback")).toEqual({
      id: "piece_20261216_why-we-built",
      title: "Why we built: this",
      status: "drafting",
      primaryFormat: "essay",
      channels: [],
      pillar: null,
      scheduledAt: null,
      sourceJournal: "content/journal/2026/12/2026-12-16.md",
      sourceMap: null,
      threadId: null,
      folder: null,
    });
  });

  it("files pieces in folders that survive a rename and a delete", () => {
    const pieces = [
      { slug: "a", folder: null },
      { slug: "b", folder: "Marketing/Launch" },
      { slug: "c", folder: "Notes" },
    ];
    const config = writeVaultFolders('{"version":1}', ["Marketing", "Marketing/Launch", "Empty"]);
    expect(JSON.parse(config)).toEqual({
      version: 1,
      folders: ["Marketing", "Marketing/Launch", "Empty"],
    });
    const tree = folderTree(readVaultFolders(config), pieces, (piece) => piece.folder);
    expect(tree.pieces.map((piece) => piece.slug)).toEqual(["a"]);
    expect(tree.folders.map((folder) => folder.path)).toEqual(["Marketing", "Empty", "Notes"]);
    expect(tree.folders[0]?.folders[0]).toEqual({
      path: "Marketing/Launch",
      folders: [],
      pieces: [pieces[1]],
    });

    expect(readPieceMeta({ folder: " Marketing / Launch /" }, "x").folder).toBe("Marketing/Launch");
    expect(movedFolderPath("Marketing/Launch", "Marketing", "Growth")).toBe("Growth/Launch");
    expect(movedFolderPath("Marketing/Launch", "Marketing/Launch", "Marketing")).toBe("Marketing");
    expect(movedFolderPath("Marketing/Launch", "Marketing", null)).toBe("Launch");
    expect(movedFolderPath("Marketing", "Marketing", null)).toBeNull();
    expect(movedFolderPath("Marketing2", "Marketing", "Growth")).toBe("Marketing2");

    const places = ["Marketing", "Marketing/Launch", "Empty", "Notes", "Notes/2026"];
    expect(folderDestinations(places, "Marketing/Launch", 3)).toEqual([
      null,
      "Empty",
      "Notes",
      "Notes/2026",
    ]);
    expect(folderDestinations(places, "Marketing", 3)).toEqual(["Empty", "Notes"]);
    expect(folderDestinations(places, "Empty", 2)).toEqual(["Marketing", "Notes"]);
    expect(folderDestinations([...places, "Notes/Launch"], "Marketing/Launch", 3)).toEqual([
      null,
      "Empty",
      "Notes/2026",
      "Notes/Launch",
    ]);
  });

  it("ignores frontmatter values outside what Studio writes", () => {
    expect(
      readPieceMeta({ status: "shipped", title: " ", channels: "x" }, "Untitled"),
    ).toMatchObject({ status: "idea", title: "Untitled", channels: [] });
    expect(readJournalMeta({ mood: "calm", energy: 9, tags: ["a", 3, ""] })).toEqual({
      mood: "calm",
      energy: null,
      tags: ["a"],
    });
    expect(countWords("Don't over-think it — 3 words? No: seven.")).toBe(7);
  });
});

describe("studio canvas", () => {
  it("reads a JSON Canvas, drops what it cannot place, and writes one entry per line", () => {
    const canvas = parseCanvas(
      JSON.stringify({
        nodes: [
          { id: "a", type: "text", text: "Idea", x: 0, y: 0, width: 200, height: 80, color: "3" },
          {
            id: "b",
            type: "file",
            file: "content/pieces/x/index.md",
            x: 300,
            y: 0,
            width: 200,
            height: 80,
          },
          { id: "c", type: "hologram", x: 0, y: 0, width: 1, height: 1 },
          { id: "a", type: "text", text: "Duplicate", x: 0, y: 0, width: 1, height: 1 },
        ],
        edges: [
          { id: "e1", fromNode: "a", toNode: "b", toEnd: "arrow", label: "becomes" },
          { id: "e2", fromNode: "a", toNode: "c" },
        ],
      }),
    );
    expect(canvas?.nodes.map((node) => node.id)).toEqual(["a", "b"]);
    expect(canvas?.edges.map((edge) => edge.id)).toEqual(["e1"]);
    expect(serializeCanvas(canvas!)).toBe(
      [
        "{",
        '\t"nodes": [',
        '\t\t{"id":"a","x":0,"y":0,"width":200,"height":80,"color":"3","type":"text","text":"Idea"},',
        '\t\t{"id":"b","x":300,"y":0,"width":200,"height":80,"type":"file","file":"content/pieces/x/index.md"}',
        "\t],",
        '\t"edges": [',
        '\t\t{"id":"e1","fromNode":"a","toNode":"b","toEnd":"arrow","label":"becomes"}',
        "\t]",
        "}",
        "",
      ].join("\n"),
    );
    expect(parseCanvas("not json")).toBeNull();
    expect(parseCanvas("")).toEqual({ nodes: [], edges: [] });
  });
  it("aims an edge at the sides that face each other and finds what a group carries", () => {
    const card = (id: string, x: number, y: number) =>
      ({ id, type: "text", text: id, x, y, width: 200, height: 100 }) as const;
    const left = card("left", 0, 0);
    const right = card("right", 400, 0);
    const curve = edgeCurve({}, left, right);
    expect(curve.start).toEqual({ x: 200, y: 50 });
    expect(curve.end).toEqual({ x: 400, y: 50 });
    expect(curve.startControl.x).toBeGreaterThan(curve.start.x);
    expect(curve.endControl.x).toBeLessThan(curve.end.x);

    const group = { id: "g", type: "group", x: -20, y: -20, width: 260, height: 160 } as const;
    const nodes = [group, left, right];
    expect(groupMembers(group, nodes).map((node) => node.id)).toEqual(["left"]);
    expect(nodeAt(nodes, { x: 10, y: 10 })?.id).toBe("left");
    expect(nodeAt(nodes, { x: -10, y: -10 })?.id).toBe("g");
    expect(nodeAt(nodes, { x: 300, y: 300 })).toBeNull();
  });
});

describe("piece formats", () => {
  it("keeps a thread's posts and its other frontmatter through a save", () => {
    const source =
      "---\nplatform: linkedin\naudience: founders\n---\n\nFirst post.\n\n---\n\nSecond post.\n";
    const thread = parseThread(source);
    expect(thread).toEqual({ platform: "linkedin", posts: ["First post.", "Second post."] });
    expect(writeThread(source, { platform: "x", posts: [...thread.posts, "Third."] })).toBe(
      "---\nplatform: x\naudience: founders\n---\n\nFirst post.\n\n---\n\nSecond post.\n\n---\n\nThird.\n",
    );
    expect(parseThread("").posts).toEqual([""]);
  });

  it("counts a post the way X does", () => {
    expect(postLength("Read https://example.com/a/very/long/path/that/goes/on", "x")).toBe(28);
    expect(postLength("日本", "x")).toBe(4);
    expect(postLength("日本", "linkedin")).toBe(2);
  });

  it("splits a script into what is seen and what is said, and times it", () => {
    const source =
      "## Hook\n\n> Close-up on the pricing page\n> Cursor circles the second plan\n\nWe say this plan is for teams. It is not.\n\n---\n\nNobody on it has a team.\n";
    const script = parseScript(source);
    expect(script.scenes).toEqual([
      {
        title: "Hook",
        visual: "Close-up on the pricing page\nCursor circles the second plan",
        audio: "We say this plan is for teams. It is not.",
      },
      { title: "", visual: "", audio: "Nobody on it has a team." },
    ]);
    expect(writeScript(source, script)).toBe(source);
    expect(sceneSeconds(script.scenes[0]!, 150)).toBe(4);
    expect(shotList(script)).toEqual([
      { scene: 1, title: "Hook", visual: script.scenes[0]!.visual, start: 0, seconds: 4 },
    ]);
    expect(writeScript(source, { ...script, wpm: 180 })).toContain("---\nwpm: 180\n---\n");
  });

  it("outlines an essay and renders it for a paste", () => {
    const source =
      "---\ntitle: T\n---\n\nIntro words here.\n\n## One\n\nalpha beta\n\n```\n## not a heading\n```\n\n### Two\n\ngamma\n";
    expect(essayOutline(source)).toEqual([
      { depth: 2, title: "One", words: 2 },
      { depth: 3, title: "Two", words: 1 },
    ]);
    expect(essayHtml("---\ntitle: T\n---\n\nHello **there**.\n", "T")).toBe(
      "<h1>T</h1>\n<p>Hello <strong>there</strong>.</p>",
    );
  });
});
