import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { approveForm, saveFormDraft } from "@/app/actions/forms";
import { FormLabeler } from "@/components/forms/form-labeler";
import { requireUser } from "@/lib/auth/dal";
import { policyDestinations } from "@/lib/forms/policies";
import { formFileUrl } from "@/lib/forms/registry";
import { readForm } from "@/lib/forms/store";

export const metadata: Metadata = { title: "Review a form" };

export default function ReviewFormPage({ params }: PageProps<"/forms/review/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-(--ui-muted-foreground)">Opening the draft…</p>}>
      <Draft params={params} />
    </Suspense>
  );
}

async function Draft({ params }: Pick<PageProps<"/forms/review/[id]">, "params">) {
  await requireUser();
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await params;
  const draft = await readForm(id, "draft");
  if (!draft) notFound();
  return (
    <FormLabeler
      file={draft.file}
      policyDestinations={await policyDestinations(draft.file.policyId)}
      documentUrl={`${formFileUrl(id)}?draft=1`}
      save={saveFormDraft}
      approve={approveForm}
    />
  );
}
