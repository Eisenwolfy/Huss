import { countries } from "@/lib/countries";
import { ISSUER_GROUP_MEMBERS } from "@/lib/visa/profile";
import { ISSUER_GROUPS } from "@/lib/visa/schema";

export function normalizeName(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’'`´ʼ]/g, "")
    .replace(/&/g, " and ")
    .toLowerCase()
    .replace(/\bst\.?\s/g, "saint ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const ALIASES =
  "AE:uae|emirates|u a e" +
  "#AG:antigua" +
  "#BA:bosnia|bosnia herzegovina" +
  "#BN:brunei darussalam|nation of brunei|negara brunei darussalam" +
  "#BO:plurinational state of bolivia" +
  "#BQ:bonaire|bonaire sint eustatius and saba" +
  "#CD:democratic republic of the congo|democratic republic of congo|dr congo|d r congo|dr of congo|dr of the congo|drc|congo kinshasa|congo democratic republic|congo democratic republic of the|congo dem rep|congo the democratic republic of the" +
  "#CG:republic of the congo|republic of congo|congo brazzaville|congo republic of the|congo rep|congo republic of" +
  "#CH:swiss confederation" +
  "#CI:ivory coast|cote d ivoire" +
  "#CN:peoples republic of china|pr china|p r china|prc|mainland china|china peoples republic of|china mainland" +
  "#CV:cabo verde" +
  "#CZ:czech republic" +
  "#DO:dominican rep" +
  "#FK:falkland islands malvinas|falklands" +
  "#FM:federated states of micronesia|micronesia federated states of" +
  "#GB:uk|u k|great britain|britain|united kingdom of great britain and northern ireland" +
  "#GR:hellenic republic" +
  "#HK:hong kong sar|hong kong special administrative region|hksar|hong kong china|hong kong sar china|hong kong s a r" +
  "#KG:kyrgyz republic|kirghizia|kirgizstan" +
  "#KN:saint kitts|saint christopher and nevis" +
  "#KP:democratic peoples republic of korea|dprk|korea north|korea dpr|dpr korea|korea democratic peoples republic of" +
  "#KR:republic of korea|rok|korea south|korea republic of|korea rep|korea republic" +
  "#LA:lao pdr|lao peoples democratic republic|lao p d r" +
  "#MK:macedonia|northern macedonia|former yugoslav republic of macedonia|fyrom|fyr macedonia" +
  "#MM:burma|myanmar burma|union of myanmar|republic of the union of myanmar" +
  "#MX:united mexican states" +
  "#MO:macau|macao sar|macau sar|macao special administrative region|macau special administrative region|macao china|macao sar china|macau sar china|macao s a r" +
  "#NL:holland" +
  "#PS:palestinian territories|palestinian territory|palestinian authority|occupied palestinian territory|palestine state of" +
  "#RU:russian federation" +
  "#ST:sao tome" +
  "#SY:syrian arab republic" +
  "#SZ:swaziland" +
  "#TC:turks and caicos" +
  "#TL:east timor" +
  "#TR:turkey" +
  "#TT:trinidad" +
  "#TW:chinese taipei|taiwan province of china|republic of china taiwan|taiwan roc|taiwan republic of china|taiwan china" +
  "#US:usa|u s a|us|u s|united states of america|america united states of" +
  "#VA:holy see|vatican|vatican city state|holy see vatican city state|vatican holy see|holy see vatican" +
  "#VC:saint vincent" +
  "#VE:bolivarian republic of venezuela" +
  "#VG:virgin islands british" +
  "#VI:us virgin islands|united states virgin islands|virgin islands us|virgin islands u s" +
  "#VN:viet nam" +
  "#SA:ksa";

const DEMONYMS =
  "AD:andorran#AE:emirati|emirian#AF:afghan|afghani#AG:antiguan#AL:albanian#AM:armenian#AO:angolan#AR:argentine|argentinian|argentinean" +
  "#AT:austrian#AU:australian#AZ:azerbaijani|azeri#BA:bosnian#BB:barbadian|bajan#BD:bangladeshi#BE:belgian#BF:burkinabe#BG:bulgarian" +
  "#BH:bahraini#BI:burundian#BJ:beninese#BN:bruneian#BO:bolivian#BR:brazilian#BS:bahamian#BT:bhutanese#BW:botswanan|motswana|batswana" +
  "#BY:belarusian|belarussian#BZ:belizean#CA:canadian#CF:central african#CH:swiss#CI:ivorian#CL:chilean#CM:cameroonian#CN:chinese" +
  "#CO:colombian#CR:costa rican#CU:cuban#CV:cape verdean|cabo verdean#CY:cypriot#CZ:czech#DE:german#DJ:djiboutian#DK:danish#DZ:algerian" +
  "#EC:ecuadorian|ecuadorean#EE:estonian#EG:egyptian#ER:eritrean#ES:spanish#ET:ethiopian#FI:finnish#FJ:fijian#FR:french#GA:gabonese" +
  "#GB:british#GD:grenadian#GE:georgian#GH:ghanaian#GM:gambian#GN:guinean#GQ:equatorial guinean|equatoguinean#GR:greek#GT:guatemalan" +
  "#GW:bissau guinean#GY:guyanese#HN:honduran#HR:croatian#HT:haitian#HU:hungarian#ID:indonesian#IE:irish#IL:israeli#IN:indian#IQ:iraqi" +
  "#IR:iranian#IS:icelandic#IT:italian#JM:jamaican#JO:jordanian#JP:japanese#KE:kenyan#KG:kyrgyz|kyrgyzstani|kirghiz#KH:cambodian" +
  "#KI:kiribati#KM:comorian|comoran#KN:kittitian#KP:north korean#KR:south korean#KW:kuwaiti#KZ:kazakh|kazakhstani#LA:lao|laotian" +
  "#LB:lebanese#LC:saint lucian#LI:liechtensteiner#LK:sri lankan#LR:liberian#LS:basotho|mosotho#LT:lithuanian#LU:luxembourgish|luxembourger" +
  "#LV:latvian#LY:libyan#MA:moroccan#MC:monegasque|monacan#MD:moldovan#ME:montenegrin#MG:malagasy|madagascan#MH:marshallese" +
  "#MK:macedonian|north macedonian#ML:malian#MM:burmese|myanmar#MN:mongolian#MR:mauritanian#MT:maltese#MU:mauritian#MV:maldivian" +
  "#MW:malawian#MX:mexican#MY:malaysian#MZ:mozambican#NA:namibian#NE:nigerien#NG:nigerian#NI:nicaraguan#NL:dutch#NO:norwegian" +
  "#NP:nepali|nepalese#NR:nauruan#NZ:new zealander#OM:omani#PA:panamanian#PE:peruvian#PG:papua new guinean#PH:filipino|philippine" +
  "#PK:pakistani#PL:polish#PS:palestinian#PT:portuguese#PW:palauan#PY:paraguayan#QA:qatari#RO:romanian#RS:serbian#RU:russian#RW:rwandan" +
  "#SA:saudi|saudi arabian#SB:solomon islander#SC:seychellois#SD:sudanese#SE:swedish#SG:singaporean#SI:slovenian|slovene#SK:slovak|slovakian" +
  "#SL:sierra leonean#SM:sammarinese#SN:senegalese#SO:somali|somalian#SR:surinamese#SS:south sudanese#ST:sao tomean#SV:salvadoran|salvadorean" +
  "#SY:syrian#SZ:swazi|emaswati#TD:chadian#TG:togolese#TH:thai#TJ:tajik|tajikistani#TL:timorese|east timorese#TM:turkmen#TN:tunisian" +
  "#TO:tongan#TR:turkish#TT:trinidadian#TV:tuvaluan#TW:taiwanese#TZ:tanzanian#UA:ukrainian#UG:ugandan#US:american#UY:uruguayan" +
  "#UZ:uzbek|uzbekistani#VC:vincentian#VE:venezuelan#VN:vietnamese#VU:ni vanuatu|vanuatuan#WS:samoan#XK:kosovar|kosovan" +
  "#YE:yemeni|yemenite#ZA:south african#ZM:zambian#ZW:zimbabwean";

const AMBIGUOUS = new Set([
  "korea",
  "korean",
  "congo",
  "congolese",
  "dominican",
  "republic of china",
  "china republic of",
  "virgin islands",
  "america",
]);

const NOT_COUNTRIES = [
  "northern ireland",
  "northern cyprus",
  "turkish republic of northern cyprus",
  "new jersey",
  "new mexico",
  "new south wales",
  "south america",
  "north america",
  "latin america",
  "central america",
  "western australia",
  "south australia",
  "new guinea",
  "south american",
  "north american",
  "latin american",
  "central american",
];

const ABBREVIATIONS: Record<string, string> = {
  US: "US",
  USA: "US",
  UK: "GB",
  UAE: "AE",
  DRC: "CD",
  PRC: "CN",
  ROK: "KR",
  DPRK: "KP",
  KSA: "SA",
  EU: "eu",
  GCC: "gcc",
};

export type PlaceGroup = (typeof ISSUER_GROUPS)[number] | "eea" | "efta";

const EFTA = ["IS", "LI", "NO", "CH"];
export const GROUP_MEMBERS: Record<PlaceGroup, readonly string[]> = {
  ...ISSUER_GROUP_MEMBERS,
  eea: [...ISSUER_GROUP_MEMBERS.eu, "IS", "LI", "NO"],
  efta: EFTA,
};

const GROUP_NAMES: Record<string, PlaceGroup> = {
  eu: "eu",
  "european union": "eu",
  schengen: "schengen",
  gcc: "gcc",
  "gulf cooperation council": "gcc",
  "cooperation council for the arab states of the gulf": "gcc",
  eea: "eea",
  "european economic area": "eea",
  efta: "efta",
  "european free trade association": "efta",
};

function table(source: string) {
  const map = new Map<string, string>();
  for (const entry of source.split("#")) {
    const [code, names] = entry.split(":");
    for (const name of names.split("|")) map.set(name, code);
  }
  return map;
}

const byName = new Map<string, string>(countries.map((country) => [normalizeName(country.name), country.code]));
for (const [name, code] of table(ALIASES)) byName.set(name, code);
const byDemonym = table(DEMONYMS);

const STATE_WORDS =
  "republic|kingdom|state|commonwealth|principality|sultanate|federation|union|federal republic|federative republic|islamic republic|democratic republic|peoples republic|federal democratic republic|democratic socialist republic|socialist republic|arab republic|grand duchy|hashemite kingdom|co operative republic|cooperative republic|oriental republic|eastern republic|independent state|plurinational state|bolivarian republic|united republic|peoples democratic republic|emirate";
const STATE_PREFIX = new RegExp(`^(?:${STATE_WORDS}) of (?:the )?(.+)$`);
const STATE_SUFFIX = new RegExp(`^(.+?) (?:${STATE_WORDS}) of(?: the)?$`);

function lookupCountry(name: string): string | undefined {
  if (AMBIGUOUS.has(name)) return undefined;
  const direct = byName.get(name);
  if (direct) return direct;
  const inner = STATE_PREFIX.exec(name)?.[1] ?? STATE_SUFFIX.exec(name)?.[1];
  if (inner && !AMBIGUOUS.has(inner)) return byName.get(inner);
  const adjective = /^(.+) (?:republic|federation|confederation)$/.exec(name)?.[1];
  if (adjective && !AMBIGUOUS.has(adjective)) return byDemonym.get(adjective);
  return undefined;
}

export type NameMatch =
  | { kind: "country"; codes: string[]; spelledAs?: string }
  | { kind: "group"; group: PlaceGroup; codes: string[] }
  | { kind: "everyone" }
  | { kind: "rest" }
  | { kind: "none"; reason: string };

const NOT_ORDINARY =
  /\b(?:diplomatic|service|official|consular|special)(?: and| or)? (?:\w+ ){0,3}?(?:passports?|travel documents?)\b|\blaissez passer\b|\bseam[ae]ns?\b|\bcrew\b|\bdiplomats?\b/;
const LEADING = [
  /^(?:the|a|an|all|any|only|for|of|from)\s+/,
  /^(?:citizens?|nationals?|subjects?|passport holders?|passports?|people|persons?|travell?ers?|visitors?|tourists?) (?:of|from)\s+/,
  /^holders? of (?:an? |the |valid |ordinary |regular |national |biometric |e |electronic |normal |common )*passports? (?:of|from|issued by)\s+/,
  /^holders? of (?:an? |the |valid |ordinary |regular |national |biometric |e |electronic |normal |common )*/,
  /^(?:valid |ordinary |regular |national |biometric |normal |common )+/,
];
const TRAILING = [
  /\s+(?:only|too|also|the)$/,
  /\s+(?:ordinary |regular |national |biometric |normal |common |e |valid )*(?:citizens?|nationals?|passport holders?|passports?|holders?|subjects?|people|travell?ers?|visitors?|tourists?)$/,
  /\s+(?:ordinary|regular|national|biometric|normal|common)$/,
];

function stripAffixes(name: string) {
  let current = name;
  for (let pass = 0; pass < 4; pass += 1) {
    const before = current;
    for (const pattern of [...LEADING, ...TRAILING]) current = current.replace(pattern, "").trim();
    if (current === before) break;
  }
  return current;
}

const GROUP_SUFFIX = /\s+(?:member states?|member countries|member country|members?|states?|countries|country|area|zone)$/;

function lookupGroup(name: string): PlaceGroup | undefined {
  let current = name;
  for (let pass = 0; pass < 3; pass += 1) {
    const found = GROUP_NAMES[current];
    if (found) return found;
    const next = current.replace(GROUP_SUFFIX, "").replace(/^(?:the|a|an|any|all)\s+/, "");
    if (next === current) return undefined;
    current = next;
  }
  return GROUP_NAMES[current];
}

const EVERYONE =
  /^(?:all|any|every|everyone|everybody)(?: (?:foreign(?:ers?)?|foreign (?:citizens?|nationals?)|nationalit(?:y|ies)|countr(?:y|ies)|citizens?|nationals?|travell?ers?|visitors?|passport holders?|passports?|applicants?|tourists?))?$/;
const REST = /^(?:all |any )?(?:the )?(?:other|others|remaining|rest)\b|\bnot (?:listed|mentioned|included)\b|\bother (?:countries|nationalities|nationals|citizens)$/;

export function mapName(raw: string): NameMatch {
  const cleaned = raw.replace(/[*†‡§¹²³⁴⁵⁶⁷⁸⁹⁰]+/g, " ").replace(/\[\d+\]/g, " ").trim();
  if (!cleaned) return { kind: "none", reason: "empty" };
  const withoutBrackets = cleaned.replace(/\([^)]*\)/g, " ").trim();
  const forms = [...new Set([cleaned, withoutBrackets].map(normalizeName).filter(Boolean))];
  if (forms.length === 0) return { kind: "none", reason: "not a known country name" };

  for (const form of forms) {
    if (NOT_ORDINARY.test(form)) return { kind: "none", reason: "not an ordinary passport" };
  }
  for (const form of forms) {
    const names = [...new Set([form, stripAffixes(form)])];
    for (const name of names) {
      if (name.length < 2) continue;
      const country = lookupCountry(name) ?? byDemonym.get(name);
      if (country) return { kind: "country", codes: [country] };
      const group = lookupGroup(name);
      if (group) return { kind: "group", group, codes: [...GROUP_MEMBERS[group]] };
      if (REST.test(name)) return { kind: "rest" };
      if (EVERYONE.test(name)) return { kind: "everyone" };
    }
  }
  const last = stripAffixes(forms[forms.length - 1]);
  if (AMBIGUOUS.has(last)) return { kind: "none", reason: "could mean more than one country" };
  for (const form of forms) {
    const near = nearCountry(stripAffixes(form));
    if (near) return { kind: "country", codes: [near], spelledAs: raw.trim() };
  }
  return { kind: "none", reason: "not a known country name" };
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i += 1) {
    rows.push([i]);
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      if (i === 0) {
        rows[0][j] = j;
        continue;
      }
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, rows[i - 2][j - 2] + 1);
      rows[i][j] = value;
      best = Math.min(best, value);
    }
    if (i > 0 && best > max) return max + 1;
  }
  return rows[a.length][b.length];
}

function closest(word: string, candidates: Iterable<string>, max: number): string | undefined {
  let found: string | undefined;
  let distance = max + 1;
  let tied = false;
  for (const candidate of candidates) {
    const d = editDistance(word, candidate, distance);
    if (d < distance) {
      found = candidate;
      distance = d;
      tied = false;
    } else if (d === distance && candidate !== found) {
      tied = true;
    }
  }
  return found && !tied && distance <= max ? found : undefined;
}

const NAME_WORDS = new Set(
  [...byName.keys(), ...byDemonym.keys(), ...STATE_WORDS.split("|"), "the", "of", "and"].flatMap((name) => name.split(" ")),
);
const LONG_NAMES = [...byName.keys()].filter((name) => name.length >= 10);
const STATE_WITHOUT_OF = new RegExp(`^(?:${STATE_WORDS}) (?:the )?(.+)$`);

function plainLookup(name: string): string | undefined {
  if (AMBIGUOUS.has(name) || NOT_COUNTRIES.includes(name)) return undefined;
  const inner = STATE_WITHOUT_OF.exec(name)?.[1];
  return (
    lookupCountry(name) ??
    byDemonym.get(name) ??
    (inner && !AMBIGUOUS.has(inner) && !NOT_COUNTRIES.includes(inner) ? byName.get(inner) : undefined)
  );
}

function nearCountry(name: string): string | undefined {
  if (!name || AMBIGUOUS.has(name) || NOT_COUNTRIES.includes(name)) return undefined;
  if (name.split(" ").some((word) => AMBIGUOUS.has(word))) return undefined;
  const direct = plainLookup(name);
  if (direct) return direct;
  const words = name.split(" ");
  const fixed = words.map((word) => (word.length >= 6 && !NAME_WORDS.has(word) ? (closest(word, NAME_WORDS, 1) ?? word) : word));
  if (fixed.some((word, index) => word !== words[index])) {
    const found = plainLookup(fixed.join(" "));
    if (found) return found;
  }
  if (name.length < 10) return undefined;
  const near = closest(name, LONG_NAMES, name.length >= 16 ? 2 : 1);
  return near && !AMBIGUOUS.has(near) ? byName.get(near) : undefined;
}

const isIssuerGroup = (value: string): value is (typeof ISSUER_GROUPS)[number] =>
  (ISSUER_GROUPS as readonly string[]).includes(value);

export function mapIssuer(raw: string): string[] | null {
  const parts = raw
    .split(/\s*(?:\/|,|;|\band\b|\bor\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);
  const whole = mapOneIssuer(raw);
  if (whole) return whole;
  if (parts.length < 2) return null;
  const found: string[] = [];
  for (const part of parts) {
    const mapped = mapOneIssuer(part);
    if (!mapped) return null;
    found.push(...mapped);
  }
  return [...new Set(found)];
}

function mapOneIssuer(raw: string): string[] | null {
  const match = mapName(raw);
  if (match.kind === "country") return match.codes;
  if (match.kind === "group") {
    if (isIssuerGroup(match.group)) return [match.group];
    return match.group === "eea" ? ["eu", "IS", "LI", "NO"] : [...EFTA];
  }
  return null;
}

type Scanner = { pattern: RegExp; targets: Map<string, string | null> };
let scanner: Scanner | undefined;

function buildScanner(): Scanner {
  const targets = new Map<string, string | null>();
  for (const name of NOT_COUNTRIES) targets.set(name, null);
  for (const [name, code] of byDemonym) targets.set(name, code);
  for (const [name, code] of byName) {
    if (name.replace(/ /g, "").length > 3) targets.set(name, code);
  }
  for (const [name, group] of Object.entries(GROUP_NAMES)) {
    if (name.length > 4) targets.set(name, group);
  }
  const names = [...targets.keys()].sort((a, b) => b.length - a.length);
  return { pattern: new RegExp(`(?<![a-z0-9])(?:${names.join("|")})(?![a-z0-9])`, "g"), targets };
}

const ABBREVIATION_PATTERN = /(?<![A-Za-z.])(U\.S\.A\.?|U\.S\.|U\.K\.|U\.A\.E\.|USA|US|UK|UAE|DRC|PRC|ROK|DPRK|KSA|EU|GCC|EEA|EFTA)(?![A-Za-z])/g;

export function placesIn(text: string): Set<string> {
  scanner ??= buildScanner();
  const found = new Set<string>();
  for (const match of normalizeName(text).matchAll(scanner.pattern)) {
    const target = scanner.targets.get(match[0]);
    if (target) found.add(target);
  }
  for (const match of text.matchAll(ABBREVIATION_PATTERN)) {
    const letters = match[1].replace(/\./g, "");
    const target = ABBREVIATIONS[letters] ?? GROUP_NAMES[letters.toLowerCase()];
    if (target) found.add(target);
  }
  return found;
}
