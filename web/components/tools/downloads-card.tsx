"use client";

import { DownloadIcon, ExternalLinkIcon, FileTextIcon, GlobeIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import type { Downloads } from "@/lib/ai/schemas";

export const downloadHref = (url: string) => `/api/source-file?url=${encodeURIComponent(url)}`;

export function DownloadsCard({ files }: { files: Downloads["files"] }) {
  if (files.length === 0) return null;
  return (
    <section aria-label="Files for you" className="hus-card hus-rise flex flex-col gap-1 p-3">
      <ul className="flex flex-col">
        {files.map((file) => {
          const Icon = file.kind ? FileTextIcon : GlobeIcon;
          return (
            <li key={file.url} className="flex flex-wrap items-center gap-3 rounded-2xl p-2">
              <span
                aria-hidden="true"
                className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-(--hus-accent-surface) text-(--hus-accent)"
              >
                <Icon className="size-5" />
              </span>
              <div className="min-w-40 flex-1">
                <h3 className="text-sm font-extrabold break-words">{file.title}</h3>
                <p className="text-xs text-(--ui-muted-foreground)">
                  {[file.kind, file.host].filter(Boolean).join(" · ")}
                </p>
                {file.note ? <p className="pt-0.5 text-sm break-words">{file.note}</p> : null}
              </div>
              {file.kind ? (
                <div className="flex items-center gap-1">
                  <Button data-variant="solid" render={<a href={file.href ?? downloadHref(file.url)} download />}>
                    <DownloadIcon aria-hidden="true" className="size-4" />
                    Download
                    <span className="sr-only"> {file.title}</span>
                  </Button>
                  {file.url ? (
                  <Button
                    data-variant="ghost"
                    render={<a href={file.url} target="_blank" rel="noreferrer" />}
                    aria-label={`Open ${file.title} on ${file.host}`}
                  >
                    <ExternalLinkIcon aria-hidden="true" className="size-4" />
                  </Button>
                  ) : null}
                </div>
              ) : (
                <Button render={<a href={file.url} target="_blank" rel="noreferrer" />}>
                  <ExternalLinkIcon aria-hidden="true" className="size-4" />
                  Open
                  <span className="sr-only">
                    {" "}
                    {file.title} on {file.host}
                  </span>
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="px-2 pb-1 text-xs text-(--ui-muted-foreground)">
        From the official sites, as they are today. Check you have the latest version before you send anything.
      </p>
    </section>
  );
}
