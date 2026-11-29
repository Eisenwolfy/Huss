"use client";

import { createContext, use, useMemo, type ReactNode } from "react";
import { BookOpenIcon, ExternalLinkIcon, ShieldAlertIcon } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import type { Source } from "@/lib/ai/schemas";

const SourcesContext = createContext<ReadonlyMap<string, Source>>(new Map());

export function SourcesProvider({
  sources,
  children,
}: {
  sources: readonly Source[];
  children: ReactNode;
}) {
  const inherited = use(SourcesContext);
  const known = useMemo(() => {
    const map = new Map(inherited);
    for (const source of sources) map.set(source.id, source);
    return map;
  }, [inherited, sources]);

  return <SourcesContext value={known}>{children}</SourcesContext>;
}

export function useVerifiedSources(ids: readonly (string | undefined)[] | undefined) {
  const known = use(SourcesContext);
  const seen = new Set<string>();
  return (ids ?? []).flatMap((id) => {
    const source = id ? known.get(id) : undefined;
    if (!source) return [];
    const page = source.title.trim().toLowerCase();
    if (seen.has(page)) return [];
    seen.add(page);
    return [source];
  });
}

export function SourceList({
  ids,
  context,
  quiet = false,
}: {
  ids: readonly (string | undefined)[] | undefined;
  context: string;
  quiet?: boolean;
}) {
  const sources = useVerifiedSources(ids);

  if (sources.length === 0) {
    if (quiet) return null;
    return (
      <p className="flex items-center gap-1.5 text-xs text-(--ui-muted-foreground)">
        <ShieldAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
        No verified source. Confirm with the authority before you act.
      </p>
    );
  }

  return (
    <ul aria-label={`Sources for ${context}`} className="flex min-w-0 flex-wrap gap-1.5">
      {sources.map((source) => (
        <li key={source.id} className="max-w-full min-w-0">
          <SourceChip source={source} context={context} />
        </li>
      ))}
    </ul>
  );
}

function SourceChip({ source, context }: { source: Source; context: string }) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Source for ${context}: ${source.title}`}
        className="h-auto max-w-full min-w-0 gap-1.5 rounded-full px-2.5 py-1 text-xs [--press:2px]"
      >
        <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 text-(--hus-accent)" />
        <span className="truncate">{source.title}</span>
      </PopoverTrigger>
      <PopoverContent
        sideOffset={6}
        align="start"
        className="flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-2xl border-2 border-(--hus-line) bg-(--ui-background) p-4 text-sm"
      >
        <PopoverTitle className="font-semibold">{source.title}</PopoverTitle>
        {source.publisher ? (
          <p className="text-xs text-(--ui-muted-foreground)">{source.publisher}</p>
        ) : null}
        {source.excerpt ? (
          <blockquote className="border-s-2 border-(--hus-accent) ps-3 text-(--ui-foreground)">
            {source.excerpt}
          </blockquote>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-(--ui-muted-foreground)">
          {source.checkedAt ? <span>Checked {formatDate(source.checkedAt)}</span> : <span />}
          {source.url ? (
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-(--hus-accent) underline underline-offset-2"
            >
              Open the original
              <ExternalLinkIcon aria-hidden="true" className="size-3" />
            </a>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
