"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/dal";
import { getSavedTraveller, saveTraveller } from "@/lib/journeys";
import { heldDocumentInput, travellerProfileSchema, withFacts, type TravellerProfile } from "@/lib/visa/profile";
import { isPassportCode } from "@/lib/countries";

export type ProfileSaved = { ok: true } | { ok: false; error: string };

export async function saveProfile(input: TravellerProfile): Promise<ProfileSaved> {
  const user = await requireUser();
  const parsed = travellerProfileSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Something in the profile isn't a real country or date. Check it and save again." };
  }
  await saveTraveller(user.id, parsed.data);
  refresh();
  return { ok: true };
}

const expiry = z.discriminatedUnion("fact", [
  z.object({ fact: z.literal("passport_expiry"), passport: z.string().refine(isPassportCode), date: z.iso.date() }),
  z.object({
    fact: z.literal("document_expiry"),
    issuer: heldDocumentInput.shape.issuer,
    kind: heldDocumentInput.shape.kind,
    date: z.iso.date(),
  }),
]);
export type ExpiryFact = z.infer<typeof expiry>;

export async function rememberExpiry(input: ExpiryFact): Promise<boolean> {
  const user = await requireUser();
  const parsed = expiry.safeParse(input);
  const profile = await getSavedTraveller(user.id);
  if (!parsed.success || !profile) return false;
  const fact = parsed.data;
  const next = travellerProfileSchema.safeParse(
    withFacts(
      profile,
      fact.fact === "passport_expiry"
        ? { passports: [{ nationality: fact.passport, validUntil: fact.date }] }
        : { documents: [{ issuer: fact.issuer, kind: fact.kind, validUntil: fact.date }] },
    ),
  );
  if (!next.success) return false;
  await saveTraveller(user.id, next.data);
  return true;
}
