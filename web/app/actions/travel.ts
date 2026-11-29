"use server";

import { getCurrentUser } from "@/lib/auth/dal";
import { travellerProfileSchema } from "@/lib/visa/profile";
import { getTravelData } from "@/lib/visa/queries";
import type { TravelData } from "@/lib/visa/types";

export async function loadTravelData(passports: string[]): Promise<TravelData | null> {
  const user = await getCurrentUser();
  const parsed = travellerProfileSchema.shape.passports.safeParse(passports);
  if (!user || !parsed.success) return null;
  return getTravelData(parsed.data);
}
