"use client";

import { TripWizard } from "@/components/onboarding/trip-wizard";
import { mockTravelDataFor } from "./data";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function MockTripWizard() {
  return (
    <TripWizard
      exitHref="/mock"
      loadTravelData={async (passports) => {
        await wait(300);
        return mockTravelDataFor(passports);
      }}
      action={async () => {
        await wait(600);
        return { error: "This is the mock page, so no trip was created." };
      }}
    />
  );
}
