import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { saveProfile } from "@/app/actions/profile";
import { ProfileForm } from "@/components/profile/profile-form";
import { AppHeader } from "@/components/shell/app-header";
import { requireUser } from "@/lib/auth/dal";
import { getSavedTraveller } from "@/lib/journeys";

export const metadata: Metadata = { title: "Your profile" };

export default function ProfilePage() {
  return (
    <>
      <AppHeader>
        <Button data-variant="ghost" render={<Link href="/dashboard" />}>
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          Your trips
        </Button>
      </AppHeader>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-5 pt-6 pb-24">
        <Suspense fallback={<p className="text-sm text-(--ui-muted-foreground)">Loading your profile…</p>}>
          <Profile />
        </Suspense>
      </main>
    </>
  );
}

async function Profile() {
  const user = await requireUser();
  const profile = await getSavedTraveller(user.id);
  return <ProfileForm name={user.name} profile={profile ?? { passports: [] }} save={saveProfile} />;
}
