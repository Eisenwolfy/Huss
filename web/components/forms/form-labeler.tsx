"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, CheckIcon, ChevronDownIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Listbox, ListboxItem, ListboxItemIndicator } from "@ui-sdk/react/listbox";
import { NumberInput, NumberInputControl, NumberInputGroup } from "@ui-sdk/react/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { Textarea } from "@ui-sdk/react/textarea";
import type { FormReviewState } from "@/app/actions/forms";
import { DocumentViewer } from "@/components/document/document-viewer";
import type { Box, FormField } from "@/lib/ai/schemas";
import { countryName } from "@/lib/countries";
import { languageName } from "@/lib/forms/labels";
import { FORM_KINDS, FORM_KIND_LABELS, type FormFile, type FormKind } from "@/lib/forms/schema";

const SIDES: { key: keyof Box; label: string }[] = [
  { key: "x", label: "Left" },
  { key: "y", label: "Top" },
  { key: "width", label: "Width" },
  { key: "height", label: "Height" },
];
const percent = (value: number) => Math.round(value * 1000) / 10;

const KIND_ITEMS = FORM_KINDS.map((kind) => ({ value: kind, label: FORM_KIND_LABELS[kind] }));

export function FormLabeler({
  file,
  policyDestinations,
  documentUrl,
  save,
  approve,
}: {
  file: FormFile;
  policyDestinations: string[];
  documentUrl: string;
  save: (file: FormFile) => Promise<FormReviewState>;
  approve: (file: FormFile) => Promise<FormReviewState>;
}) {
  const [title, setTitle] = useState(file.title);
  const [issuer, setIssuer] = useState(file.issuer);
  const [kind, setKind] = useState<FormKind>(file.kind);
  const [destinations, setDestinations] = useState<string[]>(file.destinations);
  const [generic, setGeneric] = useState(file.generic);
  const [languages, setLanguages] = useState(file.languages.join(", "));
  const [publishedBy, setPublishedBy] = useState(file.publishedBy);
  const [copyOf, setCopyOf] = useState(file.duplicateOf);
  const [fields, setFields] = useState<FormField[]>(file.fields);
  const [selected, setSelected] = useState<string | null>(file.fields[0]?.id ?? null);
  const [page, setPage] = useState(file.fields[0]?.page ?? 1);
  const [state, setState] = useState<FormReviewState>({});
  const [busy, start] = useTransition();

  const current = fields.find((field) => field.id === selected);
  const index = current ? fields.indexOf(current) : -1;
  const several = policyDestinations.length !== 1;
  const unscoped = several && !generic && destinations.length === 0;
  const edited: FormFile = {
    ...file,
    title,
    issuer,
    fields,
    kind,
    destinations: generic ? [] : destinations,
    generic,
    languages: languages.split(/[\s,;]+/).map((code) => code.trim().toLowerCase()).filter((code) => /^[a-z]{2,3}$/.test(code)),
    publishedBy,
    duplicateOf: copyOf,
  };
  const blocked = copyOf
    ? "Set aside as a copy: it cannot be approved."
    : unscoped
      ? "Say which countries it is for, or that it is the common form."
      : fields.length === 0
        ? "It has no fields."
        : "";

  const change = (id: string, part: Partial<FormField>) =>
    setFields((all) => all.map((field) => (field.id === id ? { ...field, ...part } : field)));
  const select = (id: string | null) => {
    setSelected(id);
    const field = fields.find((item) => item.id === id);
    if (field) setPage(field.page);
  };

  function add() {
    const id = `added-${Date.now().toString(36)}`;
    const field: FormField = {
      id,
      label: "New field",
      page,
      box: { x: 0.3, y: 0.45, width: 0.4, height: 0.03 },
      instruction: "",
      sourceIds: ["form"],
    };
    setFields((all) => [...all.slice(0, index + 1), field, ...all.slice(index + 1)]);
    setSelected(id);
  }

  function remove() {
    if (!current) return;
    const next = fields[index + 1] ?? fields[index - 1];
    setFields((all) => all.filter((field) => field.id !== current.id));
    select(next?.id ?? null);
  }

  function shift(by: -1 | 1) {
    const to = index + by;
    if (!current || to < 0 || to >= fields.length) return;
    setFields((all) => {
      const next = [...all];
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });
  }

  const run = (action: (file: FormFile) => Promise<FormReviewState>) =>
    start(async () => setState(await action(edited).catch(() => ({ error: "That did not save. Try again." }))));

  if (state.saved === "approved") {
    return (
      <main className="mx-auto flex max-w-xl flex-col items-start gap-4 px-5 pt-16">
        <h1 className="hus-display text-3xl">Approved</h1>
        <p>
          “{title}” is now one of the forms Huss can open. It was written to <code>data/forms/{file.id}.json</code> with
          its PDF: commit both.
        </p>
        <Button data-variant="solid" render={<Link href="/forms/review" />}>
          Back to the list
        </Button>
      </main>
    );
  }

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b-2 border-(--hus-line) px-3 py-2">
        <Button data-variant="ghost" aria-label="Back to the list of forms" render={<Link href="/forms/review" />}>
          <ArrowLeftIcon aria-hidden="true" className="size-5" />
        </Button>
        <div className="min-w-40 flex-1">
          <h1 className="font-extrabold break-words">{title}</h1>
          <p className="text-xs text-(--ui-muted-foreground)">
            Drafted by {file.draftedBy} on {file.draftedAt} ·{" "}
            {file.fillable ? "boxes come from the file's own fields" : "boxes were placed by the text: check each one"}
            {file.converted ? " · converted from a Word file" : ""} ·{" "}
            <a href={file.sourceUrl} target="_blank" rel="noreferrer" className="font-bold text-(--hus-accent)">
              the official file
            </a>
          </p>
        </div>
        <p role="status" className={`text-sm ${state.error ? "text-(--ui-destructive)" : "text-(--ui-muted-foreground)"}`}>
          {state.error ?? (state.saved === "draft" ? "Draft saved." : "")}
        </p>
        <Button disabled={busy} focusableWhenDisabled onClick={() => run(save)}>
          Save draft
        </Button>
        <Button
          data-variant="solid"
          disabled={busy || blocked !== ""}
          focusableWhenDisabled
          aria-describedby={blocked ? "approve-blocked" : undefined}
          onClick={() => run(approve)}
        >
          Approve form
        </Button>
      </header>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <DocumentViewer
          url={documentUrl}
          title={title}
          page={page}
          onPageChange={setPage}
          highlights={fields.map((field, position) => ({
            id: field.id,
            page: field.page,
            box: field.box,
            number: position + 1,
            state: field.id === selected ? "active" : "todo",
          }))}
          onSelectHighlight={select}
          onMoveHighlight={(id, box) => change(id, { box })}
        />

        <aside aria-label="Fields" className="flex min-h-0 flex-col gap-4 overflow-y-auto border-s-2 border-(--hus-line) p-4">
          <div className="grid gap-3">
            <Field>
              <FieldLabel className="text-sm font-bold">Form title</FieldLabel>
              <Input value={title} onValueChange={setTitle} />
            </Field>
            <Field>
              <FieldLabel className="text-sm font-bold">Issued by</FieldLabel>
              <Input value={issuer} onValueChange={setIssuer} />
            </Field>
          </div>

          <section aria-label="What this form is" className="grid gap-3 rounded-2xl bg-(--ui-muted) p-3">
            <h2 className="font-extrabold">What this form is</h2>
            {copyOf && (
              <div role="group" aria-label="Set aside as a copy" className="grid gap-2 text-sm">
                <p>
                  Set aside as a copy of{" "}
                  <Link href={`/forms/review/${copyOf}`} className="font-bold text-(--hus-accent)">
                    {copyOf}
                  </Link>
                  : the same file, or the same title and fields. Only that one needs a review.
                </p>
                <Button onClick={() => setCopyOf(undefined)}>It is a different form: keep it</Button>
              </div>
            )}
            <Field>
              <FieldLabel className="text-sm font-bold">Kind of form</FieldLabel>
              <Select items={KIND_ITEMS} value={kind} onValueChange={(value) => value && setKind(value as FormKind)}>
                <SelectTrigger>
                  <SelectValue />
                  <ChevronDownIcon aria-hidden="true" className="size-4" />
                </SelectTrigger>
                <SelectContent>
                  {KIND_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {kind === "long_stay" && (
              <p className="text-sm text-(--ui-destructive)">Huss covers short visits. Approve this only if travellers should be offered it.</p>
            )}

            {several ? (
              <div role="group" aria-label="Countries" className="grid gap-2">
                <p className="text-sm font-bold">Countries it is for</p>
                <label data-slot="label" className="flex items-center gap-2.5 text-sm">
                  <Checkbox checked={generic} onCheckedChange={(checked) => setGeneric(checked === true)}>
                    <CheckboxIndicator>
                      <CheckIcon aria-hidden="true" />
                    </CheckboxIndicator>
                  </Checkbox>
                  The common form of {file.policyId}: no one country&apos;s own
                </label>
                {generic ? (
                  <p className="text-sm text-(--ui-muted-foreground)">
                    Travellers are told it is the common form and that a country&apos;s consulates may use their own layout. It is not offered
                    for a country that has its own approved form of this kind.
                  </p>
                ) : (
                  <>
                    <Listbox
                      multiple
                      aria-label="Countries this form is for"
                      value={destinations}
                      onValueChange={(value) => setDestinations([...value].map(String).sort())}
                      className="max-h-44 shrink-0 overflow-y-auto bg-(--ui-background)"
                    >
                      {policyDestinations.map((code) => (
                        <ListboxItem key={code} value={code} className="flex gap-2 text-sm">
                          <span className="min-w-0 flex-1 truncate">{countryName(code)}</span>
                          <ListboxItemIndicator>
                            <CheckIcon aria-hidden="true" className="size-4" />
                          </ListboxItemIndicator>
                        </ListboxItem>
                      ))}
                    </Listbox>
                    <p className="text-sm text-(--ui-muted-foreground)">
                      {destinations.length ? `Offered only for ${destinations.map(countryName).join(", ")}.` : "Choose the countries whose own form this is."}
                    </p>
                  </>
                )}
              </div>
            ) : (
              <p className="text-sm">
                <span className="font-bold">Country:</span> {countryName(policyDestinations[0])}
              </p>
            )}

            {file.servesResidents.length > 0 && (
              <p className="text-sm">
                <span className="font-bold">Whose edition:</span> the mission that takes applications from people living in{" "}
                {file.servesResidents.map(countryName).join(", ")}. Travellers who live there are offered it in place of the country&apos;s
                general form; nobody else is. Check that it really is that mission&apos;s own edition.
              </p>
            )}

            <Field>
              <FieldLabel className="text-sm font-bold">Published by</FieldLabel>
              <Input value={publishedBy} onValueChange={setPublishedBy} />
            </Field>
            <Field>
              <FieldLabel className="text-sm font-bold">Languages, as codes</FieldLabel>
              <Input value={languages} onValueChange={setLanguages} placeholder="en, ru" />
            </Field>
            {edited.languages.length > 0 && <p className="text-xs text-(--ui-muted-foreground)">{edited.languages.map(languageName).join(", ")}</p>}

            {file.copies.length > 0 && (
              <div className="grid gap-1 text-sm">
                <p className="font-bold">Other copies of this form</p>
                <ul aria-label="Other copies of this form" className="grid gap-1">
                  {file.copies.map((copy) => (
                    <li key={copy.url} className="break-all">
                      <a href={copy.url} target="_blank" rel="noreferrer" className="font-bold text-(--hus-accent)">
                        {copy.url.split("/").pop()}
                      </a>{" "}
                      <span className="text-(--ui-muted-foreground)">
                        {copy.same === "file" ? "the same file" : "another edition"}
                        {copy.languages.length ? `, ${copy.languages.map(languageName).join(" and ")}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {file.notes.length > 0 && (
              <ul aria-label="Notes from the collector" className="grid list-disc gap-1 ps-4 text-sm text-(--ui-muted-foreground)">
                {file.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
            {blocked && (
              <p id="approve-blocked" className="text-sm font-bold">
                Not ready to approve. {blocked}
              </p>
            )}
          </section>

          <div className="flex items-center justify-between gap-2">
            <h2 className="font-extrabold">
              {fields.length} {fields.length === 1 ? "field" : "fields"}
            </h2>
            <Button onClick={add}>
              <PlusIcon aria-hidden="true" className="size-4" />
              Add a field on page {page}
            </Button>
          </div>
          <Listbox
            aria-label="Fields of the form"
            activation="manual"
            value={selected}
            onValueChange={(id) => select(typeof id === "string" ? id : null)}
            className="max-h-56 shrink-0 overflow-y-auto"
          >
            {fields.map((field, position) => (
              <ListboxItem key={field.id} value={field.id} className="flex gap-2 text-sm">
                <span className="w-6 shrink-0 text-end text-(--ui-muted-foreground) tabular-nums">{position + 1}</span>
                <span className="min-w-0 flex-1 truncate">{field.label || "(no name)"}</span>
                <span className="shrink-0 text-xs text-(--ui-muted-foreground)">p. {field.page}</span>
              </ListboxItem>
            ))}
          </Listbox>

          {current ? (
            <section key={current.id} aria-label={`Field ${index + 1}`} className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="flex-1 font-extrabold">Field {index + 1}</h3>
                <Button aria-label="Move this field earlier" disabled={index === 0} focusableWhenDisabled onClick={() => shift(-1)}>
                  <ArrowUpIcon aria-hidden="true" className="size-4" />
                </Button>
                <Button
                  aria-label="Move this field later"
                  disabled={index === fields.length - 1}
                  focusableWhenDisabled
                  onClick={() => shift(1)}
                >
                  <ArrowDownIcon aria-hidden="true" className="size-4" />
                </Button>
                <Button aria-label="Delete this field" onClick={remove}>
                  <Trash2Icon aria-hidden="true" className="size-4" />
                </Button>
              </div>
              <Field>
                <FieldLabel className="text-sm font-bold">Name of the field</FieldLabel>
                <Input value={current.label} onValueChange={(label) => change(current.id, { label })} />
              </Field>
              <Field>
                <FieldLabel className="text-sm font-bold">What to tell the applicant</FieldLabel>
                <Textarea rows={3} value={current.instruction} onValueChange={(instruction) => change(current.id, { instruction })} />
              </Field>
              <Field>
                <FieldLabel className="text-sm font-bold">Example answer</FieldLabel>
                <Input value={current.example ?? ""} onValueChange={(example) => change(current.id, { example: example || undefined })} />
              </Field>
              <Field>
                <FieldLabel className="text-sm font-bold">Tips, one on each line</FieldLabel>
                <Textarea
                  rows={2}
                  value={(current.tips ?? []).join("\n")}
                  onValueChange={(text) => {
                    const tips = text.split("\n");
                    change(current.id, { tips: tips.some((tip) => tip.trim()) ? tips : undefined });
                  }}
                />
              </Field>
              <div role="group" aria-label="Where the box is, in percent of the page" className="grid grid-cols-5 gap-2">
                <Field>
                  <FieldLabel className="text-xs font-bold">Page</FieldLabel>
                  <NumberInput
                    min={1}
                    max={file.pages}
                    value={current.page}
                    onValueChange={(value) => {
                      if (value === null) return;
                      change(current.id, { page: value });
                      setPage(value);
                    }}
                  >
                    <NumberInputGroup>
                      <NumberInputControl className="w-full" />
                    </NumberInputGroup>
                  </NumberInput>
                </Field>
                {SIDES.map(({ key, label }) => (
                  <Field key={key}>
                    <FieldLabel className="text-xs font-bold">{label}</FieldLabel>
                    <NumberInput
                      min={key === "width" || key === "height" ? 0.5 : 0}
                      max={100}
                      step={0.1}
                      value={percent(current.box[key])}
                      onValueChange={(value) => value !== null && change(current.id, { box: { ...current.box, [key]: Math.min(1, Math.max(0, value / 100)) } })}
                    >
                      <NumberInputGroup>
                      <NumberInputControl className="w-full" />
                    </NumberInputGroup>
                    </NumberInput>
                  </Field>
                ))}
              </div>
              <p className="text-xs text-(--ui-muted-foreground)">
                Drag the highlighted box on the page to move it, or its corner to resize it. The numbers are the same box.
              </p>
            </section>
          ) : (
            <p className="text-sm text-(--ui-muted-foreground)">Choose a field in the list, or a box on the page.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
