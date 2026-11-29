import type { Metadata } from "next";
import { MockTripWizard } from "@/components/mock/trip-wizard";

export const metadata: Metadata = { title: "Trip setup mockup" };

export default function MockNewTripPage() {
  return <MockTripWizard />;
}
