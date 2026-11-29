"use client";

import { useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  LockIcon,
  MailIcon,
  PencilIcon,
} from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import { SourceList } from "@/components/sources/sources";

export type EmailDraftView = {
  to?: string;
  subject?: string;
  body?: string;
  purpose?: string;
  sourceIds?: readonly (string | undefined)[];
};

const BLANK = /\[[^\[\]\n]{1,80}\]/g;

export function blanksIn(...texts: string[]) {
  return [...new Set(texts.flatMap((text) => text.match(BLANK) ?? []))];
}

function fillIn(text: string, fills: Record<string, string>) {
  return text.replace(BLANK, (blank) => fills[blank]?.trim() || blank);
}

export function mailLinks(email: { to: string; subject: string; body: string }) {
  const to = encodeURIComponent(email.to);
  const subject = encodeURIComponent(email.subject);
  const body = encodeURIComponent(email.body.replace(/\r?\n/g, "\r\n"));
  return {
    gmail: `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${subject}&body=${body}`,
    mailApp: `mailto:${to}?subject=${subject}&body=${body}`,
  };
}

export function EmailDraftCard({
  draft,
  streaming = false,
  onSent,
}: {
  draft: EmailDraftView;
  streaming?: boolean;
  onSent?: (email: { to: string; subject: string }) => void;
}) {
  const [edits, setEdits] = useState<{ to: string; subject: string; body: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [fills, setFills] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const [toldGuide, setToldGuide] = useState(false);

  const base = {
    to: edits?.to ?? draft.to ?? "",
    subject: edits?.subject ?? draft.subject ?? "",
    body: edits?.body ?? draft.body ?? "",
  };
  const blanks = blanksIn(base.subject, base.body);
  const left = blanks.filter((blank) => !fills[blank]?.trim()).length;
  const email = {
    to: base.to.trim(),
    subject: fillIn(base.subject, fills),
    body: fillIn(base.body, fills),
  };
  const links = mailLinks(email);

  const edit = (change: Partial<typeof base>) => {
    setEdits({ ...base, ...change });
    setCopied(false);
  };

  async function copy() {
    const head = email.to ? `To: ${email.to}\n` : "";
    await navigator.clipboard.writeText(`${head}Subject: ${email.subject}\n\n${email.body}`);
    setCopied(true);
  }

  return (
    <section
      aria-label={`Email draft${email.to ? ` to ${email.to}` : ""}`}
      className="hus-rise overflow-hidden rounded-[1.25rem] border-2 border-(--hus-line) bg-(--ui-background)"
    >
      <div className="flex items-start gap-2.5 bg-(--hus-accent-surface) px-5 py-3.5 text-sm">
        <MailIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-(--hus-accent)" />
        <div>
          <h3 className="font-extrabold">
            {streaming ? "Writing a draft for you…" : "A draft for you to send"}
          </h3>
          <p className="flex flex-wrap items-center gap-x-1.5 text-(--ui-muted-foreground)">
            <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
            Huss can&apos;t send email or see your mailbox. You send it from your own.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-5 p-5">
        {editing ? (
          <div className="flex flex-col gap-3">
            <Field>
              <FieldLabel>To</FieldLabel>
              <Input
                type="email"
                value={base.to}
                onValueChange={(to) => edit({ to })}
                placeholder="name@example.org"
                autoComplete="off"
              />
            </Field>
            <Field>
              <FieldLabel>Subject</FieldLabel>
              <Input value={base.subject} onValueChange={(subject) => edit({ subject })} maxLength={200} />
            </Field>
            <Field>
              <FieldLabel>Email text</FieldLabel>
              <Textarea
                autoResize
                value={base.body}
                onValueChange={(body) => edit({ body })}
                maxLength={4000}
                className="max-h-96 min-h-40"
              />
            </Field>
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <dt className="text-(--ui-muted-foreground)">To</dt>
              <dd className="font-medium wrap-anywhere">
                {email.to || (
                  <span className="font-normal text-(--ui-muted-foreground)">
                    {streaming ? "…" : "Add the address yourself. I don't have a confirmed one."}
                  </span>
                )}
              </dd>
              <dt className="text-(--ui-muted-foreground)">Subject</dt>
              <dd className="font-medium wrap-anywhere">
                <WithBlanks text={base.subject} fills={fills} />
              </dd>
            </dl>
            <div className="max-h-96 overflow-y-auto rounded-2xl bg-(--ui-muted) p-4 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
              <WithBlanks text={base.body} fills={fills} />
            </div>
          </>
        )}

        {blanks.length > 0 && !streaming && !editing ? (
          <fieldset className="flex flex-col gap-3 rounded-2xl border-2 border-dashed border-(--hus-sun) p-4">
            <legend className="px-1.5 text-sm font-extrabold">
              Fill in the blanks
              <span className="ms-2 font-bold text-(--ui-muted-foreground)">
                {left === 0 ? "all done" : `${left} left`}
              </span>
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {blanks.map((blank) => (
                <Field key={blank}>
                  <FieldLabel className="text-sm first-letter:uppercase">
                    {blank.slice(1, -1)}
                  </FieldLabel>
                  <Input
                    value={fills[blank] ?? ""}
                    onValueChange={(value) => {
                      setFills((current) => ({ ...current, [blank]: value }));
                      setCopied(false);
                    }}
                    maxLength={200}
                    autoComplete="off"
                  />
                </Field>
              ))}
            </div>
            <p className="text-xs text-(--ui-muted-foreground)">
              What you type stays on this page until you open or copy the email.
            </p>
          </fieldset>
        ) : null}

        {draft.purpose ? (
          <div className="flex flex-col gap-2 text-sm">
            <h4 className="font-extrabold">Why send this</h4>
            <p>{draft.purpose}</p>
            {!streaming ? <SourceList ids={draft.sourceIds} context="this email" /> : null}
          </div>
        ) : null}

        {!streaming ? (
          <div className="flex flex-col gap-3 border-t border-(--ui-border) pt-5">
            <div className="flex flex-wrap items-center gap-2">
              {editing ? (
                <Button data-variant="solid" onClick={() => setEditing(false)}>
                  <CheckIcon aria-hidden="true" className="size-4" />
                  Done editing
                </Button>
              ) : (
                <>
                  <Button
                    data-variant="solid"
                    render={<a href={links.gmail} target="_blank" rel="noreferrer" />}
                  >
                    <ExternalLinkIcon aria-hidden="true" className="size-4" />
                    Open in Gmail
                  </Button>
                  <Button render={<a href={links.mailApp} />}>
                    <MailIcon aria-hidden="true" className="size-4" />
                    Other mail app
                  </Button>
                  <Button onClick={copy}>
                    <CopyIcon aria-hidden="true" className="size-4" />
                    {copied ? "Copied" : "Copy"}
                  </Button>
                  <Button data-variant="ghost" onClick={() => setEditing(true)}>
                    <PencilIcon aria-hidden="true" className="size-4" />
                    Edit
                  </Button>
                </>
              )}
            </div>
            <p role="status" className="text-xs text-(--ui-muted-foreground)">
              {editing
                ? "Change anything you like. It's your email."
                : left > 0
                  ? `${left} ${left === 1 ? "blank is" : "blanks are"} still in [brackets]. Fill ${left === 1 ? "it" : "them"} in here or in your mail app before you send.`
                  : "It opens as a new message in your mail app. Read it once more there, then send."}
            </p>
            {onSent && !editing ? (
              <div className="flex flex-wrap items-center gap-3">
                {toldGuide ? (
                  <p className="flex items-center gap-1.5 text-sm font-bold text-(--hus-success)">
                    <CheckIcon aria-hidden="true" className="size-4" strokeWidth={3} />
                    Told Huss you sent it.
                  </p>
                ) : (
                  <Button
                    data-variant="ghost"
                    onClick={() => {
                      setToldGuide(true);
                      onSent({ to: email.to, subject: email.subject });
                    }}
                  >
                    <CheckIcon aria-hidden="true" className="size-4" />
                    I&apos;ve sent it
                  </Button>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function WithBlanks({ text, fills }: { text: string; fills: Record<string, string> }) {
  if (!text) return "…";
  const pieces: React.ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(BLANK)) {
    const blank = match[0];
    const value = fills[blank]?.trim();
    pieces.push(text.slice(from, match.index));
    pieces.push(
      <mark
        key={match.index}
        className={`rounded-md px-0.5 font-bold ${
          value
            ? "bg-(--hus-success-surface) text-(--hus-success)"
            : "bg-(--hus-warning-surface) text-(--hus-warning)"
        }`}
      >
        {value || blank}
      </mark>,
    );
    from = match.index + blank.length;
  }
  pieces.push(text.slice(from));
  return <>{pieces}</>;
}
