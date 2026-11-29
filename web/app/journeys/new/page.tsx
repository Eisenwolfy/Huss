import type { Metadata } from "next";
import { Suspense } from "react";
import { startJourney } from "@/app/actions/journeys";
import { loadTravelData } from "@/app/actions/travel";
import { TripWizard } from "@/components/onboarding/trip-wizard";
import { requireUser } from "@/lib/auth/dal";
import { getSavedTraveller, listJourneys } from "@/lib/journeys";
import { getTravelData } from "@/lib/visa/queries";

export const metadata: Metadata = { title: "New trip" };

export default function NewJourneyPage() {
  return (
    <Suspense
      fallback={<p className="p-6 text-sm text-(--ui-muted-foreground)">Getting things ready…</p>}
    >
      <Wizard />
    </Suspense>
  );
}

async function Wizard() {
  const user = await requireUser();
  const [saved, [latest]] = await Promise.all([getSavedTraveller(user.id), listJourneys(user.id)]);
  const profile = saved ?? (latest ? { passports: [latest.nationality] } : undefined);
  const data = profile ? await getTravelData(profile.passports) : undefined;

  return (
    <TripWizard
      action={startJourney}
      loadTravelData={loadTravelData}
      savedProfile={profile}
      savedData={data}
    />
  );
}
