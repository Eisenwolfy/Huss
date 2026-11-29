import type { Metadata } from "next";
import { Suspense } from "react";
import { SignInForm } from "@/components/auth/auth-form";
import { SignedInRedirect } from "@/components/auth/signed-in-redirect";
import { AppHeader } from "@/components/shell/app-header";
import { Globe } from "@/components/shell/globe";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <>
      <AppHeader />
      <main className="flex flex-1 items-center justify-center px-5 pb-24">
        <div className="hus-rise flex w-full max-w-sm flex-col items-center gap-6 text-center">
          <Globe className="size-28" />
          <div className="flex flex-col gap-2">
            <h1 className="hus-display text-4xl">Welcome back!</h1>
            <p className="text-(--ui-muted-foreground)">
              Sign in to plan your trip and pick up where you left off.
            </p>
          </div>
          <Suspense>
            <SignedInRedirect />
          </Suspense>
          <SignInForm />
          <p className="text-sm text-(--ui-muted-foreground)">
            Huss is open to invited testers for now. Ask us for an account.
          </p>
        </div>
      </main>
    </>
  );
}

