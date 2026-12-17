import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import {
  dateFromKey,
  JOURNAL_ENERGY_LEVELS,
  JOURNAL_MOODS,
  type JournalMood,
  journalEntryPath,
  localDateKey,
  readJournalMeta,
} from "@t3tools/shared/studio/vault";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, BatteryMediumIcon } from "lucide-react";

import { useFormattingLocale } from "~/i18n/I18nProvider";

import { Button } from "../ui/button";
import { Calendar } from "../ui/calendar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { StudioDocument, type StudioFrontmatter } from "./StudioDocument";
import { StudioRailHeading, StudioRailRow, StudioSplit } from "./StudioSplit";
import type { StudioVaultRef } from "./studioVault";
import { useStudioAgentHandoff } from "./useStudioAgentHandoff";

const RECENT_DAYS = 60;

function useMoodLabels(): Record<JournalMood, string> {
  const gt = useGT();
  return {
    energized: gt({ context: "a mood to tag a journal entry with" })`Energized`,
    focused: gt({ context: "a mood to tag a journal entry with" })`Focused`,
    calm: gt({ context: "a mood to tag a journal entry with" })`Calm`,
    restless: gt({ context: "a mood to tag a journal entry with" })`Restless`,
    drained: gt({ context: "a mood to tag a journal entry with" })`Drained`,
  };
}

function JournalDayHeader(props: { readonly date: Date; readonly frontmatter: StudioFrontmatter }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const moods = useMoodLabels();
  const meta = readJournalMeta(props.frontmatter.data);
  return (
    <header className="mb-8">
      <p className="text-xs font-medium tracking-widest text-(--studio-muted) uppercase">
        {new Intl.DateTimeFormat(locale, { weekday: "long" }).format(props.date)}
      </p>
      <h2 className="mt-1 font-(family-name:--studio-serif) text-4xl leading-tight font-semibold tracking-tight text-balance">
        {new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(props.date)}
      </h2>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <ToggleGroup
          aria-label={gt({ context: "how the writer feels today" })`Mood`}
          variant="default"
          size="xs"
          value={meta.mood === null ? [] : [meta.mood]}
          onValueChange={(next) => props.frontmatter.patch({ mood: next[0] })}
        >
          {JOURNAL_MOODS.map((mood) => (
            <Toggle key={mood} value={mood} variant="pill">
              {moods[mood]}
            </Toggle>
          ))}
        </ToggleGroup>
        <div className="flex items-center gap-1.5">
          <BatteryMediumIcon aria-hidden className="size-4 text-(--studio-muted)" />
          <ToggleGroup
            aria-label={gt({
              context: "how much energy the writer has today, from 1 to 5",
            })`Energy`}
            variant="default"
            size="xs"
            value={meta.energy === null ? [] : [String(meta.energy)]}
            onValueChange={(next) =>
              props.frontmatter.patch({
                energy: next[0] === undefined ? undefined : Number(next[0]),
              })
            }
          >
            {JOURNAL_ENERGY_LEVELS.map((level) => (
              <Toggle
                key={level}
                value={String(level)}
                variant="pill"
                aria-label={gt`Energy ${{ level }} of 5`}
              >
                {level}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
      </div>
    </header>
  );
}

/** Journal mode: one page a day, with a calendar and the recent days beside it. */
export function StudioJournal(props: {
  readonly vault: StudioVaultRef;
  readonly project: { readonly environmentId: EnvironmentId; readonly id: ProjectId };
  /** Day keys that have an entry, newest first. */
  readonly journalDays: ReadonlyArray<string>;
  readonly day: string;
  readonly today: string;
  readonly browsing: boolean;
  readonly extracting: boolean;
  readonly onBrowse: () => void;
  readonly onOpenDay: (day: string) => void;
  readonly onExtract: (journalPath: string, body: string) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { vault, day, today } = props;
  const handoff = useStudioAgentHandoff(props.project);
  const date = dateFromKey(day);
  const path = journalEntryPath(day);
  const todayDate = dateFromKey(today);
  const written = props.journalDays.flatMap((key) => dateFromKey(key) ?? []);
  const rowDate = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const rowDateWithYear = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  // Today is always listed, written or not, so the day's page is one click away.
  const recent = [today, ...props.journalDays.filter((key) => key !== today)].slice(0, RECENT_DAYS);

  return (
    <StudioSplit
      railLabel={gt({ context: "the writer's daily journal" })`Journal`}
      browseLabel={<T context="link back to the list of journal entries">All entries</T>}
      browsing={props.browsing}
      onBrowse={props.onBrowse}
      rail={
        <>
          <div className="flex justify-center px-2 pt-3">
            <Calendar
              key={day.slice(0, 7)}
              mode="single"
              {...(date === null ? {} : { selected: date, defaultMonth: date })}
              {...(todayDate === null ? {} : { hidden: { after: todayDate } })}
              marked={written}
              onSelect={(next) => {
                if (next) props.onOpenDay(localDateKey(next));
              }}
            />
          </div>
          <StudioRailHeading>
            <T context="heading of the list of recent journal entries">Entries</T>
          </StudioRailHeading>
          <ul className="flex flex-col gap-px px-2 pb-4">
            {recent.map((key) => {
              const entry = dateFromKey(key);
              if (entry === null) return null;
              return (
                <li key={key}>
                  <StudioRailRow
                    current={key === day}
                    title={
                      key === today ? (
                        <T context="the journal entry for the current day">Today</T>
                      ) : key.startsWith(today.slice(0, 4)) ? (
                        rowDate.format(entry)
                      ) : (
                        rowDateWithYear.format(entry)
                      )
                    }
                    onClick={() => props.onOpenDay(key)}
                  />
                </li>
              );
            })}
          </ul>
        </>
      }
    >
      {path === null || date === null ? null : (
        <StudioDocument
          key={path}
          vault={vault}
          projectId={props.project.id}
          relativePath={path}
          titled={false}
          placeholder={
            day === today
              ? gt({
                  context: "placeholder on today's empty journal page",
                })`What is on your mind today?`
              : gt({
                  context: "placeholder on a past day's empty journal page",
                })`Nothing written this day.`
          }
          surface="page"
          autoFocus
          renderHeader={(frontmatter) => <JournalDayHeader date={date} frontmatter={frontmatter} />}
          renderActions={(frontmatter) => (
            <SharedTooltipTrigger
              label={gt`Start a piece from this entry: the agent interviews you, then drafts it`}
              side="bottom"
              render={
                <Button
                  size="compact"
                  variant="ghost"
                  disabled={props.extracting || frontmatter.body.trim().length === 0}
                  onClick={() => props.onExtract(path, frontmatter.body)}
                />
              }
            >
              <ArrowUpRightIcon />
              <T context="button that turns a journal entry into a piece of content">
                Extract into content
              </T>
            </SharedTooltipTrigger>
          )}
          onAgentPrompt={(prompt) => void handoff({ relativePath: path, prompt })}
        />
      )}
    </StudioSplit>
  );
}
