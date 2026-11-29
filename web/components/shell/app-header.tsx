import type { ReactNode } from "react";
import Link from "next/link";
import { Globe } from "./globe";

export function Wordmark() {
  return (
    <Link
      href="/"
      aria-label="Huss, home"
      className="hus-display inline-flex items-center gap-2 text-3xl text-(--hus-accent) no-underline"
    >
      <Globe className="size-10" />
      huss
    </Link>
  );
}

export function AppHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-5 py-5">
      <Wordmark />
      {children ? <div className="flex items-center gap-2">{children}</div> : null}
    </header>
  );
}
