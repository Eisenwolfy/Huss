import { Suspense } from "react";
import Link from "next/link";
import { FileTextIcon, ListChecksIcon, MailIcon, MapIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { AppHeader } from "@/components/shell/app-header";
import { Globe } from "@/components/shell/globe";
import { getCurrentUser } from "@/lib/auth/dal";

const promises = [
  {
    icon: MapIcon,
    tone: "bg-(--hus-accent-surface) text-(--hus-accent)",
    title: "Pick places on a map",
    text: "See at a glance what each country asks of your passport.",
  },
  {
    icon: ListChecksIcon,
    tone: "bg-(--hus-success-surface) text-(--hus-success)",
    title: "One step at a time",
    text: "A plan in order, with only the next thing to do in front of you.",
  },
  {
    icon: FileTextIcon,
    tone: "bg-(--hus-warning-surface) text-(--hus-warning)",
    title: "Forms, box by box",
    text: "The form beside you, the box to fill lit up, and what to write in it.",
  },
  {
    icon: MailIcon,
    tone: "bg-(--hus-danger-surface) text-(--ui-destructive)",
    title: "Emails, drafted",
    text: "Written for you to send from your own mailbox. Huss never touches it.",
  },
];

export default function Home() {
  return (
    <>
      <AppHeader>
        <Suspense fallback={<SignInLink quiet />}>
          <HeaderAction />
        </Suspense>
      </AppHeader>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-16 px-5 pt-10 pb-24 sm:pt-16">
        <section className="hus-rise grid items-center gap-10 md:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="flex flex-col gap-6">
            <p className="hus-eyebrow">Travel visas, minus the dread</p>
            <h1 className="hus-display text-5xl sm:text-6xl">
              The fun, simple way to sort out your visa.
            </h1>
            <p className="max-w-xl text-lg text-(--ui-muted-foreground)">
              Say where you&apos;re from and where you want to go. Huss works out what you need,
              walks you through the forms and drafts the emails for you to send.
            </p>
            <div>
              <Suspense fallback={<SignInLink />}>
                <HeroAction />
              </Suspense>
            </div>
          </div>
          <Globe className="mx-auto size-56 md:size-72" />
        </section>

        <section aria-label="How Huss helps">
          <ul className="grid gap-4 sm:grid-cols-2">
            {promises.map(({ icon: Icon, tone, title, text }) => (
              <li key={title} className="hus-card flex gap-4 p-5">
                <span
                  aria-hidden="true"
                  className={`flex size-12 shrink-0 items-center justify-center rounded-2xl ${tone}`}
                >
                  <Icon className="size-6" />
                </span>
                <div className="flex flex-col gap-1">
                  <h2 className="text-lg font-extrabold">{title}</h2>
                  <p className="text-(--ui-muted-foreground)">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}

const bigButton = "h-14 min-w-52 px-8 text-base";

async function HeroAction() {
  const user = await getCurrentUser();
  if (!user) return <SignInLink />;

  return (
    <Button data-variant="solid" render={<Link href="/dashboard" />} className={bigButton}>
      Go to your trips
    </Button>
  );
}

async function HeaderAction() {
  const user = await getCurrentUser();
  if (!user) return <SignInLink quiet />;

  return (
    <Button render={<Link href="/dashboard" />}>Your trips</Button>
  );
}

function SignInLink({ quiet = false }: { quiet?: boolean }) {
  return quiet ? (
    <Button render={<Link href="/login" />}>Sign in</Button>
  ) : (
    <Button data-variant="solid" render={<Link href="/login" />} className={bigButton}>
      Get started
    </Button>
  );
}
