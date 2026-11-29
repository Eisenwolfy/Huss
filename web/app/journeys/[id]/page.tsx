import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Workspace } from "@/components/chat/workspace";
import { upgradeStoredMessages } from "@/lib/ai/stored-messages";
import { requireUser } from "@/lib/auth/dal";
import { loadFormGuide } from "@/app/actions/forms";
import { tickTask } from "@/app/actions/journeys";
import { rememberExpiry } from "@/app/actions/profile";
import { currentTraveller, getJourney, progressOf } from "@/lib/journeys";

export const metadata: Metadata = { title: "Your trip" };

export default function JourneyPage({ params }: PageProps<"/journeys/[id]">) {
  return (
    <Suspense
      fallback={
        <p className="p-6 text-sm text-(--ui-muted-foreground)">Opening your trip…</p>
      }
    >
      <Journey params={params} />
    </Suspense>
  );
}

async function Journey({ params }: Pick<PageProps<"/journeys/[id]">, "params">) {
  const { id } = await params;
  const user = await requireUser();
  const journey = await getJourney(user.id, id);
  if (!journey) notFound();
  const traveller = await currentTraveller(user.id, journey);

  return (
    <Workspace
      journey={{
        id: journey.id,
        nationality: journey.nationality,
        destinations: journey.destinations,
      }}
      initialProgress={progressOf(journey)}
      tickTask={tickTask}
      traveller={traveller}
      rememberExpiry={rememberExpiry}
      loadFormGuide={loadFormGuide}
      initialMessages={upgradeStoredMessages(journey.messages)}
    />
  );
}
