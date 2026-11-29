"use client";

import { FileTextIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import type { FormGuide } from "@/lib/ai/schemas";

export function FormGuideCard({
  guide,
  onOpen,
}: {
  guide: Pick<FormGuide, "title" | "issuer" | "fields">;
  onOpen?: () => void;
}) {
  return (
    <section
      aria-label={`Form guide: ${guide.title}`}
      className="hus-card hus-rise flex flex-wrap items-center gap-4 p-5"
    >
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-(--hus-accent-surface) text-(--hus-accent)"
      >
        <FileTextIcon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          {guide.title}
        </h3>
        <p className="text-sm text-(--ui-muted-foreground)">
          {guide.issuer} · {guide.fields.length} fields, explained one at a time
        </p>
      </div>
      {onOpen ? (
        <Button data-variant="solid" onClick={onOpen}>
          Open form guide
        </Button>
      ) : null}
    </section>
  );
}
