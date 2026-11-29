"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth/dal";
import { isCountryCode } from "@/lib/countries";
import { createJourney, deleteJourney, setTaskProgress } from "@/lib/journeys";
import { travellerProfileSchema } from "@/lib/visa/profile";
import { getCoveredDestinations } from "@/lib/visa/queries";

const countryCode = z.string().refine(isCountryCode);

const journeyInput = z
  .object({
    traveller: travellerProfileSchema,
    destinations: z.array(countryCode).min(1).max(5),
  })
  .refine((input) => !input.destinations.some((code) => input.traveller.passports.includes(code)));

function parseJson(value: FormDataEntryValue | null): unknown {
  try {
    return typeof value === "string" ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

export type JourneyFormState = { error?: string };

export async function startJourney(
  _previous: JourneyFormState,
  formData: FormData,
): Promise<JourneyFormState> {
  const user = await requireUser();

  const parsed = journeyInput.safeParse({
    traveller: parseJson(formData.get("traveller")),
    destinations: [...new Set(formData.getAll("destinations"))],
  });
  if (!parsed.success) {
    return {
      error: "Choose your passport and between one and five destinations.",
    };
  }

  const covered = new Set(await getCoveredDestinations());
  if (!parsed.data.destinations.every((code) => covered.has(code))) {
    return { error: "One of those countries isn't in our data yet. Remove it and try again." };
  }

  const journey = await createJourney(user.id, parsed.data);
  redirect(`/journeys/${journey.id}`);
}

export async function removeJourney(id: string) {
  const user = await requireUser();
  if (typeof id !== "string" || !(await deleteJourney(user.id, id))) {
    throw new Error("Trip not found");
  }
  refresh();
}

const tick = z.object({
  journeyId: z.string().min(1).max(64),
  key: z.string().min(1).max(160),
  done: z.object({ title: z.string().min(1).max(300), value: z.string().max(40).optional() }).nullable(),
});

export async function tickTask(input: z.infer<typeof tick>) {
  const user = await requireUser();
  const parsed = tick.safeParse(input);
  if (!parsed.success || !(await setTaskProgress(user.id, parsed.data.journeyId, parsed.data.key, parsed.data.done))) {
    throw new Error("Trip not found");
  }
}
