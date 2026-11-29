"use client";

import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeftIcon, CheckIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@ui-sdk/react/combobox";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { DateInput } from "@ui-sdk/react/date-input";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import type { JourneyFormState } from "@/app/actions/journeys";
import { CountryCard, requirementStyle, stayText } from "@/components/map/country-card";
import { WorldMap, type WorldMapHandle } from "@/components/map/world-map";
import { GlobeSays } from "@/components/shell/globe";
import { SourcesProvider } from "@/components/sources/sources";
import { countries, countryFilter, countryFlag, countryName, matchesCountry, passports } from "@/lib/countries";
import {
  REQUIREMENT_ORDER,
  requirementLabel,
  type VisaRequirement,
} from "@/lib/visa/schema";
import {
  ISSUER_GROUP_NAME,
  MAX_PASSPORTS,
  type HeldDocument,
  type TravellerProfile,
} from "@/lib/visa/profile";
import { profileQuestions, resolveTravel } from "@/lib/visa/traveller";
import type { TravelData } from "@/lib/visa/types";

export const MAX_DESTINATIONS = 5;

const matches = (code: string, _name: string, query: string) => matchesCountry(code, query);

export function TripWizard({
  action,
  loadTravelData,
  savedProfile,
  savedData,
  exitHref = "/dashboard",
}: {
  action: (state: JourneyFormState, formData: FormData) => Promise<JourneyFormState>;
  loadTravelData: (passports: string[]) => Promise<TravelData | null>;
  savedProfile?: TravellerProfile;
  savedData?: TravelData;
  exitHref?: string;
}) {
  const [step, setStep] = useState<Step>(savedProfile ? 3 : 1);
  const [profile, setProfile] = useState<TravellerProfile>(savedProfile ?? { passports: [] });
  const [data, setData] = useState<TravelData | null>(savedData ?? null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, startLoading] = useTransition();
  const wanted = useRef("");

  const { passports } = profile;
  const key = passports.join(",");

  function load(codes: string[]) {
    const mine = codes.join(",");
    wanted.current = mine;
    startLoading(async () => {
      const loaded = await loadTravelData(codes).catch(() => null);
      if (wanted.current !== mine) return;
      if (loaded) setData(loaded);
      else {
        setLoadFailed(true);
        setStep(1);
      }
    });
  }

  function choose(codes: string[]) {
    setProfile((current) => ({ ...current, passports: codes }));
    setLoadFailed(false);
    if (codes.length && data?.passports.join(",") !== codes.join(",")) load(codes);
  }

  useEffect(() => {
    if (savedProfile && !savedData) load(savedProfile.passports);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  const current = data && data.passports.join(",") === key ? data : null;

  if (step === 3 && current) {
    return (
      <DestinationStep
        data={current}
        profile={profile}
        action={action}
        exitHref={exitHref}
        onBack={() => setStep(2)}
      />
    );
  }

  if (step === 2 && current) {
    return (
      <AboutYouStep
        data={current}
        profile={profile}
        exitHref={exitHref}
        onBack={() => setStep(1)}
        onDone={(next) => {
          setProfile(next);
          setStep(3);
        }}
      />
    );
  }

  if (step !== 1) {
    return (
      <div className="flex h-dvh flex-col">
        <WizardBar step={step} exitHref={exitHref} onBack={() => setStep(1)} />
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-5">
          <p role="status" className="text-sm font-bold text-(--ui-muted-foreground)">
            {loading ? (step === 3 ? "Getting the map ready…" : "One moment…") : "The map data didn't load."}
          </p>
          {loading ? null : <Button onClick={() => load(passports)}>Try again</Button>}
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col">
      <WizardBar step={1} exitHref={exitHref} />
      <main className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-5 px-5 pt-4">
        <GlobeSays>Which passport do you travel with?</GlobeSays>
        <PassportPicker value={passports} onChange={choose} />
      </main>
      <footer className="border-t-2 border-(--hus-line) px-5 py-4">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-3">
          <p role="status" className="min-w-0 text-sm text-(--ui-muted-foreground)">
            {loadFailed
              ? "The map data didn't load. Press Continue to try again."
              : passports.length === 0
                ? "Pick the country that issued your passport. Have more than one? Pick them all."
                : passports.length === MAX_PASSPORTS
                  ? `${passports.map(countryFlag).join(" ")} That's the most Huss can count at once.`
                  : `${passports.map((code) => `${countryFlag(code)} ${countryName(code)}`).join(", ")}. Have another passport? Pick it too.`}
          </p>
          <Button
            data-variant="solid"
            className="h-12 min-w-40 px-8 text-base"
            disabled={passports.length === 0 || (loading && !current)}
            focusableWhenDisabled
            onClick={() => {
              if (current) setStep(2);
              else choose(passports);
            }}
          >
            {loading && !current ? "Loading…" : "Continue"}
          </Button>
        </div>
      </footer>
    </div>
  );
}

type Step = 1 | 2 | 3;
const BACK_TO: Record<Step, string> = { 1: "", 2: "Back to your passport", 3: "Back to what you hold" };

function WizardBar({
  step,
  exitHref,
  onBack,
}: {
  step: Step;
  exitHref: string;
  onBack?: () => void;
}) {
  return (
    <header className="mx-auto flex w-full max-w-5xl items-center gap-3 px-3 py-3">
      {onBack ? (
        <Button data-variant="ghost" aria-label={BACK_TO[step]} onClick={onBack}>
          <ArrowLeftIcon aria-hidden="true" className="size-5" />
        </Button>
      ) : (
        <Button data-variant="ghost" aria-label="Leave trip setup" render={<Link href={exitHref} />}>
          <XIcon aria-hidden="true" className="size-5" />
        </Button>
      )}
      <Progress value={step} max={3} aria-label="Trip setup" className="min-w-0 flex-1">
        <ProgressTrack className="h-4 w-full overflow-hidden rounded-full bg-(--ui-muted)">
          <ProgressIndicator className="relative h-full rounded-full bg-(--hus-success-bright) transition-[width] duration-500">
            <span aria-hidden="true" className="absolute inset-x-3 top-1 h-1 rounded-full bg-white/40" />
          </ProgressIndicator>
        </ProgressTrack>
      </Progress>
      <p className="text-sm font-extrabold text-(--ui-muted-foreground)">{step} / 3</p>
    </header>
  );
}

function PassportPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (codes: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const shown = useMemo(
    () => passports.filter((country) => matches(country.code, country.name, query)),
    [query],
  );
  const full = value.length >= MAX_PASSPORTS;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {value.length ? (
        <ul aria-label="Chosen passports" className="flex flex-wrap gap-2">
          {value.map((code, index) => (
            <li
              key={code}
              className="hus-pop flex min-w-0 items-center gap-1.5 rounded-full bg-(--hus-accent-surface) py-1 ps-3 pe-1 text-sm font-extrabold"
            >
              <span aria-hidden="true">{countryFlag(code)}</span>
              <span className="truncate">{countryName(code)}</span>
              {index === 0 && value.length > 1 ? (
                <span className="rounded-full bg-(--hus-accent) px-1.5 py-0.5 text-[0.65rem] text-(--ui-primary-foreground)">
                  main
                </span>
              ) : null}
              <Button
                data-variant="ghost"
                aria-label={`Remove ${countryName(code)}`}
                onClick={() => onChange(value.filter((item) => item !== code))}
                className="size-7 shrink-0 rounded-full p-0"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <Field>
        <FieldLabel className="sr-only">Search countries</FieldLabel>
        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-(--ui-muted-foreground)"
          />
          <Input
            value={query}
            onValueChange={setQuery}
            placeholder="Search countries"
            autoComplete="off"
            className="h-12 w-full ps-12 text-base"
          />
        </div>
      </Field>

      {shown.length === 0 ? (
        <p className="p-4 text-(--ui-muted-foreground)">No country by that name.</p>
      ) : (
        <Listbox
          aria-label="Your passports"
          multiple
          activation="manual"
          value={value}
          onValueChange={(codes) => {
            const picked = (Array.isArray(codes) ? codes : []).map(String);
            const hidden = value.filter((code) => !shown.some((country) => country.code === code));
            const next = [...value.filter((code) => hidden.includes(code) || picked.includes(code)), ...picked.filter((code) => !value.includes(code))];
            onChange(next);
            if (next.length > value.length) setQuery("");
          }}
          className="-mx-1 grid min-h-0 w-auto flex-1 auto-rows-min grid-cols-1 content-start gap-2.5 overflow-y-auto rounded-none border-0 bg-transparent px-1 pt-1 pb-6 sm:grid-cols-2"
        >
          {shown.map((country) => {
            const picked = value.includes(country.code);
            return (
              <ListboxItem
                key={country.code}
                value={country.code}
                disabled={full && !picked}
                className="hus-tile flex h-auto min-w-0 cursor-pointer items-center gap-3 px-4 py-3 text-start font-bold outline-offset-2 data-disabled:cursor-default data-disabled:opacity-50 data-highlighted:bg-(--ui-muted) data-selected:border-(--hus-accent) data-selected:bg-(--hus-accent-surface) data-selected:shadow-[0_3px_0_var(--hus-accent)]"
              >
                <span aria-hidden="true" className="text-3xl leading-none">
                  {country.flag}
                </span>
                <span className="min-w-0 flex-1 truncate">{country.name}</span>
                {picked ? (
                  <span
                    aria-hidden="true"
                    className="hus-pop flex size-6 shrink-0 items-center justify-center rounded-full bg-(--hus-accent) text-(--ui-primary-foreground)"
                  >
                    <CheckIcon className="size-4" strokeWidth={3.5} />
                  </span>
                ) : null}
              </ListboxItem>
            );
          })}
        </Listbox>
      )}
    </div>
  );
}

const issuerName = (issuer: string) =>
  issuer in ISSUER_GROUP_NAME ? ISSUER_GROUP_NAME[issuer as keyof typeof ISSUER_GROUP_NAME] : countryName(issuer);
const issuerFlag = (issuer: string) => (issuer === "schengen" || issuer === "eu" ? "🇪🇺" : countryFlag(issuer) || "🌍");
const KIND_NAME: Record<HeldDocument["kind"], string> = { visa: "Visa", residence_permit: "Residence permit" };
const documentKey = (issuer: string, kind: HeldDocument["kind"]) => `${issuer}:${kind}`;

function countedText({ held = [], residence }: TravellerProfile) {
  const documents = held.map((document) => `${issuerName(document.issuer)} ${KIND_NAME[document.kind].toLowerCase()}`);
  const parts = [
    documents.length ? `your ${documents.slice(0, 2).join(" and ")}${documents.length > 2 ? ` and ${documents.length - 2} more` : ""}` : "",
    residence ? `that you live in ${countryName(residence)}` : "",
  ].filter(Boolean);
  return parts.join(", and ");
}

function placesText(codes: readonly string[]) {
  const names = codes.slice(0, 3).map(countryName).join(", ");
  return codes.length > 3 ? `${names} and ${codes.length - 3} more` : names;
}

function AboutYouStep({
  data,
  profile,
  exitHref,
  onBack,
  onDone,
}: {
  data: TravelData;
  profile: TravellerProfile;
  exitHref: string;
  onBack: () => void;
  onDone: (profile: TravellerProfile) => void;
}) {
  const questions = useMemo(() => profileQuestions(data.routes, profile.passports), [data, profile.passports]);
  const [residence, setResidence] = useState(profile.residence ?? null);
  const asked = (document: HeldDocument) =>
    questions.documents.some((question) => question.issuer === document.issuer && question.kinds.includes(document.kind));
  const others = (profile.held ?? []).filter((document) => !asked(document));
  const [held, setHeld] = useState<Record<string, HeldDocument>>(() =>
    Object.fromEntries((profile.held ?? []).filter(asked).map((document) => [documentKey(document.issuer, document.kind), document])),
  );

  const change = (key: string, document: HeldDocument | null) =>
    setHeld((current) => {
      const next = { ...current };
      if (document) next[key] = document;
      else delete next[key];
      return next;
    });
  const count = Object.keys(held).length;
  const withResidence = { ...profile, residence: residence ?? undefined };

  return (
    <div className="flex h-dvh flex-col">
      <WizardBar step={2} exitHref={exitHref} onBack={onBack} />
      <main className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-6 overflow-y-auto px-5 pt-4 pb-8">
        <GlobeSays>Two quick things that can open doors.</GlobeSays>

        <section aria-labelledby="live-title" className="flex flex-col gap-3">
          <div>
            <h2 id="live-title" className="text-lg font-extrabold">
              Where do you live?
            </h2>
            <p className="text-sm text-(--ui-muted-foreground)">
              {questions.residenceMatters.length
                ? `It changes the rules for ${placesText(questions.residenceMatters)}, and it decides where you apply.`
                : "It decides which embassy or visa centre you apply at."}
            </p>
          </div>
          <div role="group" aria-label="Quick answers" className="flex flex-wrap gap-2">
            {profile.passports.map((code) => (
              <Button
                key={code}
                aria-pressed={residence === code}
                onClick={() => setResidence(residence === code ? null : code)}
                className={`h-auto rounded-full px-3 py-1.5 text-sm [--press:2px] ${
                  residence === code ? "border-(--hus-accent) bg-(--hus-accent-surface)" : ""
                }`}
              >
                <span aria-hidden="true">{countryFlag(code)}</span> In {countryName(code)}
              </Button>
            ))}
          </div>
          <Field>
            <FieldLabel className="text-sm font-bold">Somewhere else</FieldLabel>
            <Combobox
              value={residence}
              onValueChange={(code) => setResidence(typeof code === "string" ? code : null)}
              itemToLabel={(code) => countryName(String(code))}
              filter={countryFilter}
              autoHighlight
            >
              <ComboboxInput placeholder="Search a country" autoComplete="off" className="h-11" />
              <ComboboxContent
                sideOffset={6}
                className="max-h-72 w-(--anchor-width) overflow-y-auto rounded-2xl border-2 border-(--hus-line) bg-(--ui-background) p-1.5"
              >
                <ComboboxEmpty className="text-sm text-(--ui-muted-foreground) not-empty:px-3 not-empty:py-2">
                  No country by that name.
                </ComboboxEmpty>
                <ComboboxList>
                  {countries.map((country) => (
                    <ComboboxItem
                      key={country.code}
                      value={country.code}
                      label={country.name}
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold data-highlighted:bg-(--ui-muted)"
                    >
                      <span aria-hidden="true" className="text-lg leading-none">
                        {country.flag}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{country.name}</span>
                    </ComboboxItem>
                  ))}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
          </Field>
        </section>

        <section aria-labelledby="hold-title" className="flex flex-col gap-3">
          <div>
            <h2 id="hold-title" className="text-lg font-extrabold">
              Do you hold a valid visa or residence permit from any of these?
            </h2>
            <p className="text-sm text-(--ui-muted-foreground)">
              {questions.documents.length
                ? "Each one opens an easier way into some countries. Leave them all off if you hold none."
                : "For your passport, no rule we have checked depends on another country's visa or permit, so there is nothing to add here."}
            </p>
          </div>
          <ul className="flex flex-col gap-2.5">
            {questions.documents.map((question) => (
              <li key={question.issuer} className="hus-tile flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span aria-hidden="true" className="text-3xl leading-none">
                    {issuerFlag(question.issuer)}
                  </span>
                  <div className="min-w-40 flex-1">
                    <h3 className="font-extrabold">{issuerName(question.issuer)}</h3>
                    <p className="text-sm text-(--ui-muted-foreground)">
                      Easier entry to {placesText(question.destinations)}
                    </p>
                  </div>
                  <div role="group" aria-label={`From ${issuerName(question.issuer)} I hold`} className="flex flex-wrap gap-2">
                    {question.kinds.map((kind) => {
                      const key = documentKey(question.issuer, kind);
                      const on = key in held;
                      return (
                        <Button
                          key={kind}
                          aria-pressed={on}
                          onClick={() =>
                            change(
                              key,
                              on
                                ? null
                                : {
                                    issuer: question.issuer,
                                    kind,
                                    ...(question.asksMultipleEntry && kind === "visa" ? { multipleEntry: false } : {}),
                                    ...(question.asksUsed ? { used: false } : {}),
                                  },
                            )
                          }
                          className={`h-auto gap-1.5 rounded-full px-3 py-1.5 text-sm [--press:2px] ${
                            on ? "border-(--hus-accent) bg-(--hus-accent-surface)" : ""
                          }`}
                        >
                          {on ? <CheckIcon aria-hidden="true" className="size-4" strokeWidth={3} /> : null}
                          {KIND_NAME[kind]}
                        </Button>
                      );
                    })}
                  </div>
                </div>
                {question.kinds.map((kind) => {
                  const key = documentKey(question.issuer, kind);
                  const document = held[key];
                  const multiple = question.asksMultipleEntry && kind === "visa";
                  if (!document || !(multiple || question.asksUsed || question.asksValidUntil)) return null;
                  const about = `${issuerName(question.issuer)} ${KIND_NAME[kind].toLowerCase()}`;
                  return (
                    <div
                      key={kind}
                      role="group"
                      aria-label={`About your ${about}`}
                      className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl bg-(--ui-muted) px-3 py-2.5 text-sm"
                    >
                      <span className="font-bold">Your {KIND_NAME[kind].toLowerCase()}:</span>
                      {multiple ? (
                        <label data-slot="label" className="flex items-center gap-2">
                          <Checkbox
                            checked={document.multipleEntry === true}
                            onCheckedChange={(checked) => change(key, { ...document, multipleEntry: checked === true })}
                          >
                            <CheckboxIndicator>
                              <CheckIcon aria-hidden="true" />
                            </CheckboxIndicator>
                          </Checkbox>
                          allows several entries
                        </label>
                      ) : null}
                      {question.asksUsed ? (
                        <label data-slot="label" className="flex items-center gap-2">
                          <Checkbox
                            checked={document.used === true}
                            onCheckedChange={(checked) => change(key, { ...document, used: checked === true })}
                          >
                            <CheckboxIndicator>
                              <CheckIcon aria-hidden="true" />
                            </CheckboxIndicator>
                          </Checkbox>
                          already used to enter
                        </label>
                      ) : null}
                      {question.asksValidUntil ? (
                        <Field className="flex flex-row items-center gap-2">
                          <FieldLabel>valid until</FieldLabel>
                          <DateInput
                            value={document.validUntil ?? null}
                            onValueChange={(date) => change(key, { ...document, validUntil: date ?? undefined })}
                          />
                        </Field>
                      ) : null}
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
          <p className="text-sm text-(--ui-muted-foreground)">
            {others.length
              ? `Your profile also has ${others.map((document) => `a ${issuerName(document.issuer)} ${KIND_NAME[document.kind].toLowerCase()}`).join(", ")}. `
              : "Hold a visa or permit from another country, such as the one you are going to? "}
            <Link href="/profile" className="font-bold text-(--hus-accent) underline underline-offset-2">
              {others.length ? "Edit your profile" : "Add it to your profile"}
            </Link>
          </p>
        </section>
      </main>
      <footer className="border-t-2 border-(--hus-line) px-5 py-4">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-3">
          <p role="status" className="min-w-0 flex-1 text-sm text-(--ui-muted-foreground)">
            {count
              ? `${count} ${count === 1 ? "document" : "documents"} counted on the map.`
              : questions.documents.length
                ? "None of them? Continue, and the map shows what your passport alone gets you."
                : "You can change this later from the map."}
          </p>
          <Button data-variant="ghost" className="h-12 px-4" onClick={() => onDone(withResidence)}>
            Skip
          </Button>
          <Button
            data-variant="solid"
            className="h-12 min-w-40 px-8 text-base"
            onClick={() => onDone({ ...withResidence, held: [...Object.values(held), ...others] })}
          >
            Continue
          </Button>
        </div>
      </footer>
    </div>
  );
}

const WIDE_INSET = { left: 368, right: 400 };

function DestinationStep({
  data,
  profile,
  action,
  exitHref,
  onBack,
}: {
  data: TravelData;
  profile: TravellerProfile;
  action: (state: JourneyFormState, formData: FormData) => Promise<JourneyFormState>;
  exitHref: string;
  onBack: () => void;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [selected, setSelected] = useState<string[]>([]);
  const [focused, setFocused] = useState<string | null>(null);
  const [only, setOnly] = useState<VisaRequirement | null>(null);
  const map = useRef<WorldMapHandle>(null);

  const { passports } = profile;
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const homes = useMemo(
    () => (profile.residence && !passports.includes(profile.residence) ? [...passports, profile.residence] : passports),
    [passports, profile.residence],
  );
  const rules = useMemo(() => {
    const all = resolveTravel(data.routes, profile, today);
    return Object.fromEntries(Object.entries(all).filter(([code]) => !homes.includes(code)));
  }, [data, profile, today, homes]);
  const full = selected.length >= MAX_DESTINATIONS;
  const easy = Object.values(rules).filter((rule) => rule.requirement !== "e_visa" && rule.requirement !== "visa_required").length;
  const counted = (profile.held?.length ?? 0) + (profile.residence ? 1 : 0);

  const covered = useMemo(
    () =>
      countries
        .filter((country) => rules[country.code])
        .sort((a, b) => rules[b.code].easeScore - rules[a.code].easeScore),
    [rules],
  );
  const counts = useMemo(() => {
    const result = new Map<VisaRequirement, number>();
    for (const rule of Object.values(rules)) {
      result.set(rule.requirement, (result.get(rule.requirement) ?? 0) + 1);
    }
    return result;
  }, [rules]);
  const listed = only ? covered.filter((country) => rules[country.code].requirement === only) : covered;

  function toggle(code: string) {
    setSelected((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  }

  return (
    <SourcesProvider sources={data.sources}>
      <form action={formAction} className="flex h-dvh flex-col">
        <input type="hidden" name="traveller" value={JSON.stringify(profile)} />
        {selected.map((code) => (
          <input key={code} type="hidden" name="destinations" value={code} />
        ))}

        <WizardBar step={3} exitHref={exitHref} onBack={onBack} />

        <div className="relative min-h-0 flex-1 overflow-hidden">
          <WorldMap
            ref={map}
            homes={homes}
            rules={rules}
            focused={focused}
            selected={selected}
            only={only}
            wideInset={WIDE_INSET}
            onFocus={setFocused}
          />

          <div className="pointer-events-none absolute inset-x-3 top-3 sm:inset-x-auto sm:start-4 sm:top-4 sm:w-[21rem]">
            <div className="hus-card pointer-events-auto flex max-h-[calc(100dvh-11rem)] flex-col gap-3 overflow-y-auto p-3">
              <Field>
                <FieldLabel className="px-1 text-base font-extrabold">
                  Where do you want to go?
                </FieldLabel>
                <Combobox
                  value={focused}
                  onValueChange={(code) => setFocused(typeof code === "string" ? code : null)}
                  itemToLabel={(code) => countryName(String(code))}
                  filter={countryFilter}
                  autoHighlight
                >
                  <ComboboxInput placeholder="Search a country" autoComplete="off" className="h-11" />
                  <ComboboxContent
                    sideOffset={6}
                    className="max-h-72 w-(--anchor-width) overflow-y-auto rounded-2xl border-2 border-(--hus-line) bg-(--ui-background) p-1.5"
                  >
                    <ComboboxEmpty className="text-sm text-(--ui-muted-foreground) not-empty:px-3 not-empty:py-2">
                      We don&apos;t have that one yet.
                    </ComboboxEmpty>
                    <ComboboxList>
                      {covered.map((country) => (
                        <ComboboxItem
                          key={country.code}
                          value={country.code}
                          label={country.name}
                          className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold data-highlighted:bg-(--ui-muted)"
                        >
                          <span aria-hidden="true" className="text-lg leading-none">
                            {country.flag}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{country.name}</span>
                          <span
                            aria-hidden="true"
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ background: requirementStyle[rules[country.code].requirement].swatch }}
                          />
                        </ComboboxItem>
                      ))}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
              </Field>

              <div className="flex flex-col gap-3 max-sm:hidden">
                <p className="rounded-2xl bg-(--ui-muted) px-3 py-2 text-sm">
                  <span aria-hidden="true">{passports.map(countryFlag).join(" ")} </span>
                  {passports.length > 1 ? "Your passports get" : "Your passport gets"} you into{" "}
                  <strong>
                    {easy} of {Object.keys(rules).length}
                  </strong>{" "}
                  of these places without a visa arranged in advance
                  {counted ? `, counting ${countedText(profile)}` : ""}.{" "}
                  <Button
                    data-variant="ghost"
                    onClick={onBack}
                    className="inline h-auto p-0 font-bold text-(--hus-accent) underline underline-offset-2 [--press:0px]"
                  >
                    {profile.held === undefined ? "Add visas you hold" : "Change what you hold"}
                  </Button>
                </p>

                <div role="group" aria-label="Show on the map" className="flex flex-wrap gap-1.5">
                  {REQUIREMENT_ORDER.filter((requirement) => counts.has(requirement)).map(
                    (requirement) => (
                      <Button
                        key={requirement}
                        aria-pressed={only === requirement}
                        onClick={() => setOnly(only === requirement ? null : requirement)}
                        className={`h-auto gap-1.5 rounded-full px-2.5 py-1 text-xs [--press:2px] ${
                          only === requirement ? "border-(--hus-accent) bg-(--hus-accent-surface)" : ""
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ background: requirementStyle[requirement].swatch }}
                        />
                        {requirementLabel[requirement]}
                        <span className="text-(--ui-muted-foreground)">{counts.get(requirement)}</span>
                      </Button>
                    ),
                  )}
                </div>
                <p className="px-1 text-xs text-(--ui-muted-foreground)">
                  Grey countries aren&apos;t in our data yet.
                </p>
              </div>
            </div>
          </div>

          <aside
            aria-label={focused ? `About ${countryName(focused)}` : "Countries you can choose"}
            className={`hus-card pointer-events-auto absolute flex min-h-0 flex-col overflow-hidden max-lg:inset-x-3 max-lg:bottom-3 max-lg:max-h-[55%] lg:inset-y-4 lg:end-4 lg:w-[23rem] ${
              focused ? "" : "max-lg:hidden"
            }`}
          >
            {focused ? (
              <>
                <div className="flex items-center justify-between gap-2 border-b-2 border-(--hus-line) px-2 py-1.5">
                  <Button data-variant="ghost" onClick={() => setFocused(null)} className="max-lg:hidden">
                    <ArrowLeftIcon aria-hidden="true" className="size-4" />
                    All countries
                  </Button>
                  {rules[focused] && !homes.includes(focused) ? (
                    <Button
                      data-variant={selected.includes(focused) ? undefined : "solid"}
                      disabled={!selected.includes(focused) && full}
                      onClick={() => toggle(focused)}
                      className="h-9 px-3 text-sm lg:hidden"
                    >
                      {selected.includes(focused) ? <CheckIcon aria-hidden="true" className="size-4" /> : <PlusIcon aria-hidden="true" className="size-4" />}
                      {selected.includes(focused) ? "Added. Remove" : "Add to trip"}
                    </Button>
                  ) : null}
                  <Button
                    data-variant="ghost"
                    aria-label="Close country details"
                    onClick={() => setFocused(null)}
                    className="ms-auto lg:hidden"
                  >
                    <XIcon aria-hidden="true" className="size-4" />
                  </Button>
                </div>
                <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4">
                  <CountryCard
                    key={focused}
                    code={focused}
                    passports={passports}
                    livesHere={focused === profile.residence && !passports.includes(focused)}
                    rule={rules[focused]}
                    onAboutYou={onBack}
                    policy={rules[focused] ? data.policies[rules[focused].policyId] : undefined}
                    selected={selected.includes(focused)}
                    full={full}
                    onToggle={() => toggle(focused)}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="border-b-2 border-(--hus-line) px-4 py-3">
                  <h2 className="font-extrabold">
                    {only ? requirementLabel[only] : "Easiest for you"}
                  </h2>
                  <p className="text-sm text-(--ui-muted-foreground)">
                    {listed.length} {listed.length === 1 ? "country" : "countries"}, easiest first
                  </p>
                </div>
                <ul className="min-h-0 flex-1 overflow-y-auto p-2">
                  {listed.map((country) => {
                    const rule = rules[country.code];
                    return (
                      <li key={country.code}>
                        <Button
                          data-variant="ghost"
                          onClick={() => setFocused(country.code)}
                          className="h-auto w-full justify-start gap-3 px-2 py-2 text-start font-bold whitespace-normal"
                        >
                          <span aria-hidden="true" className="text-2xl leading-none">
                            {country.flag}
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate">{country.name}</span>
                            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-semibold text-(--ui-muted-foreground)">
                              <span
                                aria-hidden="true"
                                className="size-2 shrink-0 rounded-full"
                                style={{ background: requirementStyle[rule.requirement].swatch }}
                              />
                              <span className="whitespace-nowrap">
                                {requirementLabel[rule.requirement]} · {stayText(rule.maxStayDays)}
                              </span>
                              {rule.conditional ? (
                                <span className="rounded-full bg-(--hus-success-surface) px-1.5 py-0.5 text-[0.65rem] font-extrabold whitespace-nowrap text-(--hus-success)">
                                  with what you hold
                                </span>
                              ) : null}
                            </span>
                          </span>
                          {selected.includes(country.code) ? (
                            <CheckIcon
                              aria-label="On your trip"
                              className="size-4 shrink-0 text-(--hus-accent)"
                              strokeWidth={3}
                            />
                          ) : null}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </aside>
        </div>

        <footer className="border-t-2 border-(--hus-line) bg-(--hus-paper) px-4 py-3">
          <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-3 max-sm:flex-col max-sm:items-stretch">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              {selected.length === 0 ? (
                <p className="text-sm text-(--ui-muted-foreground)">
                  {state.error ?? "Press a country, or search for one, then add it to your trip."}
                </p>
              ) : (
                <ol aria-label="Your trip" className="flex min-w-0 flex-wrap items-center gap-2">
                  {selected.map((code, index) => (
                    <li
                      key={code}
                      className="hus-pop flex min-w-0 items-center gap-1 rounded-full bg-(--hus-accent-surface) py-1 ps-1.5 pe-1 text-sm font-extrabold"
                    >
                      <span
                        aria-hidden="true"
                        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--hus-accent) text-xs text-(--ui-primary-foreground)"
                      >
                        {index + 1}
                      </span>
                      <Button
                        data-variant="ghost"
                        onClick={() => setFocused(code)}
                        aria-label={`Show ${countryName(code)} on the map`}
                        className="h-auto min-w-0 px-1.5 py-0.5"
                      >
                        <span aria-hidden="true">{countryFlag(code)}</span>
                        <span className="truncate">{countryName(code)}</span>
                      </Button>
                      <Button
                        data-variant="ghost"
                        aria-label={`Remove ${countryName(code)} from the trip`}
                        onClick={() => toggle(code)}
                        className="size-7 shrink-0 rounded-full p-0"
                      >
                        <XIcon aria-hidden="true" className="size-4" />
                      </Button>
                    </li>
                  ))}
                </ol>
              )}
              {selected.length > 0 && state.error ? (
                <p role="alert" className="text-sm text-(--ui-destructive)">
                  {state.error}
                </p>
              ) : null}
            </div>
            <Button
              type="submit"
              data-variant="solid"
              className="h-12 min-w-40 px-8 text-base"
              disabled={selected.length === 0 || pending}
              focusableWhenDisabled
            >
              {pending ? "Starting…" : "Start planning"}
            </Button>
          </div>
        </footer>
      </form>
    </SourcesProvider>
  );
}
