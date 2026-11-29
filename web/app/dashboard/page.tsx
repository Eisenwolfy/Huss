import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowRightIcon, PlusIcon, UserRoundIcon } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@ui-sdk/react/avatar";
import { Button } from "@ui-sdk/react/button";
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import { signOut } from "@/app/actions/auth";
import { removeJourney } from "@/app/actions/journeys";
import { AppHeader } from "@/components/shell/app-header";
import { Globe } from "@/components/shell/globe";
import { RouteLine } from "@/components/shell/route-line";
import { DeleteTrip } from "@/components/trips/delete-trip";
import { requireUser } from "@/lib/auth/dal";
import { countryName } from "@/lib/countries";
import { formatDay } from "@/lib/ai/plan-view";
import { listTrips } from "@/lib/journeys";

export const metadata: Metadata = { title: "Your trips" };

export default function DashboardPage() {
  return (
    <>
      <AppHeader>
        <Suspense>
          <Account />
        </Suspense>
      </AppHeader>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-10 px-5 pt-10 pb-24">
        <Suspense
          fallback={<p className="text-sm text-(--ui-muted-foreground)">Loading your trips…</p>}
        >
          <Trips />
        </Suspense>
      </main>
    </>
  );
}

async function Account() {
  const user = await requireUser();

  return (
    <>
      <Avatar aria-hidden="true" className="size-8 rounded-full text-xs">
        {user.image ? (
          <AvatarImage src={user.image} alt="" referrerPolicy="no-referrer" />
        ) : null}
        <AvatarFallback>{initials(user.name)}</AvatarFallback>
      </Avatar>
      <span className="hidden text-sm font-extrabold sm:inline">{user.name}</span>
      <Button data-variant="ghost" render={<Link href="/profile" />}>
        <UserRoundIcon aria-hidden="true" className="size-4" />
        Profile
      </Button>
      <form action={signOut}>
        <Button type="submit" data-variant="ghost">
          Sign out
        </Button>
      </form>
    </>
  );
}

async function Trips() {
  const user = await requireUser();
  const journeys = await listTrips(user.id);
  const firstName = user.name.split(" ")[0];

  return (
    <>
      <div className="hus-rise flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <p className="hus-eyebrow">Your trips</p>
          <h1 className="hus-display text-4xl sm:text-5xl">
            {journeys.length === 0 ? `Where to, ${firstName}?` : `Welcome back, ${firstName}.`}
          </h1>
        </div>
        {journeys.length > 0 ? (
          <Button data-variant="solid" render={<Link href="/journeys/new" />}>
            <PlusIcon aria-hidden="true" className="size-4" />
            New trip
          </Button>
        ) : null}
      </div>

      {journeys.length === 0 ? (
        <div className="hus-card hus-rise flex flex-col items-center gap-5 p-8 text-center">
          <Globe className="size-32" />
          <p className="max-w-md text-lg text-(--ui-muted-foreground)">
            Pick where you want to go and Huss will work out the visa with you, one step at a
            time.
          </p>
          <Button
            data-variant="solid"
            render={<Link href="/journeys/new" />}
            className="h-14 min-w-52 px-8 text-base"
          >
            Plan my first trip
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {journeys.map((journey) => (
            <li key={journey.id} className="hus-rise flex items-center gap-2">
              <Link
                href={`/journeys/${journey.id}`}
                className="hus-tile flex min-w-0 flex-1 items-center gap-4 p-5 no-underline hover:bg-(--ui-muted) active:translate-y-[3px] active:shadow-none"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <RouteLine
                    from={journey.passports}
                    to={journey.destinations}
                    className="text-lg font-extrabold"
                  />
                  <TripState plan={journey.plan} />
                  <span className="text-xs text-(--ui-muted-foreground)">
                    Last opened{" "}
                    {journey.updatedAt.toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
                  </span>
                </span>
                <ArrowRightIcon
                  aria-hidden="true"
                  className="size-5 shrink-0 text-(--ui-muted-foreground)"
                />
              </Link>
              <DeleteTrip
                route={`${journey.passports.map(countryName).join(" and ")} to ${journey.destinations.map(countryName).join(", ")}`}
                onDelete={removeJourney.bind(null, journey.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type TripPlan = Awaited<ReturnType<typeof listTrips>>[number]["plan"];

function TripState({ plan }: { plan: TripPlan }) {
  if (!plan || plan.total === 0) {
    return <span className="text-sm text-(--ui-muted-foreground)">No plan yet. Open it and Huss will make one with you.</span>;
  }
  const finished = plan.done >= plan.total;
  return (
    <>
      <Progress value={plan.done} max={plan.total} aria-label="Plan progress" className="flex min-w-0 flex-col gap-1">
        <ProgressTrack className="h-2.5 w-full max-w-56 overflow-hidden rounded-full bg-(--ui-muted)">
          <ProgressIndicator className="h-full rounded-full bg-(--hus-success-bright)" />
        </ProgressTrack>
        <span className="text-xs font-bold text-(--ui-muted-foreground)">
          {finished ? `All ${plan.total} done` : `${plan.done} of ${plan.total} done`}
          {!finished && plan.applyBy ? ` · apply by ${formatDay(plan.applyBy)}` : ""}
        </span>
      </Progress>
      {!finished && plan.next ? (
        <span className="text-sm wrap-anywhere">
          <span className="hus-eyebrow">Next </span>
          {plan.next.title}
          {plan.next.dueBy ? <span className="text-(--ui-muted-foreground)"> · by {formatDay(plan.next.dueBy)}</span> : null}
        </span>
      ) : null}
    </>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}
