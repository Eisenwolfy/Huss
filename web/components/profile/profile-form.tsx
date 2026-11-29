"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { CheckIcon, PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@ui-sdk/react/combobox";
import { DateInput } from "@ui-sdk/react/date-input";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import type { ProfileSaved } from "@/app/actions/profile";
import { countries, countryFilter, countryFlag, countryName, passports as passportCountries } from "@/lib/countries";
import {
  ISSUER_GROUP_NAME,
  MAX_HELD,
  MAX_PASSPORTS,
  documentKey,
  hasExpired,
  type HeldDocument,
  type TravellerProfile,
} from "@/lib/visa/profile";

const KIND_NAME: Record<HeldDocument["kind"], string> = { visa: "Visa", residence_permit: "Residence permit" };

const SCHENGEN = "schengen";
const issuerName = (issuer: string) =>
  issuer in ISSUER_GROUP_NAME ? ISSUER_GROUP_NAME[issuer as keyof typeof ISSUER_GROUP_NAME] : countryName(issuer);
const issuerFlag = (issuer: string) => (issuer in ISSUER_GROUP_NAME ? "🇪🇺" : countryFlag(issuer));

const never = () => () => {};
const pad = (n: number) => String(n).padStart(2, "0");
function useToday() {
  return useSyncExternalStore(
    never,
    () => {
      const now = new Date();
      return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    },
    () => null,
  );
}

const EARLIEST = "2000-01-01";
const yearsOn = (day: string, years: number) => `${Number(day.slice(0, 4)) + years}${day.slice(4)}`;

type Option = { code: string; name: string; flag: string };

function CountrySelect({
  label,
  options,
  value,
  onChange,
  placeholder = "Search a country",
  hideLabel = false,
}: {
  label: string;
  options: readonly Option[];
  value: string | null;
  onChange: (code: string | null) => void;
  placeholder?: string;
  hideLabel?: boolean;
}) {
  const nameOf = (code: unknown) => options.find((option) => option.code === code)?.name ?? "";
  return (
    <Field className="min-w-0 flex-1">
      <FieldLabel className={hideLabel ? "sr-only" : "text-sm font-bold"}>{label}</FieldLabel>
      <Combobox
        value={value}
        onValueChange={(code) => onChange(typeof code === "string" ? code : null)}
        itemToLabel={nameOf}
        filter={countryFilter}
        autoHighlight
      >
        <ComboboxInput placeholder={placeholder} autoComplete="off" className="h-11 w-full" />
        <ComboboxContent
          sideOffset={6}
          className="max-h-72 w-(--anchor-width) overflow-y-auto rounded-2xl border-2 border-(--hus-line) bg-(--ui-background) p-1.5"
        >
          <ComboboxEmpty className="text-sm text-(--ui-muted-foreground) not-empty:px-3 not-empty:py-2">
            No country by that name.
          </ComboboxEmpty>
          <ComboboxList>
            {options.map((option) => (
              <ComboboxItem
                key={option.code}
                value={option.code}
                label={option.name}
                className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold data-highlighted:bg-(--ui-muted)"
              >
                <span aria-hidden="true" className="text-lg leading-none">
                  {option.flag}
                </span>
                <span className="min-w-0 flex-1 truncate">{option.name}</span>
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}

function Either({
  label,
  yes,
  no,
  value,
  onChange,
}: {
  label: string;
  yes: string;
  no: string;
  value: boolean | undefined;
  onChange: (value: boolean | undefined) => void;
}) {
  const chip = (on: boolean) =>
    `h-auto rounded-full px-3 py-1.5 text-sm [--press:2px] ${on ? "border-(--hus-accent) bg-(--hus-accent-surface)" : ""}`;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      <Button aria-pressed={value === true} className={chip(value === true)} onClick={() => onChange(value === true ? undefined : true)}>
        {yes}
      </Button>
      <Button aria-pressed={value === false} className={chip(value === false)} onClick={() => onChange(value === false ? undefined : false)}>
        {no}
      </Button>
    </div>
  );
}

const allCountries: Option[] = countries;
const groupOption: Option = { code: SCHENGEN, name: "Schengen area (I don't know which country)", flag: "🇪🇺" };

export function ProfileForm({
  name,
  profile: saved,
  save,
}: {
  name: string;
  profile: TravellerProfile;
  save: (profile: TravellerProfile) => Promise<ProfileSaved>;
}) {
  const [profile, setProfile] = useState<TravellerProfile>(saved);
  const [status, setStatus] = useState<{ kind: "idle" | "saved" | "error"; text?: string }>({ kind: "idle" });
  const [saving, startSaving] = useTransition();
  const [newIssuer, setNewIssuer] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<HeldDocument["kind"]>("visa");
  const today = useToday();
  const latest = today ? yearsOn(today, 15) : undefined;

  const change = (next: TravellerProfile) => {
    setProfile(next);
    setStatus({ kind: "idle" });
  };

  const { passports } = profile;
  const held = profile.held ?? [];
  const firstName = name.split(" ")[0];

  function addPassport(code: string | null) {
    if (!code || passports.includes(code) || passports.length >= MAX_PASSPORTS) return;
    change({ ...profile, passports: [...passports, code] });
  }
  function removePassport(code: string) {
    const details = { ...profile.passportDetails };
    delete details[code];
    change({ ...profile, passports: passports.filter((item) => item !== code), passportDetails: details });
  }
  function setPassportExpiry(code: string, date: string | null) {
    const details = { ...profile.passportDetails };
    if (date) details[code] = { validUntil: date };
    else delete details[code];
    change({ ...profile, passportDetails: details });
  }

  function setDocument(key: string, next: HeldDocument | null) {
    change({
      ...profile,
      held: held.flatMap((document) => (documentKey(document) === key ? (next ? [next] : []) : [document])),
    });
  }
  const duplicate = Boolean(newIssuer && held.some((document) => documentKey(document) === documentKey({ issuer: newIssuer, kind: newKind })));
  function addDocument() {
    if (!newIssuer || duplicate || held.length >= MAX_HELD) return;
    change({ ...profile, held: [...held, { issuer: newIssuer, kind: newKind }] });
    setNewIssuer(null);
  }

  const livesOnPermit =
    profile.residence && !passports.includes(profile.residence) && !held.some((document) => document.issuer === profile.residence)
      ? profile.residence
      : null;

  function submit() {
    startSaving(async () => {
      const details = Object.fromEntries(
        Object.entries(profile.passportDetails ?? {}).filter(([code, value]) => passports.includes(code) && value.validUntil),
      );
      const result = await save({
        ...profile,
        passportDetails: Object.keys(details).length ? details : undefined,
      }).catch(() => ({ ok: false as const, error: "It couldn't be saved. Check your connection and try again." }));
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", text: result.error });
    });
  }

  return (
    <form
      className="flex flex-col gap-8"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-2">
        <h1 className="hus-display text-4xl">Your profile</h1>
        <p className="max-w-xl text-(--ui-muted-foreground)">
          {firstName}, this is what Huss knows about you. It is used for every trip, so you are asked once. Huss keeps only
          countries and dates here: no passport numbers, no scans.
        </p>
      </div>

      <section aria-labelledby="passports-title" className="hus-card flex flex-col gap-4 p-5">
        <div>
          <h2 id="passports-title" className="text-xl font-extrabold">
            Passports
          </h2>
          <p className="text-sm text-(--ui-muted-foreground)">
            Every passport you hold. Huss shows the best each one gets you. Many countries want a passport that lasts months
            beyond your trip, so the expiry date saves you a question on every plan.
          </p>
        </div>
        {passports.length === 0 ? (
          <p className="rounded-2xl bg-(--ui-muted) px-3 py-2.5 text-sm">No passport yet. Add the one you travel with.</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {passports.map((code) => {
              const until = profile.passportDetails?.[code]?.validUntil ?? null;
              const expired = Boolean(today && until && until < today);
              return (
                <li key={code} className="hus-tile flex flex-wrap items-center gap-x-4 gap-y-2 p-3.5">
                  <span aria-hidden="true" className="text-3xl leading-none">
                    {countryFlag(code)}
                  </span>
                  <span className="min-w-32 flex-1 font-extrabold">{countryName(code)}</span>
                  <Field className="flex flex-row flex-wrap items-center gap-2">
                    <FieldLabel className="text-sm">Expires</FieldLabel>
                    <DateInput
                      aria-label={`${countryName(code)} passport expires`}
                      value={until}
                      min={EARLIEST}
                      max={latest}
                      onValueChange={(date) => setPassportExpiry(code, date ?? null)}
                    />
                  </Field>
                  {expired ? <Expired passport /> : null}
                  <Button data-variant="ghost" aria-label={`Remove the ${countryName(code)} passport`} onClick={() => removePassport(code)}>
                    <Trash2Icon aria-hidden="true" className="size-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {passports.length < MAX_PASSPORTS ? (
          <CountrySelect
            key={passports.join(",")}
            label={passports.length ? "Add another passport" : "Add a passport"}
            options={passportCountries.filter((country) => !passports.includes(country.code))}
            value={null}
            onChange={addPassport}
          />
        ) : (
          <p className="text-sm text-(--ui-muted-foreground)">That&apos;s the most Huss can count at once.</p>
        )}
      </section>

      <section aria-labelledby="live-title" className="hus-card flex flex-col gap-4 p-5">
        <div>
          <h2 id="live-title" className="text-xl font-extrabold">
            Where you live
          </h2>
          <p className="text-sm text-(--ui-muted-foreground)">
            It decides which consulate you apply at, and some countries have easier rules for residents of certain places.
          </p>
        </div>
        <CountrySelect
          label="Country you live in"
          hideLabel
          options={allCountries}
          value={profile.residence ?? null}
          onChange={(code) => change({ ...profile, residence: code ?? undefined })}
        />
        {livesOnPermit ? (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-(--hus-accent-surface) px-3 py-2.5 text-sm">
            <p className="min-w-0 flex-1">
              Do you live in {countryName(livesOnPermit)} on a residence permit or a long-stay visa? Add it: it often opens
              easier routes.
            </p>
            <Button onClick={() => change({ ...profile, held: [...held, { issuer: livesOnPermit, kind: "residence_permit" }] })}>
              <PlusIcon aria-hidden="true" className="size-4" />
              Add my permit
            </Button>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="held-title" className="hus-card flex flex-col gap-4 p-5">
        <div>
          <h2 id="held-title" className="text-xl font-extrabold">
            Visas and residence permits you hold
          </h2>
          <p className="text-sm text-(--ui-muted-foreground)">
            From any country. A visa you already hold for a place means nothing new to apply for there, and a valid Schengen,
            US or UK visa opens easier routes into many others.
          </p>
        </div>

        {held.length > 0 ? (
          <ul className="flex flex-col gap-2.5">
            {held.map((document) => {
              const key = documentKey(document);
              const about = `${issuerName(document.issuer)} ${KIND_NAME[document.kind].toLowerCase()}`;
              const expired = Boolean(today && hasExpired(document, today));
              return (
                <li key={key} className="hus-tile flex flex-col gap-3 p-3.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span aria-hidden="true" className="text-3xl leading-none">
                      {issuerFlag(document.issuer)}
                    </span>
                    <div className="min-w-32 flex-1">
                      <h3 className="font-extrabold">{issuerName(document.issuer)}</h3>
                      <p className="text-sm text-(--ui-muted-foreground)">{KIND_NAME[document.kind]}</p>
                    </div>
                    <Field className="flex flex-row flex-wrap items-center gap-2">
                      <FieldLabel className="text-sm">Valid until</FieldLabel>
                      <DateInput
                        aria-label={`${about} valid until`}
                        value={document.validUntil ?? null}
                        min={EARLIEST}
                        max={latest}
                        onValueChange={(date) => setDocument(key, { ...document, validUntil: date ?? undefined })}
                      />
                    </Field>
                    {expired ? <Expired /> : null}
                    <Button data-variant="ghost" aria-label={`Remove the ${about}`} onClick={() => setDocument(key, null)}>
                      <Trash2Icon aria-hidden="true" className="size-4" />
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-x-6 gap-y-2">
                    {document.kind === "visa" ? (
                      <Either
                        label={`Entries the ${about} allows`}
                        yes="Several entries"
                        no="One entry"
                        value={document.multipleEntry}
                        onChange={(multipleEntry) => setDocument(key, { ...document, multipleEntry })}
                      />
                    ) : null}
                    <Either
                      label={`Whether the ${about} has been used`}
                      yes="Used to enter already"
                      no="Not used yet"
                      value={document.used}
                      onChange={(used) => setDocument(key, { ...document, used })}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <label data-slot="label" className="flex items-center gap-2.5 rounded-2xl bg-(--ui-muted) px-3 py-2.5 text-sm">
            <Checkbox
              checked={profile.held !== undefined}
              onCheckedChange={(checked) => change({ ...profile, held: checked === true ? [] : undefined })}
            >
              <CheckboxIndicator>
                <CheckIcon aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            I don&apos;t hold any visa or residence permit right now
          </label>
        )}

        <div role="group" aria-label="Add a visa or permit" className="flex flex-col gap-3 rounded-2xl border-2 border-dashed border-(--hus-line) p-3.5">
          <div className="flex flex-wrap items-end gap-3">
            <CountrySelect
              label="Issued by"
              options={[groupOption, ...allCountries]}
              value={newIssuer}
              onChange={setNewIssuer}
              placeholder="Search any country"
            />
            <div role="group" aria-label="Kind" className="flex gap-2">
              {(["visa", "residence_permit"] as const).map((kind) => (
                <Button
                  key={kind}
                  aria-pressed={newKind === kind}
                  onClick={() => setNewKind(kind)}
                  className={newKind === kind ? "border-(--hus-accent) bg-(--hus-accent-surface)" : ""}
                >
                  {KIND_NAME[kind]}
                </Button>
              ))}
            </div>
            <Button data-variant="solid" disabled={!newIssuer || duplicate} focusableWhenDisabled onClick={addDocument}>
              <PlusIcon aria-hidden="true" className="size-4" />
              Add
            </Button>
          </div>
          {duplicate ? <p className="text-sm text-(--ui-muted-foreground)">That one is already in your list.</p> : null}
        </div>
      </section>

      <div className="sticky bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl border-2 border-(--hus-line) bg-(--ui-background) px-5 py-3.5">
        <p role="status" className={`min-w-0 flex-1 text-sm ${status.kind === "error" ? "font-bold text-(--ui-destructive)" : "text-(--ui-muted-foreground)"}`}>
          {status.kind === "saved"
            ? "Saved. Your trips use it from now on."
            : status.kind === "error"
              ? status.text
              : passports.length === 0
                ? "Add at least one passport to save."
                : "Nothing changes until you save."}
        </p>
        <Button
          type="submit"
          data-variant="solid"
          className="h-12 min-w-36 px-8 text-base"
          disabled={passports.length === 0 || saving}
          focusableWhenDisabled
          pendingAnnouncement="Saving"
        >
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

function Expired({ passport = false }: { passport?: boolean }) {
  return (
    <span className="flex items-center gap-1 rounded-2xl bg-(--hus-danger-surface) px-2.5 py-1 text-xs font-extrabold text-(--ui-destructive)">
      <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {passport ? "Expired: you need a new passport before you travel" : "Expired: Huss does not count it for any trip"}
    </span>
  );
}
