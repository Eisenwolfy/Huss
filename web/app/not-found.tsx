import Link from "next/link";
import { Button } from "@ui-sdk/react/button";
import { AppHeader } from "@/components/shell/app-header";
import { GlobeSays } from "@/components/shell/globe";

export default function NotFound() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-start gap-6 px-5 pt-16 pb-24">
        <GlobeSays>That page isn&apos;t here.</GlobeSays>
        <p className="text-(--ui-muted-foreground)">
          The trip may have been deleted, or the address is not quite right. Your other trips are where you left them.
        </p>
        <Button data-variant="solid" render={<Link href="/dashboard" />} className="h-12 px-8 text-base">
          Go to your trips
        </Button>
      </main>
    </>
  );
}
