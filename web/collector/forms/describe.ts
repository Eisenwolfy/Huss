import { mapName, normalizeName } from "@/collector/extract/names";
import { countryName } from "@/lib/countries";
import type { FormFile, FormKind } from "@/lib/forms/schema";

const text = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function fileWords(address: string): string {
  const [path, query = ""] = address.split("#")[0].split(/\?([\s\S]*)/);
  const tail = `${path.split("/").pop() ?? ""} ${query}`;
  let decoded = tail;
  try {
    decoded = decodeURIComponent(tail);
  } catch {
  }
  return decoded.replace(/\.(?:pdf|docx?|rtf|odt)\b/gi, " ").replace(/[-_.+=&]+/g, " ").replace(/\s+/g, " ").trim();
}

const LONG_STAY: [RegExp, string][] = [
  [/\b(?:work(?:ing)?|employment|labou?r|job ?seeker) ?(?:permits?|visas?|pass(?:es)?|authori[sz]ations?|cards?)\b/, "a work permit or visa"],
  [/\b(?:student|study|studies|scholar|trainee|intern(?:ship)?) ?(?:permits?|visas?|pass(?:es)?)\b/, "a student permit or visa"],
  [/\bresiden(?:ce|cy|t) ?(?:permits?|cards?|visas?|titles?|status)\b|\b(?:temporary|permanent) residen(?:ce|cy|ts?)\b/, "a residence permit"],
  [/(?<!non ?)\bimmigrant visas?\b|\bimmigration visas?\b|\bsettlement\b|\bnaturali[sz]ation\b|\bcitizenship\b/, "immigration or citizenship"],
  [/\blong ?(?:stay|term)\b|\bnational visas?\b|\b(?:type|category) d\b|\bd visas?\b|\bvisa d\b/, "a long-stay visa"],
  [/\bfamily (?:reunification|reunion)\b|\basylum\b|\brefugee\b/, "family reunification or asylum"],
  [/разрешени\S* на (?:работу|проживание)|вид на жительство|\bpermis de travail\b|\btitre de s[eé]jour\b|\baufenthalts(?:titel|erlaubnis)\b|\bpermiso de (?:trabajo|residencia)\b/, "a work or residence permit"],
];
const SHORT_STAY_WORDS = /\b(?:tourist|tourism|visitors?|visit|short ?stay|transit|business|schengen)\b/;

const EXTENSION = /\bextension\b|\bextend(?:ing)?\b|\bprolong(?:ation)?\b|\brenewal of (?:a |the )?(?:visa|stay)\b|продлени/;
const ATTACHMENT =
  /\bwithdraw(?:al)?\b|\bcover (?:page|sheet)\b|\bcheck ?list\b|\bitinerary\b|\bwork history\b|\bappeal\b|\bcomplaint\b|\bauthori[sz]ation letter\b|\bregistration\b|\breceipt\b|\bfeedback\b|\bconsent\b/;
const INVITATION =
  /\binvitations?\b|\binvit(?:e|ing)\b|\bsponsor(?:ship)?\b|\bguarant(?:ee|or)\b|\bundertaking\b|\bassumption of responsibility\b|\bhost(?:ing)?\b|\bprivate accommodation\b|\bverpflichtungserkl[aä]rung\b|\battestation d ?accueil\b|приглашени/;
const APPLICATION =
  /\bvisa applications?\b|\bapplications? (?:form )?(?:for|of) (?:\w+ ){0,5}?(?:visas?|entry permits?|e ?visas?)\b|\bvisa (?:application )?forms?\b|\bentry permit\b|\bvisa on arrival\b|визов\S* анкет|анкета|\bdemande de visa\b|\bsolicitud de visad?o\b|\bantrag auf erteilung\b|\bvisumantrag\b|\bpermohonan visa\b|\bvize ba[sş]vuru\b|申请表|申請書|신청서/;

export type KindReading = { kind: FormKind; why: string; certain: boolean };

export function kindFromWords({ label = "", address = "", header = [] }: { label?: string; address?: string; header?: readonly string[] }): KindReading {
  const name = fileWords(address);
  const named = [label, name].map(text).filter(Boolean);
  const lines = header.slice(0, 5).map(text).filter((line) => line.length <= 160);
  const titles = lines.slice(0, 4).filter((line) => line.length <= 100 && !/\d/.test(line));

  for (const [pattern, what] of LONG_STAY) {
    const inName = named.find((part) => pattern.test(part));
    if (inName) return { kind: "long_stay", certain: true, why: `"${[label, name].find((part) => pattern.test(text(part)))!.trim().slice(0, 80)}" is about ${what}` };
    const inHeader = titles.find((line) => pattern.test(line) && !SHORT_STAY_WORDS.test(line));
    if (inHeader) return { kind: "long_stay", certain: true, why: `the form's first lines say "${inHeader.slice(0, 80)}", which is about ${what}` };
  }
  for (const parts of [named, lines.slice(0, 3)]) {
    const first = (pattern: RegExp) => parts.find((part) => pattern.test(part));
    if (first(EXTENSION)) return { kind: "extension", certain: true, why: `"${first(EXTENSION)!.slice(0, 80)}"` };
    if (first(ATTACHMENT)) return { kind: "other", certain: true, why: `"${first(ATTACHMENT)!.slice(0, 80)}" goes with an application and is not one` };
    if (first(INVITATION)) return { kind: "invitation", certain: true, why: `"${first(INVITATION)!.slice(0, 80)}"` };
    if (first(APPLICATION)) return { kind: "short_stay_application", certain: true, why: `"${first(APPLICATION)!.slice(0, 80)}"` };
  }
  return { kind: "other", certain: false, why: "its name does not say what it is for" };
}

const SCRIPTS: [string, RegExp][] = [
  ["hy", /\p{Script=Armenian}/gu],
  ["el", /\p{Script=Greek}/gu],
  ["ka", /\p{Script=Georgian}/gu],
  ["he", /\p{Script=Hebrew}/gu],
  ["th", /\p{Script=Thai}/gu],
  ["ko", /\p{Script=Hangul}/gu],
  ["km", /\p{Script=Khmer}/gu],
  ["lo", /\p{Script=Lao}/gu],
  ["my", /\p{Script=Myanmar}/gu],
  ["si", /\p{Script=Sinhala}/gu],
  ["bn", /\p{Script=Bengali}/gu],
  ["hi", /\p{Script=Devanagari}/gu],
  ["ta", /\p{Script=Tamil}/gu],
];
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HAN = /\p{Script=Han}/gu;
const WORDS: [string, RegExp[]][] = [
  ["en", [/\bsurname\b/, /\bfamily name\b/, /\bgiven names?\b/, /\bdate of birth\b/, /\bnationality\b/, /\bpassport\b/, /\bsignature\b/, /\bplace of birth\b/]],
  ["fr", [/\bpr[eé]nom/, /\bdate de naissance\b/, /\bnationalit[eé]\b/, /\bpasseport\b/, /\blieu de naissance\b/, /\bnom de famille\b/]],
  ["de", [/\bfamilienname\b/, /\bvorname/, /\bgeburtsdatum\b/, /\bstaatsangeh[oö]rigkeit\b/, /\breisepass\b/, /\bunterschrift\b/]],
  ["es", [/\bapellidos?\b/, /\bfecha de nacimiento\b/, /\bnacionalidad\b/, /\bpasaporte\b/, /\bfirma\b/, /\blugar de nacimiento\b/]],
  ["pt", [/\bapelido\b/, /\bsobrenome\b/, /\bdata de nascimento\b/, /\bnacionalidade\b/, /\bpassaporte\b/, /\bassinatura\b/]],
  ["it", [/\bcognome\b/, /\bdata di nascita\b/, /\bcittadinanza\b/, /\bpassaporto\b/, /\bluogo di nascita\b/]],
  ["tr", [/\bsoyad[ıi]/, /\bdo[gğ]um tarihi\b/, /\buyru[gğ]u/, /\bpasaport\b/, /\bimza/, /\bdo[gğ]um yeri\b/]],
  ["nl", [/\bachternaam\b/, /\bvoorna(?:am|men)\b/, /\bgeboortedatum\b/, /\bnationaliteit\b/, /\bhandtekening\b/]],
  ["pl", [/\bnazwisko\b/, /\bdata urodzenia\b/, /\bobywatelstwo\b/, /\bpodpis\b/, /\bpaszport/]],
  ["ms", [/\btarikh lahir\b/, /\bwarganegara\b/, /\btandatangan\b/, /\bpasport\b/, /\bpermohonan\b/, /\bborang\b/]],
  ["id", [/\btanggal lahir\b/, /\bkewarganegaraan\b/, /\btanda tangan\b/, /\bpaspor\b/]],
  ["vi", [/\bngày sinh\b/, /\bquốc tịch\b/, /\bhộ chiếu\b/, /\bhọ tên\b/]],
  ["ro", [/\bprenume/, /\bdata na[sș]terii\b/, /\bcet[aă][tț]eni[ae]\b/, /\bsemn[aă]tura\b/]],
  ["ru", [/фамилия/, /дата рождения/, /гражданство/, /паспорт/, /подпись/, /место рождения/]],
  ["uk", [/прізвище/, /дата народження/, /громадянство/, /підпис/]],
  ["mn", [/овог/, /иргэншил/, /төрсөн/, /гарын үсэг/]],
  ["kk", [/тегі/, /азаматтығы/, /туған күні/, /қолы/]],
  ["ar", [/الاسم/, /تاريخ الميلاد/, /الجنسية/, /جواز/, /التوقيع/]],
  ["fa", [/نام خانوادگی/, /تاریخ تولد/, /تابعیت/, /گذرنامه/, /امضا/]],
];

export function detectLanguages(raw: string): string[] {
  const sample = raw.normalize("NFKC").slice(0, 60_000);
  const lower = sample.toLowerCase();
  const found: string[] = [];
  for (const [code, patterns] of WORDS) {
    if (patterns.filter((pattern) => pattern.test(lower)).length >= 2) found.push(code);
  }
  for (const [code, pattern] of SCRIPTS) {
    if ((sample.match(pattern)?.length ?? 0) >= 20) found.push(code);
  }
  const kana = sample.match(KANA)?.length ?? 0;
  const han = sample.match(HAN)?.length ?? 0;
  if (kana >= 10) found.push("ja");
  else if (han >= 20) found.push("zh");
  return [...new Set(found)];
}

const LANGUAGE_NAMES: Record<string, string> = {
  english: "en", french: "fr", german: "de", spanish: "es", portuguese: "pt", italian: "it", turkish: "tr", russian: "ru",
  ukrainian: "uk", chinese: "zh", japanese: "ja", korean: "ko", arabic: "ar", greek: "el", armenian: "hy", georgian: "ka",
  persian: "fa", farsi: "fa", hebrew: "he", thai: "th", vietnamese: "vi", malay: "ms", indonesian: "id", mongolian: "mn",
  kazakh: "kk", polish: "pl", dutch: "nl", romanian: "ro", hindi: "hi", bengali: "bn", khmer: "km", lao: "lo", burmese: "my",
};

export function languagesNamed(...parts: string[]): string[] {
  const found: string[] = [];
  for (const word of text(parts.join(" ")).split(/[^\p{L}]+/u)) {
    const code = LANGUAGE_NAMES[word];
    if (code && !found.includes(code)) found.push(code);
  }
  return found;
}

export function languageCode(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (LANGUAGE_NAMES[value]) return LANGUAGE_NAMES[value];
  if (!/^[a-z]{2,3}$/.test(value)) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(value) !== value ? value : null;
  } catch {
    return null;
  }
}

const squeezed = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

function countriesNamed(value: string, codes: readonly string[]): string[] {
  const plain = ` ${normalizeName(value)} `;
  return codes.filter((code) => plain.includes(` ${normalizeName(countryName(code))} `));
}

export type Scope = Pick<FormFile, "destinations" | "generic" | "scopeFrom"> & { notes: string[] };

export function decideScope({
  policy,
  listed,
  header = "",
  formText = "",
  claimed = [],
  context = "",
}: {
  policy: { id: string; destinations: readonly string[] };
  listed: readonly string[];
  header?: string;
  formText?: string;
  claimed?: readonly { country: string; quote: string }[];
  context?: string;
}): Scope {
  const inPolicy = (code: string) => policy.destinations.includes(code);
  const notes: string[] = [];
  const whole = squeezed(`${header}\n${formText}`);
  const named = new Set<string>();
  const outside = new Set<string>();
  for (const code of countriesNamed(header, policy.destinations)) named.add(code);
  for (const claim of claimed) {
    const quote = squeezed(claim.quote);
    const match = /^[A-Za-z]{2}$/.test(claim.country.trim()) ? null : mapName(claim.country);
    const codes = match ? (match.kind === "country" ? match.codes : []) : [claim.country.trim().toUpperCase()];
    if (codes.length !== 1) continue;
    if (quote.length < 3 || !whole.includes(quote)) {
      notes.push(`The model read the form as ${countryName(codes[0])}'s, but the words it gave for that are not on the form: not used.`);
      continue;
    }
    (inPolicy(codes[0]) ? named : outside).add(codes[0]);
  }
  const foreign = [...outside].filter((code) => !named.has(code));

  if (listed.length) {
    const destinations = listed.filter(inPolicy).sort();
    const others = [...named].filter((code) => !destinations.includes(code));
    if (others.length) notes.push(`The form names ${others.map(countryName).join(", ")}, but the source list says its page is about ${destinations.map(countryName).join(", ")}.`);
    return { destinations, generic: false, scopeFrom: "source_list", notes };
  }
  if (policy.destinations.length === 1) {
    if (foreign.length) notes.push(`The form names ${foreign.map(countryName).join(", ")}, which this policy does not cover: check that it is a form for ${countryName(policy.destinations[0])}.`);
    return { destinations: [...policy.destinations], generic: false, scopeFrom: "policy", notes };
  }
  if (named.size) return { destinations: [...named].sort(), generic: false, scopeFrom: "form_text", notes };

  const hinted = countriesNamed(context, policy.destinations);
  notes.push(
    `Found on a page about all ${policy.destinations.length} countries of ${policy.id}, and nothing on the form says which country published it. ` +
      "Recorded as the common form, not as any one country's: a country's consulates may use their own layout." +
      (hinted.length
        ? ` The page's publisher or title names ${hinted.map(countryName).join(", ")}: if the page is theirs, give it \`destinations\` in the source list.`
        : ""),
  );
  return { destinations: [], generic: true, scopeFrom: "none", notes };
}

export function fileKind(data: Uint8Array, address = "", contentType = ""): "pdf" | "docx" | "doc" | "rtf" | "odt" | null {
  const head = String.fromCharCode(...data.slice(0, 8));
  const extension = /\.([a-z0-9]{2,5})(?:[?#].*)?$/i.exec(address)?.[1].toLowerCase() ?? "";
  if (head.startsWith("%PDF")) return "pdf";
  if (head.startsWith("{\\rtf")) return "rtf";
  if (head.startsWith("ÐÏ\u0011à")) return "doc";
  if (head.startsWith("PK\u0003\u0004")) return extension === "odt" || /opendocument/.test(contentType) ? "odt" : "docx";
  return null;
}
