import "server-only";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { tripProgressSchema, type TripProgress } from "@/lib/ai/schemas";
import { latestPlan, nextThing, planProgress } from "@/lib/ai/plan-view";
import { readTravellerProfile, type TravellerProfile } from "@/lib/visa/profile";

export function listJourneys(userId: string) {
  return prisma.journey.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      nationality: true,
      destinations: true,
      updatedAt: true,
    },
  });
}

export async function listTrips(userId: string) {
  const journeys = await prisma.journey.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    select: { id: true, nationality: true, traveller: true, destinations: true, updatedAt: true, messages: true, progress: true },
  });
  return journeys.map(({ messages, progress, traveller, ...journey }) => {
    const plan = latestPlan(messages);
    const ticked = tripProgressSchema.safeParse(progress).data ?? {};
    return {
      ...journey,
      passports: travellerOf({ nationality: journey.nationality, traveller }).passports,
      plan: plan && { ...planProgress(plan, ticked), applyBy: plan.deadline?.date, next: nextThing(plan, ticked) },
    };
  });
}

export function getJourney(userId: string, id: string) {
  return prisma.journey.findFirst({
    where: { id, userId },
    select: {
      id: true,
      nationality: true,
      traveller: true,
      destinations: true,
      messages: true,
      progress: true,
    },
  });
}

export function travellerOf(journey: { nationality: string; traveller: unknown }): TravellerProfile {
  return readTravellerProfile(journey.traveller) ?? { passports: [journey.nationality] };
}

export function createJourney(
  userId: string,
  data: { traveller: TravellerProfile; destinations: string[] },
) {
  const traveller = data.traveller as Prisma.InputJsonValue;
  const nationality = data.traveller.passports[0];
  return prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { nationality, traveller } });
    return tx.journey.create({
      data: { userId, nationality, traveller, destinations: data.destinations },
      select: { id: true },
    });
  });
}

export async function getSavedTraveller(userId: string): Promise<TravellerProfile | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { nationality: true, traveller: true },
  });
  return readTravellerProfile(user?.traveller) ?? (user?.nationality ? { passports: [user.nationality] } : null);
}

export async function currentTraveller(
  userId: string,
  journey: { nationality: string; traveller: unknown },
): Promise<TravellerProfile> {
  const then = travellerOf(journey);
  const saved = await getSavedTraveller(userId);
  return saved ? { ...saved, entryBy: then.entryBy } : then;
}

export async function rememberTraveller(userId: string, id: string, profile: TravellerProfile) {
  await prisma.journey.updateMany({ where: { id, userId }, data: { traveller: profile as Prisma.InputJsonValue } });
}

export async function saveTraveller(userId: string, profile: TravellerProfile) {
  const kept = { ...profile };
  delete kept.entryBy;
  await prisma.user.update({
    where: { id: userId },
    data: { nationality: kept.passports[0], traveller: kept as Prisma.InputJsonValue },
  });
}

export async function deleteJourney(userId: string, id: string) {
  const { count } = await prisma.journey.deleteMany({ where: { id, userId } });
  return count > 0;
}

export async function saveJourneyMessages(
  userId: string,
  id: string,
  messages: unknown[],
) {
  await prisma.journey.updateMany({
    where: { id, userId },
    data: { messages: messages as Prisma.InputJsonValue },
  });
}

export const progressOf = (journey: { progress: unknown }): TripProgress => tripProgressSchema.safeParse(journey.progress).data ?? {};

export async function setTaskProgress(userId: string, id: string, key: string, done: { title: string; value?: string } | null) {
  return prisma.$transaction(async (tx) => {
    const journey = await tx.journey.findFirst({ where: { id, userId }, select: { progress: true } });
    if (!journey) return false;
    const progress = { ...progressOf(journey) };
    if (done) progress[key] = done;
    else delete progress[key];
    await tx.journey.update({ where: { id }, data: { progress } });
    return true;
  });
}
