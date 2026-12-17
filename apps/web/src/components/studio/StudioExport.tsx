import {
  essayHtml,
  essayMarkdown,
  essayOutline,
  pieceFilePath,
  readEssayMeta,
  SEO_LIMITS,
} from "@t3tools/shared/studio/formats";
import { countMarkdownWords, readPieceMeta } from "@t3tools/shared/studio/vault";
import { T, useGT } from "gt-react";
import { CheckIcon, ClipboardIcon, DownloadIcon, SendIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import type { StudioFrontmatter } from "./StudioDocument";
import { useStudioDocument } from "./studioDocumentSession";
import type { StudioVaultRef } from "./studioVault";

function Meter(props: { readonly length: number; readonly limit: number }) {
  return (
    <span
      className={cn(
        "text-xs tabular-nums",
        props.length > props.limit ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {props.length}/{props.limit}
    </span>
  );
}

/**
 * Getting an essay out of the door: its outline at a glance, how it will show in search and
 * when shared, and copies shaped for where it is going.
 */
export function StudioExport(props: {
  readonly vault: StudioVaultRef;
  readonly slug: string;
  readonly frontmatter: StudioFrontmatter;
}) {
  const gt = useGT();
  const { frontmatter } = props;
  const { state } = useStudioDocument(props.vault, pieceFilePath(props.slug, "essay"));
  const meta = readPieceMeta(frontmatter.data, props.slug);
  const seo = readEssayMeta(frontmatter.data);
  const outline = essayOutline(frontmatter.body);
  const words = countMarkdownWords(frontmatter.body);
  const [tagsText, setTagsText] = useState<string | null>(null);
  const [copied, setCopied] = useState<"rich" | "markdown" | null>(null);
  const { copyToClipboard } = useCopyToClipboard<"rich" | "markdown">({
    onCopy: setCopied,
  });
  const label = gt`Outline, search preview and export`;

  const download = () => {
    const url = URL.createObjectURL(new Blob([state.contents], { type: "text/markdown" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${props.slug}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Popover onOpenChange={() => setCopied(null)}>
      <SharedTooltipTrigger
        label={label}
        side="bottom"
        render={
          <PopoverTrigger render={<Button size="icon-xs" variant="ghost" aria-label={label} />} />
        }
      >
        <SendIcon />
      </SharedTooltipTrigger>
      <PopoverPopup align="end">
        <div className="flex max-h-[70vh] w-80 flex-col gap-5 overflow-y-auto text-sm">
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              <T context="heading above the list of an essay's sections">Outline</T>
            </h3>
            {outline.length === 0 ? (
              <p className="text-muted-foreground">
                <T>No headings yet. A few of them give a long piece its spine.</T>
              </p>
            ) : (
              <ol className="flex flex-col gap-1">
                {outline.map((entry, index) => (
                  <li
                    // oxlint-disable-next-line react/no-array-index-key -- headings can repeat, so a row is its place in the essay
                    key={index}
                    className={cn(
                      "flex items-baseline gap-2",
                      entry.depth === 3 && "pl-3",
                      entry.depth >= 4 && "pl-6",
                      entry.depth <= 2 && "font-medium",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">
                      {entry.words.toLocaleString()}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="text-xs text-muted-foreground tabular-nums">
              {gt`${{ words: words.toLocaleString() }} words in all`}
            </p>
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              <T>In search and when shared</T>
            </h3>
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{meta.title}</span>
              <Meter length={Array.from(meta.title).length} limit={SEO_LIMITS.title} />
            </div>
            <Textarea
              size="sm"
              rows={3}
              value={seo.description}
              aria-label={gt`Description`}
              placeholder={gt`One or two sentences that make someone click`}
              disabled={!frontmatter.exists}
              onChange={(event) =>
                frontmatter.patch({
                  description: event.target.value.length > 0 ? event.target.value : undefined,
                })
              }
            />
            <div className="flex justify-end">
              <Meter length={Array.from(seo.description).length} limit={SEO_LIMITS.description} />
            </div>
            <Input
              size="sm"
              value={tagsText ?? seo.tags.join(", ")}
              aria-label={gt`Tags`}
              placeholder={gt`Tags, with commas between them`}
              disabled={!frontmatter.exists}
              onChange={(event) => {
                setTagsText(event.target.value);
                const tags = event.target.value
                  .split(",")
                  .map((tag) => tag.trim())
                  .filter((tag) => tag.length > 0);
                frontmatter.patch({ tags: tags.length > 0 ? tags : undefined });
              }}
              onBlur={() => setTagsText(null)}
            />
            <Input
              size="sm"
              type="url"
              value={seo.canonicalUrl}
              aria-label={gt`Address where this was first published`}
              placeholder={gt`Where it was first published, if anywhere`}
              disabled={!frontmatter.exists}
              onChange={(event) =>
                frontmatter.patch({
                  canonicalUrl:
                    event.target.value.trim().length > 0 ? event.target.value.trim() : undefined,
                })
              }
            />
          </section>

          <section className="flex flex-col gap-1.5">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              <T context="heading above the ways to take an essay out of the app">Export</T>
            </h3>
            <Button
              variant="outline"
              className="justify-start"
              disabled={words === 0}
              onClick={() =>
                copyToClipboard(essayMarkdown(frontmatter.body, meta.title), "rich", {
                  "text/html": essayHtml(frontmatter.body, meta.title),
                })
              }
            >
              {copied === "rich" ? <CheckIcon /> : <ClipboardIcon />}
              <T>Copy as rich text</T>
            </Button>
            <p className="pb-1.5 text-xs text-muted-foreground">
              <T>Pastes with its formatting into Substack, Medium and LinkedIn.</T>
            </p>
            <Button
              variant="outline"
              className="justify-start"
              disabled={words === 0}
              onClick={() =>
                copyToClipboard(essayMarkdown(frontmatter.body, meta.title), "markdown")
              }
            >
              {copied === "markdown" ? <CheckIcon /> : <ClipboardIcon />}
              <T>Copy as Markdown</T>
            </Button>
            <p className="pb-1.5 text-xs text-muted-foreground">
              <T>For Ghost, dev.to and anything else that takes Markdown.</T>
            </p>
            <Button
              variant="outline"
              className="justify-start"
              disabled={!state.exists}
              onClick={download}
            >
              <DownloadIcon />
              <T>Download the Markdown file</T>
            </Button>
            <p className="text-xs text-muted-foreground">
              <T>With its title, description and tags on top, for a blog kept in Git.</T>
            </p>
          </section>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
