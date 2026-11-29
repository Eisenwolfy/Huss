"use client";

import { BookOpenTextIcon, ChevronDownIcon, ExternalLinkIcon, GlobeIcon } from "lucide-react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import type { Source } from "@/lib/ai/schemas";
import type { HusUIMessage } from "@/lib/ai/tools";
import { countryName } from "@/lib/countries";

type Part = HusUIMessage["parts"][number];

export const READING_TOOLS = ["tool-searchVisaKnowledge", "tool-listVisaSources", "tool-readVisaSource", "tool-openSourceLink"] as const;
export const isReading = (part: Part) => (READING_TOOLS as readonly string[]).includes(part.type);

type How = "searched" | "read" | "opened";
type Entry = { source: Source; how: Set<How>; quotes: string[] };

const HOW_LABEL: Record<How, string> = { searched: "searched", read: "read in full", opened: "opened today" };

function hostOf(url: string | undefined) {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function formatDay(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function whoPublished(entries: readonly Entry[]) {
  const named = (entry: Entry) => {
    const host = hostOf(entry.source.url);
    const publisher = entry.source.publisher?.replace(/^www\./, "") ?? "";
    return publisher && publisher !== host ? publisher : "";
  };
  const namedHosts = new Set(entries.filter(named).map((entry) => hostOf(entry.source.url)));
  return [
    ...new Set(
      entries
        .map((entry) => named(entry) || (namedHosts.has(hostOf(entry.source.url)) ? "" : hostOf(entry.source.url)))
        .filter(Boolean),
    ),
  ];
}

function gather(parts: readonly Part[]) {
  const entries = new Map<string, Entry>();
  const notes: string[] = [];
  let pending = false;
  const add = (source: Source, how: How, quote?: string) => {
    const key = source.url || source.id;
    const entry = entries.get(key) ?? { source, how: new Set<How>(), quotes: [] };
    entry.how.add(how);
    if (quote && !entry.quotes.includes(quote) && entry.quotes.length < 2) entry.quotes.push(quote);
    entries.set(key, entry);
  };
  for (const part of parts) {
    if (!("state" in part)) continue;
    if (part.state !== "output-available") {
      if (part.state !== "output-error") pending = true;
      continue;
    }
    if (part.type === "tool-searchVisaKnowledge") {
      for (const source of part.output.sources) add(source, "searched", source.excerpt);
      const empty = part.output.results.filter((result) => !result.found).map((result) => countryName(result.destination));
      if (empty.length) notes.push(`Nothing on "${part.input?.query ?? "this"}" in the pages stored for ${empty.join(", ")}.`);
    } else if (part.type === "tool-readVisaSource") {
      for (const source of part.output.sources) add(source, "read");
    } else if (part.type === "tool-openSourceLink") {
      if (part.output.opened) for (const source of part.output.sources) add(source, "opened");
      else notes.push(`A link could not be opened${part.output.url ? ` (${hostOf(part.output.url)})` : ""}.`);
    } else if (part.type === "tool-listVisaSources") {
      for (const country of part.output.countries) {
        notes.push(
          country.pages.length
            ? `Huss stores ${country.pages.length} official ${country.pages.length === 1 ? "page" : "pages"} on ${countryName(country.destination)}.`
            : `Huss stores no official pages on ${countryName(country.destination)}.`,
        );
      }
    }
  }
  return { entries: [...entries.values()], notes: [...new Set(notes)], pending };
}

export function SourcesUsed({ parts }: { parts: readonly Part[] }) {
  const { entries, notes, pending } = gather(parts);
  if (entries.length === 0 && notes.length === 0) {
    return pending ? <Line>Reading the official pages…</Line> : null;
  }
  const publishers = whoPublished(entries);
  const summary =
    entries.length === 0
      ? "Searched the official pages: nothing more on that"
      : `${entries.length} official ${entries.length === 1 ? "page" : "pages"} read`;

  return (
    <Collapsible className="self-stretch rounded-2xl bg-(--ui-muted) text-sm">
      <CollapsibleTrigger
        data-variant="ghost"
        className="h-auto w-full justify-start gap-2 rounded-2xl px-3 py-2 text-start font-bold [--press:0px] [&[data-panel-open]>svg:last-child]:rotate-180"
      >
        <BookOpenTextIcon aria-hidden="true" className="size-4 shrink-0 text-(--hus-accent)" />
        <span className="min-w-0 flex-1">
          {summary}
          {pending ? <span className="font-normal text-(--ui-muted-foreground)"> · reading on…</span> : null}
          {publishers.length ? (
            <span className="block truncate text-xs font-normal text-(--ui-muted-foreground)">
              {publishers.slice(0, 3).join(" · ")}
              {publishers.length > 3 ? ` and ${publishers.length - 3} more` : ""}
            </span>
          ) : null}
        </span>
        <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 transition-transform" />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-3 px-3 pt-1 pb-3">
          {entries.length ? (
            <ol aria-label="Pages this answer rests on" className="flex flex-col gap-3">
              {entries.map((entry, index) => (
                <SourceItem key={entry.source.url || entry.source.id} entry={entry} number={index + 1} />
              ))}
            </ol>
          ) : null}
          {notes.map((note) => (
            <p key={note} className="text-xs text-(--ui-muted-foreground)">
              {note}
            </p>
          ))}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function SourceItem({ entry, number }: { entry: Entry; number: number }) {
  const { source, how, quotes } = entry;
  const host = hostOf(source.url);
  const live = how.has("opened") && !how.has("searched") && !how.has("read");
  return (
    <li className="flex gap-2.5 rounded-xl bg-(--ui-background) p-3">
      <span aria-hidden="true" className="mt-0.5 text-xs font-extrabold text-(--ui-muted-foreground)">
        {number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {source.url ? (
          <a href={source.url} target="_blank" rel="noreferrer" className="font-bold break-words text-(--hus-accent) underline underline-offset-2">
            {source.title}
            <ExternalLinkIcon aria-hidden="true" className="ms-1 inline size-3 align-baseline" />
          </a>
        ) : (
          <p className="font-bold break-words">{source.title}</p>
        )}
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-(--ui-muted-foreground)">
          <GlobeIcon aria-hidden="true" className="size-3 shrink-0" />
          {[source.publisher && source.publisher.replace(/^www\./, "") !== host ? source.publisher : "", host].filter(Boolean).join(" · ")}
          <span aria-hidden="true">·</span>
          {live
            ? "read live today, not checked by Huss"
            : source.checkedAt
              ? `stored copy checked ${formatDay(source.checkedAt)}`
              : "date not known"}
          {live ? null : (
            <>
              <span aria-hidden="true">·</span>
              {[...how].map((item) => HOW_LABEL[item]).join(", ")}
            </>
          )}
        </p>
        {quotes.map((quote) => (
          <blockquote key={quote} className="border-s-2 border-(--hus-accent) ps-2 text-xs break-words text-(--ui-foreground)">
            {quote}
          </blockquote>
        ))}
      </div>
    </li>
  );
}

function Line({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2 self-start rounded-2xl bg-(--ui-muted) px-3 py-1.5 text-sm font-bold">
      <BookOpenTextIcon aria-hidden="true" className="size-4 shrink-0 text-(--hus-accent)" />
      {children}
    </p>
  );
}
