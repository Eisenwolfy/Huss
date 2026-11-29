"use client";

import {
  BadgeCheckIcon,
  CalendarDaysIcon,
  CheckIcon,
  ExternalLinkIcon,
  GlobeIcon,
  HourglassIcon,
  MousePointerClickIcon,
  PlaneLandingIcon,
  PlusIcon,
  StampIcon,
  WalletIcon,
} from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  Meter,
  MeterIndicator,
  MeterLabel,
  MeterTrack,
  MeterValue,
} from "@ui-sdk/react/meter";
import { SourceList } from "@/components/sources/sources";
import { countryFlag, countryName } from "@/lib/countries";
import { requirementLabel, type VisaRequirement } from "@/lib/visa/schema";
import type { PolicyInfo, ResolvedRule } from "@/lib/visa/types";

export const requirementStyle: Record<
  VisaRequirement,
  { icon: typeof StampIcon; tone: string; swatch: string }
> = {
  visa_free: {
    icon: BadgeCheckIcon,
    tone: "bg-(--hus-success-surface) text-(--hus-success)",
    swatch: "var(--hus-map-free)",
  },
  eta: {
    icon: MousePointerClickIcon,
    tone: "bg-(--hus-success-surface) text-(--hus-success)",
    swatch: "var(--hus-map-permit)",
  },
  visa_on_arrival: {
    icon: PlaneLandingIcon,
    tone: "bg-(--hus-warning-surface) text-(--hus-warning)",
    swatch: "var(--hus-map-arrival)",
  },
  e_visa: {
    icon: GlobeIcon,
    tone: "bg-(--hus-warning-surface) text-(--hus-warning)",
    swatch: "var(--hus-map-online)",
  },
  visa_required: {
    icon: StampIcon,
    tone: "bg-(--hus-danger-surface) text-(--ui-destructive)",
    swatch: "var(--hus-map-required)",
  },
};

export function RequirementBadge({ requirement }: { requirement: VisaRequirement }) {
  const { icon: Icon, tone } = requirementStyle[requirement];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-extrabold whitespace-nowrap ${tone}`}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {requirementLabel[requirement]}
    </span>
  );
}

export function stayText(days: number) {
  if (days === 0) return "No limit";
  if (days % 365 === 0) return days === 365 ? "1 year" : `${days / 365} years`;
  return `${days} days`;
}

function feeText(feeUsd: number | null) {
  if (feeUsd === null) return "Varies";
  return feeUsd === 0 ? "Free" : `$${Math.round(feeUsd)}`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function CountryCard({
  code,
  passports,
  livesHere = false,
  rule,
  policy,
  selected,
  full,
  onToggle,
  onAboutYou,
}: {
  code: string;
  passports: readonly string[];
  livesHere?: boolean;
  rule: ResolvedRule | undefined;
  policy: PolicyInfo | undefined;
  selected: boolean;
  full: boolean;
  onToggle: () => void;
  onAboutYou?: () => void;
}) {
  const name = countryName(code);

  return (
    <section aria-label={name} className="hus-rise flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="text-5xl leading-none">
          {countryFlag(code)}
        </span>
        <div className="min-w-0">
          <h3 className="hus-display text-2xl break-words">{name}</h3>
          {rule ? (
            <p className="text-sm text-(--ui-muted-foreground)">
              {rule.viaAny
                ? "the same on any of your passports"
                : `${passports.length > 1 ? "on your passport from" : "with a passport from"} ${countryName(rule.viaPassport)}`}
            </p>
          ) : null}
        </div>
      </header>

      {livesHere ? (
        <p className="text-sm text-(--ui-muted-foreground)">
          You live here, so there is nothing to arrange.
        </p>
      ) : passports.includes(code) ? (
        <p className="text-sm text-(--ui-muted-foreground)">
          That&apos;s home. No visa needed to be there.
        </p>
      ) : !rule ? (
        <p className="rounded-2xl bg-(--ui-muted) p-4 text-sm">
          <strong>No data yet.</strong> We haven&apos;t checked {name}&apos;s visa rules, so it
          can&apos;t be added to a trip for now.
        </p>
      ) : (
        <>
          <div>
            <RequirementBadge requirement={rule.requirement} />
          </div>

          {rule.conditional ? (
            <p className="rounded-2xl bg-(--hus-success-surface) p-3 text-sm break-words">
              <strong>Because of what you hold.</strong> {rule.label}.{rule.conditions ? " The conditions are in the fine print below." : ""}
            </p>
          ) : null}

          <Meter value={rule.easeScore} max={100} className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <MeterLabel className="font-extrabold">Ease</MeterLabel>
              <span className="text-(--ui-muted-foreground)">
                <MeterValue className="font-extrabold text-(--hus-ink)">
                  {(state) => String(state.value)}
                </MeterValue>
                <span aria-hidden="true"> / 100</span>
              </span>
            </div>
            <MeterTrack className="h-3.5 w-full overflow-hidden rounded-full bg-(--ui-muted)">
              <MeterIndicator className="relative h-full rounded-full bg-(--hus-success-bright)">
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 top-1 h-1 rounded-full bg-white/35"
                />
              </MeterIndicator>
            </MeterTrack>
            <p className="text-xs break-words text-(--ui-muted-foreground)">{rule.easeReasons.join(" · ")}</p>
          </Meter>

          <dl className="grid grid-cols-3 gap-2 text-sm">
            <Fact icon={WalletIcon} label="Fee">
              {feeText(rule.feeUsd)}
            </Fact>
            <Fact icon={HourglassIcon} label="Wait">
              {rule.processingDays > 0
                ? `~${rule.processingDays} days`
                : rule.requirement === "visa_free" || rule.requirement === "visa_on_arrival"
                  ? "None"
                  : "Not stated"}
            </Fact>
            <Fact icon={CalendarDaysIcon} label="Stay">
              {stayText(rule.maxStayDays)}
            </Fact>
          </dl>

          <Button
            data-variant={selected ? undefined : "solid"}
            disabled={!selected && full}
            focusableWhenDisabled
            onClick={onToggle}
            className="h-auto min-h-11 py-2 whitespace-normal"
          >
            {selected ? (
              <>
                <CheckIcon aria-hidden="true" className="size-4 shrink-0" />
                Added. Remove {name}
              </>
            ) : (
              <>
                <PlusIcon aria-hidden="true" className="size-4 shrink-0" />
                Add {name}
              </>
            )}
          </Button>
          {!selected && full ? (
            <p className="text-xs text-(--ui-muted-foreground)">
              A trip holds up to five destinations. Remove one to add this.
            </p>
          ) : null}

          {rule.possible.length ? (
            <ul aria-label="Could be easier" className="flex flex-col gap-2">
              {rule.possible.map((route) => (
                <li
                  key={route.label}
                  className="flex flex-col gap-2 rounded-2xl bg-(--hus-accent-surface) p-3 text-sm break-words"
                >
                  <p>
                    <strong>Could be easier: {requirementLabel[route.requirement].toLowerCase()}.</strong>{" "}
                    {route.conditions || route.label}
                  </p>
                  {onAboutYou && !route.stillToKnow.some((fact) => fact.startsWith("whether this applies")) ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-(--ui-muted-foreground)">
                        Huss needs to know {route.stillToKnow.join(", and ")}.
                      </span>
                      <Button onClick={onAboutYou} className="h-auto px-3 py-1 text-sm [--press:2px]">
                        Tell Huss
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {rule.stayRule || rule.conditions ? (
            <Collapsible>
              <CollapsibleTrigger className="h-auto w-full justify-between px-3 py-2 text-sm [--press:2px]">
                The fine print
              </CollapsibleTrigger>
              <CollapsiblePanel className="flex flex-col gap-2 px-1 pt-3 text-sm break-words">
                {rule.stayRule ? <p>{rule.stayRule}</p> : null}
                {rule.conditions ? <p>{rule.conditions}</p> : null}
              </CollapsiblePanel>
            </Collapsible>
          ) : null}

          <div className="flex min-w-0 flex-col gap-2">
            <SourceList ids={rule.sourceIds.slice(0, 2)} context={name} />
            <p className="text-xs text-(--ui-muted-foreground)">
              {policy ? `Checked ${formatDate(policy.checkedAt)}. ` : ""}
              Rules change, so confirm with the official source before you book.
              {rule.applyUrl ? (
                <>
                  {" "}
                  <a
                    href={rule.applyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 font-bold text-(--hus-accent)"
                  >
                    Official page
                    <ExternalLinkIcon aria-hidden="true" className="size-3" />
                  </a>
                </>
              ) : null}
            </p>
          </div>
        </>
      )}
    </section>
  );
}

function Fact({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof StampIcon;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-2xl bg-(--ui-muted) p-2.5">
      <dt className="flex items-center gap-1 text-[0.7rem] font-bold text-(--ui-muted-foreground)">
        <Icon aria-hidden="true" className="size-3 shrink-0" />
        {label}
      </dt>
      <dd className="font-extrabold break-words">{children}</dd>
    </div>
  );
}
