import { PlaneIcon } from "lucide-react";
import { countryFlag, countryName } from "@/lib/countries";

export function RouteLine({
  from,
  to,
  className = "",
}: {
  from: string | readonly string[];
  to: readonly string[];
  className?: string;
}) {
  const homes = typeof from === "string" ? [from] : from;
  return (
    <span className={`inline-flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 ${className}`}>
      {homes.length > 2 ? (
        <span className="whitespace-nowrap">
          <span aria-hidden="true">{homes.map(countryFlag).join(" ")} </span>
          <span className="sr-only">{homes.map(countryName).join(", ")}: </span>
          {homes.length} passports
        </span>
      ) : (
        homes.map((code, index) => (
          <span key={code} className="whitespace-nowrap">
            <span aria-hidden="true">{countryFlag(code)} </span>
            {countryName(code)}
            {index < homes.length - 1 ? <span aria-hidden="true"> +</span> : null}
            {index < homes.length - 1 ? <span className="sr-only"> and</span> : null}
          </span>
        ))
      )}
      <span aria-hidden="true" className="flex items-center gap-1 text-(--hus-accent-bright)">
        <span className="w-5 border-t-2 border-dotted border-current opacity-60" />
        <PlaneIcon className="size-3.5 rotate-45" />
        <span className="w-5 border-t-2 border-dotted border-current opacity-60" />
      </span>
      <span className="sr-only">to</span>
      {to.map((code, index) => (
        <span key={code} className="whitespace-nowrap">
          <span aria-hidden="true">{countryFlag(code)} </span>
          {countryName(code)}
          {index < to.length - 1 ? <span aria-hidden="true">,</span> : null}
        </span>
      ))}
    </span>
  );
}
