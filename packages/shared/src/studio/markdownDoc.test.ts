import { describe, expect, it } from "vite-plus/test";

import {
  markdownToStudioDoc,
  studioDocText,
  studioDocToMarkdown,
  type StudioDocNode,
} from "./markdownDoc.ts";

const roundTrip = (markdown: string) => studioDocToMarkdown(markdownToStudioDoc(markdown));

const paragraph = (...content: StudioDocNode[]): StudioDocNode => ({ type: "paragraph", content });
const doc = (...content: StudioDocNode[]): StudioDocNode => ({ type: "doc", content });

describe("studio markdown documents", () => {
  it("writes back the markdown it read", () => {
    const markdown = [
      "# Why we build in public",
      "",
      'A **bold** claim, an *aside*, ~~a retraction~~ and `some_code` with a [link](https://t3.codes "T3").',
      "",
      "> Quoted line one\\",
      "> line two",
      ">",
      "> - nested point",
      "",
      "- first",
      "  - nested",
      "- second",
      "",
      "3. third",
      "4. fourth",
      "",
      "- [x] shipped",
      "- [ ] broke",
      "",
      '```ts title="a.ts"',
      "const fence = '```';",
      "```",
      "",
      "---",
      "",
      "![diagram](<assets/a b.png>)",
      "",
    ].join("\n");
    // The fence grows past the backticks inside the code.
    expect(roundTrip(markdown)).toBe(
      markdown.replaceAll("```ts", "````ts").replace(/```\n\n---/, "````\n\n---"),
    );
    expect(roundTrip(roundTrip(markdown))).toBe(roundTrip(markdown));
  });

  it("carries markdown the editor has no node for verbatim", () => {
    const markdown = [
      "| a | b |",
      "|---|:-:|",
      "| 1 | 2 |",
      "",
      "<details>\n<summary>More</summary>\n</details>",
      "",
      "Inline <kbd>⌘</kbd> and a note[^1] and a [ref][docs].",
      "",
      "[^1]: The note.",
      "",
      "[docs]: https://example.com",
      "",
      "- plain",
      "- [ ] mixed task",
      "",
    ].join("\n");
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("escapes typed text that would read as markup", () => {
    const typed = doc(
      paragraph({ type: "text", text: "# not a heading, 2 * 3 * 4, snake_case, _lead and <b>" }),
      paragraph({ type: "text", text: "1. not a list" }),
      paragraph({ type: "text", text: "- not a bullet [x](y) &amp; `tick`" }),
    );
    const markdown = studioDocToMarkdown(typed);
    expect(markdown).toBe(
      [
        "\\# not a heading, 2 \\* 3 \\* 4, snake_case, \\_lead and \\<b>",
        "",
        "1\\. not a list",
        "",
        "\\- not a bullet \\[x](y) \\&amp; \\`tick\\`",
        "",
      ].join("\n"),
    );
    expect(markdownToStudioDoc(markdown)).toEqual(typed);
  });

  it("keeps delimiters tight when a styled run starts or ends with a space", () => {
    const typed = doc(
      paragraph(
        { type: "text", text: "a" },
        { type: "text", text: " bold and ", marks: [{ type: "bold" }] },
        { type: "text", text: "both ", marks: [{ type: "bold" }, { type: "italic" }] },
        { type: "text", text: "end" },
        { type: "hardBreak" },
      ),
    );
    expect(studioDocToMarkdown(typed)).toBe("a **bold and *both*** end\n");
  });

  it("writes a bare URL back bare and separates adjacent lists", () => {
    expect(roundTrip("See https://t3.codes/docs today.\n")).toBe(
      "See https://t3.codes/docs today.\n",
    );
    const lists = doc(
      {
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph({ type: "text", text: "a" })] }],
      },
      { type: "paragraph" },
      {
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph({ type: "text", text: "b" })] }],
      },
    );
    const markdown = studioDocToMarkdown(lists);
    expect(markdown).toBe("- a\n\n<!-- -->\n\n- b\n");
    expect(markdownToStudioDoc(markdown).content?.map((node) => node.type)).toEqual([
      "bulletList",
      "rawMarkdown",
      "bulletList",
    ]);
  });

  it("reads an empty file as one empty paragraph and counts only prose", () => {
    expect(markdownToStudioDoc("")).toEqual(doc({ type: "paragraph" }));
    expect(studioDocToMarkdown(doc({ type: "paragraph" }))).toBe("");
    expect(
      studioDocText(markdownToStudioDoc("# Title\n\nTwo words\n\n```\ncode here\n```\n")),
    ).toBe("Title\nTwo words\n");
  });
});
