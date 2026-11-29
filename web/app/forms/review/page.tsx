import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/shell/app-header";
import { requireUser } from "@/lib/auth/dal";
import { describeReach, languageName } from "@/lib/forms/labels";
import { destinationsOfPolicies } from "@/lib/forms/policies";
import { FORM_KIND_LABELS } from "@/lib/forms/schema";
import { listForms } from "@/lib/forms/store";

export const metadata: Metadata = { title: "Review forms" };

export default function ReviewFormsPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 pt-8 pb-24">
        <div>
          <h1 className="hus-display text-3xl">Forms to review</h1>
          <p className="text-(--ui-muted-foreground)">
            Drafts come from <code>npm run collect -- forms</code>. Nobody is guided through a form until you approve it here, and a form is
            only ever offered for the countries it says it is for. <code>npm run collect -- coverage</code> lists the countries that
            still have none.
          </p>
        </div>
        <Suspense fallback={<p className="text-sm text-(--ui-muted-foreground)">Looking for forms…</p>}>
          <Forms />
        </Suspense>
      </main>
    </>
  );
}

async function Forms() {
  await requireUser();
  if (process.env.NODE_ENV === "production") notFound();
  const forms = await listForms();
  if (forms.length === 0) return <p className="hus-card p-5 text-sm">No drafts yet. Run the forms stage of the collector first.</p>;
  const policies = await destinationsOfPolicies(forms.map((form) => form.file.policyId));
  const main = forms.filter((form) => !(form.state === "draft" && form.file.duplicateOf));
  const setAside = forms.filter((form) => form.state === "draft" && form.file.duplicateOf);

  return (
    <ul className="flex flex-col gap-2.5">
      {main.map(({ file, state }) => {
        const copies = setAside.filter((copy) => copy.file.duplicateOf === file.id && state === "draft");
        const outOfScope = file.kind === "long_stay";
        return (
          <li key={`${state}:${file.id}`} className="hus-card flex flex-col gap-2 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-40 flex-1">
                <h2 className="font-extrabold break-words">{file.title}</h2>
                <p className="text-sm font-bold">
                  {describeReach(file, policies.get(file.policyId) ?? [])} ·{" "}
                  <span className={outOfScope ? "text-(--ui-destructive)" : undefined}>{FORM_KIND_LABELS[file.kind]}</span>
                </p>
                <p className="text-sm text-(--ui-muted-foreground)">
                  {file.publishedBy || file.issuer}
                  {file.languages.length ? ` · ${file.languages.map(languageName).join(", ")}` : ""} · {file.fields.length} fields on {file.pages}{" "}
                  {file.pages === 1 ? "page" : "pages"} · {file.fillable ? "boxes from the file" : "boxes placed by the text"}
                  {file.copies.length ? ` · ${file.copies.length} other ${file.copies.length === 1 ? "copy" : "copies"}` : ""}
                </p>
              </div>
              {state === "draft" ? (
                <Link
                  href={`/forms/review/${file.id}`}
                  className="rounded-full bg-(--hus-accent) px-4 py-2 text-sm font-extrabold text-(--ui-primary-foreground)"
                >
                  Review draft
                </Link>
              ) : (
                <span className="rounded-full bg-(--hus-success-surface) px-3 py-1 text-xs font-extrabold text-(--hus-success)">
                  Approved {file.reviewedAt}
                </span>
              )}
            </div>
            {copies.length > 0 && (
              <ul aria-label={`Drafts set aside as copies of ${file.title}`} className="flex flex-col gap-1 border-s-2 border-(--hus-line) ps-3 text-sm">
                {copies.map((copy) => (
                  <li key={copy.file.id}>
                    Set aside as a copy:{" "}
                    <Link href={`/forms/review/${copy.file.id}`} className="font-bold text-(--hus-accent)">
                      {copy.file.sourceUrl.split("/").pop()}
                    </Link>
                    {copy.file.languages.length ? ` (${copy.file.languages.map(languageName).join(", ")})` : ""}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
      {setAside
        .filter((copy) => !main.some((form) => form.state === "draft" && form.file.id === copy.file.duplicateOf))
        .map(({ file }) => (
          <li key={`aside:${file.id}`} className="hus-card flex flex-wrap items-center gap-3 p-4">
            <p className="min-w-40 flex-1 text-sm">
              <span className="font-extrabold">{file.title}</span> is set aside as a copy of <code>{file.duplicateOf}</code>, which is no longer a
              draft.
            </p>
            <Link href={`/forms/review/${file.id}`} className="text-sm font-bold text-(--hus-accent)">
              Open
            </Link>
          </li>
        ))}
    </ul>
  );
}
