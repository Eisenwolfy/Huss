import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as cheerio from "cheerio";
import type { StageOptions, StageResult } from "@/collector/context";
import { mapName } from "@/collector/extract/names";
import type { FetchedPage } from "@/collector/fetch/page";
import type { PageLink } from "@/collector/fetch/links";
import type { Transports } from "@/collector/fetch/transports";
import {
  CANDIDATES_DIR,
  SOURCES_DIR,
  TEMPLATE_PLACE,
  loadSourceLists,
  missionDirectorySchema,
  sourceListSchema,
  type MissionDirectory,
  type SourceList,
  type SourceListPage,
} from "@/collector/registry";
import { countryName, isCountryCode } from "@/lib/countries";
import { slug } from "@/lib/forms/schema";

export type Pair = { destination: string; residence: string };

export type ProposedPage = SourceListPage & { servesResidents: string[] };

export type MissionProposal = Pair & {
  directoryUrl: string;
  missions: { site: string; pages: ProposedPage[] }[];
  notes: string[];
};

export type MissionsFile = { listId: string; proposedAt: string; proposals: MissionProposal[] };

export const missionsFile = (listId: string, folder = CANDIDATES_DIR) => join(folder, `${listId}.missions.json`);

const ISO3: Record<string, string> = Object.fromEntries(
  "AD:AND AE:ARE AF:AFG AG:ATG AI:AIA AL:ALB AM:ARM AO:AGO AR:ARG AS:ASM AT:AUT AU:AUS AW:ABW AX:ALA AZ:AZE BA:BIH BB:BRB BD:BGD BE:BEL BF:BFA BG:BGR BH:BHR BI:BDI BJ:BEN BL:BLM BM:BMU BN:BRN BO:BOL BQ:BES BR:BRA BS:BHS BT:BTN BW:BWA BY:BLR BZ:BLZ CA:CAN CC:CCK CD:COD CF:CAF CG:COG CH:CHE CI:CIV CK:COK CL:CHL CM:CMR CN:CHN CO:COL CR:CRI CU:CUB CV:CPV CW:CUW CX:CXR CY:CYP CZ:CZE DE:DEU DJ:DJI DK:DNK DM:DMA DO:DOM DZ:DZA EC:ECU EE:EST EG:EGY EH:ESH ER:ERI ES:ESP ET:ETH FI:FIN FJ:FJI FK:FLK FM:FSM FO:FRO FR:FRA GA:GAB GB:GBR GD:GRD GE:GEO GF:GUF GG:GGY GH:GHA GI:GIB GL:GRL GM:GMB GN:GIN GP:GLP GQ:GNQ GR:GRC GT:GTM GU:GUM GW:GNB GY:GUY HK:HKG HN:HND HR:HRV HT:HTI HU:HUN ID:IDN IE:IRL IL:ISR IM:IMN IN:IND IO:IOT IQ:IRQ IR:IRN IS:ISL IT:ITA JE:JEY JM:JAM JO:JOR JP:JPN KE:KEN KG:KGZ KH:KHM KI:KIR KM:COM KN:KNA KP:PRK KR:KOR KW:KWT KY:CYM KZ:KAZ LA:LAO LB:LBN LC:LCA LI:LIE LK:LKA LR:LBR LS:LSO LT:LTU LU:LUX LV:LVA LY:LBY MA:MAR MC:MCO MD:MDA ME:MNE MF:MAF MG:MDG MH:MHL MK:MKD ML:MLI MM:MMR MN:MNG MO:MAC MP:MNP MQ:MTQ MR:MRT MS:MSR MT:MLT MU:MUS MV:MDV MW:MWI MX:MEX MY:MYS MZ:MOZ NA:NAM NC:NCL NE:NER NF:NFK NG:NGA NI:NIC NL:NLD NO:NOR NP:NPL NR:NRU NU:NIU NZ:NZL OM:OMN PA:PAN PE:PER PF:PYF PG:PNG PH:PHL PK:PAK PL:POL PM:SPM PN:PCN PR:PRI PS:PSE PT:PRT PW:PLW PY:PRY QA:QAT RE:REU RO:ROU RS:SRB RU:RUS RW:RWA SA:SAU SB:SLB SC:SYC SD:SDN SE:SWE SG:SGP SH:SHN SI:SVN SJ:SJM SK:SVK SL:SLE SM:SMR SN:SEN SO:SOM SR:SUR SS:SSD ST:STP SV:SLV SX:SXM SY:SYR SZ:SWZ TC:TCA TD:TCD TG:TGO TH:THA TJ:TJK TK:TKL TL:TLS TM:TKM TN:TUN TO:TON TR:TUR TT:TTO TV:TUV TW:TWN TZ:TZA UA:UKR UG:UGA US:USA UY:URY UZ:UZB VA:VAT VC:VCT VE:VEN VG:VGB VI:VIR VN:VNM VU:VUT WF:WLF WS:WSM XK:XKX YE:YEM YT:MYT ZA:ZAF ZM:ZMB ZW:ZWE"
    .split(" ")
    .map((entry) => entry.split(":") as [string, string]),
);

const wordsOf = (name: string, joiner: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, joiner)
    .replace(new RegExp(`^\\${joiner}+|\\${joiner}+$`, "g"), "");

function placeValue(directory: MissionDirectory, country: string, place: string): string {
  const own = directory.template?.names[country];
  if (own !== undefined) return own;
  const name = countryName(country);
  switch (place) {
    case "{iso2}":
      return country.toLowerCase();
    case "{ISO2}":
      return country;
    case "{iso3}":
      return (ISO3[country] ?? country).toLowerCase();
    case "{ISO3}":
      return ISO3[country] ?? country;
    case "{name}":
      return wordsOf(name, "-");
    case "{name_}":
      return wordsOf(name, "_");
      default:
      return encodeURIComponent(name);
  }
}

export function templateUrl(directory: MissionDirectory, country: string): string {
  return directory.url.replace(TEMPLATE_PLACE, (place) => placeValue(directory, country, place));
}

function templateScope(directory: MissionDirectory, country: string): string {
  const marked = directory.url.replace(TEMPLATE_PLACE, "\u0000");
  const path = marked.replace(/^[a-z]+:\/\/[^/]*/i, "");
  const at = path.indexOf("\u0000");
  if (at === -1) return "/";
  const place = marked === directory.url ? "" : (directory.url.match(TEMPLATE_PLACE) ?? [""])[0];
  const extra = place ? placeValue(directory, country, place).split("/").length - 1 : 0;
  const upTo = path.slice(0, at).split("/").length + extra;
  const filled = new URL(templateUrl(directory, country)).pathname.split("/");
  return filled.slice(0, upTo).join("/") || "/";
}

const FRONT = /^(?:|[a-z]{2}(?:[-_][a-z]{2})?|eng?|index(?:\.\w+)?|home(?:\.\w+)?|default(?:\.\w+)?|main|sitemap(?:\.\w+)?|start)$/i;
export function pointsAtPage(directory: MissionDirectory): boolean {
  if (!directory.template || directory.template.gives !== "site") return false;
  const path = directory.url.replace(TEMPLATE_PLACE, "\u0000").replace(/^[a-z]+:\/\/[^/]*/i, "").replace(/[?#].*$/, "");
  const parts = path.split("/");
  const at = parts.findIndex((part) => part.includes("\u0000"));
  if (at === -1) return parts.some((part) => !FRONT.test(part));
  if (parts[at].replace(/\u0000/g, "").replace(/[-_.]/g, "") !== "") return true;
  return parts.slice(at + 1).some((part) => !FRONT.test(part));
}

export function searchUrl(directory: MissionDirectory, html: string, residence: string): string | null {
  const url = new URL(directory.url);
  if (!directory.search) return url.href;
  for (const [name, value] of Object.entries(directory.search.with)) url.searchParams.set(name, value);
  const $ = cheerio.load(html);
  const field = $("select, input").filter((_, element) => $(element).attr("name") === directory.search!.field).first();
  if (!field.length) return null;
  if (field.is("input")) {
    url.searchParams.set(directory.search.field, countryName(residence));
    return url.href;
  }
  for (const option of field.find("option").toArray()) {
    if (names($(option).text(), residence) === "this") {
      const value = $(option).attr("value");
      if (!value) continue;
      url.searchParams.set(directory.search.field, value);
      return url.href;
    }
  }
  return null;
}

const NOT_A_MISSION =
  /(?:^|\.)(?:google\.[a-z.]+|goo\.gl|maps\.app\.goo\.gl|openstreetmap\.org|bing\.com|facebook\.com|fb\.com|twitter\.com|x\.com|instagram\.com|youtube\.com|youtu\.be|linkedin\.com|t\.me|telegram\.org|vk\.com|flickr\.com|tiktok\.com|whatsapp\.com|apple\.com|threads\.net|weibo\.com|bsky\.app)$/i;
const MISSION_WORDS =
  /embass|consul|mission|high[-_ ]commission|representation|permanent|botschaft|konsulat|vertretung|ambassad|ambasciat|consolat|embajad|embaixad|ambasad|velvyslan|veľvyslan|nagyk[oö]vets|suurl[aä]het|saatkond|v[eē]stniec[iī]b|ambasada|посольств|консул|大使馆|大使館|領事|대사관|büyükelçi|sefarad/i;
const EMBASSY_WORDS = /embass|botschaft|ambassad|ambasciat|embajad|embaixad|ambasad|посольств|大使/i;
const HONORARY = /honorar|honorair|honorario|onorari|почетн|почётн/i;

function switchesLanguage($: cheerio.CheerioAPI, element: Parameters<cheerio.CheerioAPI>[0]): boolean {
  const link = $(element);
  if (link.attr("hreflang") || link.attr("lang")) return true;
  const box = link.closest('[class*="lang" i], [id*="lang" i], [class*="locale" i]');
  return box.length > 0 && !box.is("html, body, main") && box.find("a[href]").length <= 12;
}

function targetOf($: cheerio.CheerioAPI, element: Parameters<cheerio.CheerioAPI>[0]): string | undefined {
  const node = $(element);
  if (node.is("option")) {
    const value = node.attr("value")?.trim() ?? "";
    return /^(?:https?:\/\/|\/)/i.test(value) ? value : undefined;
  }
  return node.attr("href");
}

const LINKS = "a[href], option[value]";

const linksOf = (html: string, pageUrl: string): PageLink[] => {
  const $ = cheerio.load(html);
  return $(LINKS)
    .toArray()
    .flatMap((element) => {
      if (switchesLanguage($, element)) return [];
      const href = targetOf($, element);
      if (!href) return [];
      try {
        const url = new URL(href, pageUrl);
        if (url.protocol !== "http:" && url.protocol !== "https:") return [];
        url.hash = "";
        return [{ url: url.href, text: $(element).text().replace(/\s+/g, " ").trim() }];
      } catch {
        return [];
      }
    });
};

const bare = (url: string) => url.replace(/[?#].*$/, "").replace(/\/$/, "");
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

export function missionSites(emptyHtml: string, answerHtml: string, directoryUrl: string): PageLink[] {
  const before = new Set(linksOf(emptyHtml, directoryUrl).map((link) => bare(link.url)));
  const self = bare(directoryUrl);
  const seen = new Set<string>();
  return linksOf(answerHtml, directoryUrl).filter((link) => {
    const address = bare(link.url);
    if (address === self || before.has(address) || seen.has(address)) return false;
    if (NOT_A_MISSION.test(new URL(link.url).hostname) || NOT_A_PAGE.test(new URL(link.url).pathname)) return false;
    seen.add(address);
    return true;
  });
}

function names(text: string, country: string, skip?: string): "this" | "other" | "none" {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || clean.length > 160) return "none";
  const whole = mapName(clean);
  if (whole.kind === "country" && whole.codes.length === 1 && whole.codes[0] !== skip) return whole.codes[0] === country ? "this" : "other";
  for (const piece of clean.split(/\s*[|:;,/()[\]–—]\s*|\s+-\s+|\s+(?:in|to|for|at)\s+/i)) {
    const match = mapName(piece);
    if (match.kind !== "country" || match.codes.length !== 1 || match.codes[0] === skip) continue;
    return match.codes[0] === country ? "this" : "other";
  }
  return "none";
}

export function linksFor(html: string, pageUrl: string, country: string, skip?: string): PageLink[] {
  const $ = cheerio.load(html);
  const found: PageLink[] = [];
  const seen = new Set<string>();
  const above = (link: ReturnType<typeof $>): string => {
    const row = link.closest("tr");
    if (row.length) {
      const first = row.children("th, td").first().text();
      if (names(first, country, skip) !== "none") return first;
    }
    let at = link;
    for (let depth = 0; depth < 6 && at.length; depth += 1) {
      const heading = at.is("details") ? at.children("summary").first() : at.prevAll("h1, h2, h3, h4, h5, h6, dt, summary, caption").first();
      if (heading.length) return heading.text();
      at = at.parent();
    }
    return "";
  };
  for (const node of $(LINKS).toArray()) {
    const link = $(node);
    if (switchesLanguage($, node)) continue;
    const href = targetOf($, node);
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    url.hash = "";
    if (NOT_A_MISSION.test(url.hostname) || bare(url.href) === bare(pageUrl) || seen.has(bare(url.href))) continue;
    const text = link.text().replace(/\s+/g, " ").trim();
    const own = names(text || link.attr("title") || "", country, skip);
    if (own === "other") continue;
    if (own === "none" && names(above(link), country, skip) !== "this") continue;
    seen.add(bare(url.href));
    found.push({ url: url.href, text });
  }
  const rank = (link: PageLink) => (/web\s?site|webpage|homepage|\bsite\b|internet/i.test(link.text) ? 0 : /contact|kontakt|address|adresse|map\b/i.test(link.text) ? 2 : 1);
  return found.map((link, order) => ({ link, order })).sort((a, b) => rank(a.link) - rank(b.link) || a.order - b.order).map((entry) => entry.link);
}

export const VISA_WORDS =
  /vis[ae]s?\b|visum|visti|visto|visado|wiz[ayę]|vize|vízum|víza|viisumi|vīz|виз(?!ит)|віз(?!ит)|签证|簽證|ビザ|査証|비자|تأشير|سمة الدخول|فيزا|روادید|ویزا|ויזה|thị thực|thi[-_ ]thuc|วีซ่า|ວີຊາ|ទិដ្ឋាការ|einreise|schengen/i;
const APPLY_WORDS = /antrag|beantrag|demande|solicitud|apply|application/i;
const OTHER_STAY = /aufenthaltstitel|niederlassung|residence[-_ ]permit|titre[-_ ]de[-_ ]sejour|работ|work[-_ ]permit|study|studium|citizens?hip|staatsb[uü]rger|passport|reisepass|legali[sz]|beglaubig|driv(?:ing|er)|scholarship|vacanc|recruit|tender/i;
const OUTBOUND =
  /travel(?:l?ing)?[-_ ]abroad|putovanje[-_ ]u[-_ ]inostranstvo|reisen[-_ ]ins[-_ ]ausland|voyager[-_ ]a[-_ ]l.?etranger|viajar[-_ ]al[-_ ]extranjero|for[-_ ]nordmenn|for[-_ ](?:\w+[-_ ])?(?:citizens|nationals)\b|requirement[-_]\w+ians\b|pentru[-_ ]cet|za[-_ ]gra[dđ]ane/i;

const NEWS = /\/(?:news|press|media|articles?|events?|announcements?|notices?|novosti|novinky|aktuell\w*|actualit\w*|noticias|haberler|berita|tin-tuc|blog|post)\b|\/20\d\d\/\d\d?\/|read more|weiterlesen|подробнее|lire la suite/i;
const CONSULAR_WORDS = /consular|konsular|consolar|consulaire|консуль|services?\b|servizi|servicios|travel|voyag|viaj|viagg|reisen|visit|entry|einreise|coming[-_ ]to|konsolosluk|الخدمات القنصلية|القنصلي|امور کنسولی|kon[sz]ul|领事|領事|영사/i;
const NOT_A_PAGE = /\.(?:pdf|docx?|xlsx?|jpe?g|png|zip)$/i;

const lastPart = (url: URL) => {
  const part = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

const aboutVisas = (words: string) => !OUTBOUND.test(words) && (VISA_WORDS.test(words) || (APPLY_WORDS.test(words) && !OTHER_STAY.test(words)));

const visaRank = (link: PageLink, target: URL) =>
  (VISA_WORDS.test(`${link.text} ${lastPart(target)}`) ? 0 : 1) + (NEWS.test(`${target.pathname} ${link.text}`) || OTHER_STAY.test(link.text) ? 2 : 0);

function ownLinks(
  links: readonly PageLink[],
  site: string,
  max: number,
  scope: string | undefined,
  wanted: (words: string) => boolean,
  rank: (link: PageLink, target: URL) => number = () => 0,
): PageLink[] {
  const home = new URL(site);
  const own = (scope ?? missionFolder(home.pathname)).replace(/\/$/, "").toLowerCase();
  const seen = new Set([bare(site)]);
  const picked: (PageLink & { rank: number; order: number })[] = [];
  for (const link of links) {
    let target: URL;
    try {
      target = new URL(link.url, site);
    } catch {
      continue;
    }
    if (hostOf(target.href) !== hostOf(site)) continue;
    if (own && !target.pathname.toLowerCase().startsWith(own)) continue;
    if (NOT_A_PAGE.test(target.pathname)) continue;
    const address = bare(target.href);
    if (seen.has(address)) continue;
    if (!wanted(`${link.text} ${lastPart(target)}`) || OUTBOUND.test(target.pathname)) continue;
    seen.add(address);
    target.hash = "";
    picked.push({ url: target.search ? target.href : address, text: link.text, rank: rank(link, target), order: picked.length });
  }
  return picked
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, max)
    .map(({ url, text }) => ({ url, text }));
}

function missionFolder(pathname: string): string {
  const parts = pathname.split("/");
  const last = parts.at(-1) ?? "";
  return /\.[a-z0-9]{2,5}$/i.test(last) || FRONT.test(last) && parts.length > 2 ? parts.slice(0, -1).join("/") : pathname;
}

const sameOrganisation = (one: string, two: string) => {
  const a = hostOf(one);
  const b = hostOf(two);
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
};

export function centralVisaPages(links: readonly PageLink[], site: string, max: number): PageLink[] {
  const picked: PageLink[] = [];
  const seen = new Set([bare(site)]);
  for (const link of links) {
    let target: URL;
    try {
      target = new URL(link.url, site);
    } catch {
      continue;
    }
    if (!sameOrganisation(target.href, site) || NOT_A_PAGE.test(target.pathname) || seen.has(bare(target.href))) continue;
    if (!VISA_WORDS.test(`${link.text} ${lastPart(target)}`) || NEWS.test(`${target.pathname} ${link.text}`) || OTHER_STAY.test(link.text)) continue;
    if (OUTBOUND.test(`${target.pathname} ${link.text}`)) continue;
    seen.add(bare(target.href));
    picked.push({ url: bare(target.href), text: link.text });
    if (picked.length >= max) break;
  }
  return picked;
}

export const hasVisaHeading = (text: string, headingsOnly = false) =>
  text
    .split("\n")
    .some((line) => (/^#{1,4}\s/.test(line) || (!headingsOnly && line.trim().length > 0 && line.trim().length <= 40)) && VISA_WORDS.test(line) && !NEWS.test(line));

export function visaPages(links: readonly PageLink[], site: string, max: number, scope?: string): PageLink[] {
  return ownLinks(links, site, max, scope, aboutVisas, visaRank);
}

type Site = PageLink & { scope?: string; exact?: boolean };
type Answer = { directoryUrl: string; sites: Site[]; problem?: string };

const byStanding = (sites: Site[]) => {
  const rank = (site: Site) => {
    const words = `${site.text} ${site.url}`;
    return HONORARY.test(words) ? 3 : EMBASSY_WORDS.test(words) ? 0 : MISSION_WORDS.test(words) ? 1 : 2;
  };
  return sites
    .map((site, order) => ({ site, order }))
    .sort((a, b) => rank(a.site) - rank(b.site) || a.order - b.order)
    .map((entry) => entry.site);
};

const leadsToMission = (link: PageLink, pageUrl: string) => hostOf(link.url) !== hostOf(pageUrl) || MISSION_WORDS.test(`${link.text} ${lastPart(new URL(link.url))}`);

export function onwardMissions(listHtml: string, html: string, pageUrl: string): PageLink[] {
  const page = new URL(pageUrl);
  const path = page.pathname.replace(/\/$/, "").toLowerCase();
  const tail = path.split("/").slice(2).join("/");
  return missionSites(listHtml, html, pageUrl).filter((link) => {
    if (!leadsToMission(link, pageUrl)) return false;
    const target = new URL(link.url);
    if (hostOf(target.href) !== hostOf(pageUrl)) return true;
    const there = target.pathname.replace(/\/$/, "").toLowerCase();
    if (there.startsWith(`${path}/`)) return false;
    if (tail && there.split("/").slice(2).join("/") === tail) return false;
    return !NEWS.test(`${there} ${link.text}`);
  });
}

export async function askDirectory(
  directory: MissionDirectory,
  residence: string,
  getHtml: (url: string) => Promise<string | null>,
  front: { html: string | null } = { html: null },
  render?: (url: string) => Promise<string | null>,
): Promise<Answer> {
  const there = countryName(residence);
  if (directory.template) {
    const directoryUrl = templateUrl(directory, residence);
    const html = await getHtml(directoryUrl);
    if (html === null) {
      return {
        directoryUrl,
        sites: [],
        problem: `there is nothing at ${directoryUrl}. The site may spell ${there} another way (give it in the directory's \`template.names\`), or have no mission there`,
      };
    }
    const scope = templateScope(directory, residence);
    if (directory.template.gives === "site") {
      if (pointsAtPage(directory)) return { directoryUrl, sites: [{ url: directoryUrl, text: "", scope: missionFolder(new URL(directoryUrl).pathname), exact: true }] };
      return { directoryUrl, sites: [{ url: directoryUrl, text: "", scope }] };
    }
    let otherHtml: string | null = null;
    for (const other of ["JP", "US", "DE", "BR", "FR", "GB"].filter((code) => code !== residence && code !== directory.destination)) {
      otherHtml = await getHtml(templateUrl(directory, other));
      if (otherHtml !== null) break;
    }
    const sites = onwardMissions(otherHtml ?? "", html, directoryUrl);
    return { directoryUrl, sites: sites.length ? byStanding(sites) : [{ url: directoryUrl, text: "", scope }] };
  }

  front.html ??= await getHtml(directory.url);
  if (front.html === null) return { directoryUrl: directory.url, sites: [], problem: `the directory could not be read (${directory.url})` };

  if (directory.search) {
    const directoryUrl = searchUrl(directory, front.html, residence);
    if (!directoryUrl) {
      return { directoryUrl: directory.url, sites: [], problem: `the directory does not list ${there}. It may be served from another country: find the mission by hand` };
    }
    const html = await getHtml(directoryUrl);
    if (html === null) return { directoryUrl, sites: [], problem: `the directory's answer could not be read (${directoryUrl})` };
    const sites = missionSites(front.html, html, directory.url);
    return sites.length ? { directoryUrl, sites: byStanding(sites) } : { directoryUrl, sites, problem: `the directory names no website for a mission there (${directoryUrl})` };
  }

  let mine = linksFor(front.html, directory.url, residence, directory.destination);
  if (!mine.length && render) {
    const shown = await render(directory.url);
    if (shown) {
      const found = linksFor(shown, directory.url, residence, directory.destination);
      if (found.length) {
        front.html = shown;
        mine = found;
      }
    }
  }
  if (!mine.length) {
    return {
      directoryUrl: directory.url,
      sites: [],
      problem: `the directory has no link that names ${there}, or stands under a heading that does. It may be served from another country: find the mission by hand`,
    };
  }
  const sites: Site[] = [];
  for (const link of mine.slice(0, 4)) {
    if (hostOf(link.url) !== hostOf(directory.url)) {
      sites.push(link);
      continue;
    }
    const html = await getHtml(link.url);
    if (html === null) continue;
    const onward = onwardMissions(front.html, html, link.url);
    if (onward.length) sites.push(...onward);
    else sites.push({ ...link, scope: new URL(link.url).pathname.replace(/\/[^/]*\.[a-z0-9]{2,5}$/i, "") });
  }
  const unique = sites.filter((site, index) => sites.findIndex((entry) => bare(entry.url) === bare(site.url)) === index);
  return { directoryUrl: mine[0].url, sites: byStanding(unique) };
}

export type MissionsDeps = {
  lists?: SourceList[];
  render?: (url: string) => Promise<string | null>;
  pairs?: Pair[];
  getHtml?: (url: string) => Promise<string | null>;
  fetchPage?: (url: string) => Promise<FetchedPage>;
  candidatesDir?: string;
  today?: string;
};

export type MissionsOptions = StageOptions & { tryPairs?: string; directoriesFile?: string };

const PAGES_PER_MISSION = 3;
const MISSIONS_PER_PAIR = 2;

let transports: Transports | undefined;
const NOT_FOUND =
  /<title[^>]*>[^<]*(?:\b404\b|\b50[0-4]\b|not found|nicht gefunden|introuvable|no encontrad|не найден|bad gateway|service unavailable|under maintenance|maintenance|찾을 수 없|сайту не існує|not_found)/i;
const BOT_CHECK = /<title[^>]*>[^<]*(?:just a moment|attention required|verifying you are human|are you a robot|access denied|security check|captcha|ddos)/i;

export function judgePage(html: string, asked: string, landed: string): "page" | "bot" | "nothing" {
  if (BOT_CHECK.test(html)) return "bot";
  if (NOT_FOUND.test(html)) return "nothing";
  try {
    const from = new URL(asked);
    const to = new URL(landed);
    if (/\/(?:not_?found|404|error)(?:[/.?]|$)/i.test(to.pathname)) return "nothing";
    if (from.pathname.replace(/\/$/, "").split("/").length > 2 && to.pathname.replace(/\/$/, "") === "") return "nothing";
  } catch {
  }
  const text = cheerio.load(html)("body").text().replace(/\s+/g, " ").trim();
  return text.length < 40 && !/<a\s[^>]*href/i.test(html) ? "bot" : "page";
}

async function plainGet(url: string): Promise<string | null> {
  transports ??= (await import("@/collector/fetch/transports")).createTransports();
  const loaded = await transports.http(url);
  if (loaded.ok) {
    const html = Buffer.from(loaded.body).toString("utf8");
    const verdict = judgePage(html, url, loaded.finalUrl);
    if (verdict === "page") return html;
    if (verdict === "nothing" || !transports.browser) return null;
  } else if (loaded.kind === "missing" || loaded.kind === "unreachable" || !transports.browser) {
    return null;
  }
  return renderGet(url);
}

async function renderGet(url: string): Promise<string | null> {
  transports ??= (await import("@/collector/fetch/transports")).createTransports();
  if (!transports.browser) return null;
  const dom = await transports.browser(url);
  if (!dom.ok) return null;
  const html = Buffer.from(dom.body).toString("utf8");
  return judgePage(html, url, dom.finalUrl) === "page" ? html : null;
}

export async function tripPairs(): Promise<Pair[]> {
  const [{ db }, { readTravellerProfile }] = await Promise.all([import("@/collector/context"), import("@/lib/visa/profile")]);
  const journeys = await db().journey.findMany({ select: { nationality: true, destinations: true, traveller: true } });
  const pairs = new Map<string, Pair>();
  for (const journey of journeys) {
    const traveller = readTravellerProfile(journey.traveller) ?? { passports: [journey.nationality] };
    const residence = traveller.residence;
    if (!residence) continue;
    for (const destination of journey.destinations) {
      if (destination === residence || traveller.passports.includes(destination)) continue;
      const rules = await db().visaRule.findMany({
        where: { destination, nationality: { in: traveller.passports } },
        select: { requirement: true },
      });
      if (!rules.length || rules.some((rule) => rule.requirement !== "visa_required")) continue;
      pairs.set(`${destination} ${residence}`, { destination, residence });
    }
  }
  return [...pairs.values()].sort((a, b) => `${a.destination}${a.residence}`.localeCompare(`${b.destination}${b.residence}`));
}

const covers = (list: SourceList, pair: Pair) =>
  list.pages.some(
    (page) => page.servesResidents?.includes(pair.residence) && (page.destinations ?? list.destinations).includes(pair.destination),
  );

function readPairs(text: string): Pair[] | string {
  const pairs: Pair[] = [];
  for (const entry of text.split(",").map((part) => part.trim().toUpperCase()).filter(Boolean)) {
    const [destination, residence] = entry.split(":");
    if (!destination || !residence || !isCountryCode(destination) || !isCountryCode(residence)) {
      return `"${entry}" is not a pair of country codes: write the destination first, as in AT:RU`;
    }
    pairs.push({ destination, residence });
  }
  return pairs;
}

export async function runMissions(options: MissionsOptions, deps: MissionsDeps = {}): Promise<StageResult> {
  const getHtml = deps.getHtml ?? plainGet;
  const render = deps.render ?? (deps.getHtml ? undefined : renderGet);
  const fetchPage = deps.fetchPage ?? (await import("@/collector/fetch/index")).fetchPage;
  const today = deps.today ?? new Date().toISOString().slice(0, 10);
  const folder = deps.candidatesDir ?? CANDIDATES_DIR;
  const summary: string[] = [];
  const problems: string[] = [];

  const tried = options.tryPairs ? readPairs(options.tryPairs) : undefined;
  if (typeof tried === "string") return { summary, problems: [tried] };
  const dryRun = tried !== undefined;

  let lists = (deps.lists ?? loadSourceLists()).filter((list) => !options.only.length || options.only.includes(list.id));
  if (options.directoriesFile) {
    const parsed = missionDirectorySchema.array().safeParse(JSON.parse(readFileSync(options.directoriesFile, "utf8")));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { summary, problems: [`${options.directoriesFile} is not a list of directories: ${issue?.path.join(".")} ${issue?.message}`] };
    }
    lists = [
      {
        id: "try",
        name: "Directories being tried",
        destinations: [...new Set(parsed.data.map((entry) => entry.destination))],
        pages: [],
        missionDirectories: parsed.data,
      },
    ];
  }

  const withDirectories = lists.filter((list) => list.missionDirectories?.length);
  if (!withDirectories.length) {
    return { summary: ["No source list names a directory of embassies (`missionDirectories`): nothing to follow."], problems };
  }
  const pairs = tried ?? deps.pairs ?? (await tripPairs());
  if (!pairs.length) {
    return { summary: ["No trip needs a visa from an embassy, or none says where its traveller lives: nothing to look up."], problems };
  }

  let left = options.limit ?? Infinity;
  for (const list of withDirectories) {
    const proposals: MissionProposal[] = [];
    const wanted = pairs.filter((pair) => list.destinations.includes(pair.destination));
    const noDirectory = [
      ...new Set(wanted.filter((pair) => !list.missionDirectories!.some((entry) => entry.destination === pair.destination)).map((pair) => pair.destination)),
    ];
    if (noDirectory.length) {
      summary.push(
        `${list.id}: trips need the mission of ${noDirectory.map(countryName).join(", ")}, and the list names no directory for ${noDirectory.length === 1 ? "it" : "them"}`,
      );
    }
    for (const directory of list.missionDirectories!) {
      const mine = wanted.filter((pair) => pair.destination === directory.destination);
      const due = mine.filter((pair) => dryRun || options.force || !covers(list, pair));
      for (const pair of mine) {
        if (!due.includes(pair)) options.log(`${list.id}: ${pair.destination} for people living in ${pair.residence} is already in the list`);
      }
      const front = { html: null as string | null };
      for (const pair of due) {
        if (left <= 0) break;
        left -= 1;
        const where = `${countryName(pair.destination)} for people living in ${countryName(pair.residence)}`;
        const answer = await askDirectory(directory, pair.residence, getHtml, front, render);
        if (answer.problem) {
          problems.push(`${list.id}: ${where}: ${answer.problem}`);
          continue;
        }
        const proposal: MissionProposal = { ...pair, directoryUrl: answer.directoryUrl, missions: [], notes: [] };
        if (answer.sites.length > MISSIONS_PER_PAIR) {
          proposal.notes.push(
            `The directory names ${answer.sites.length} websites; the first ${MISSIONS_PER_PAIR} were read. The others: ${answer.sites
              .slice(MISSIONS_PER_PAIR)
              .map((site) => site.url)
              .join(", ")}`,
          );
        }
        const taken = new Set(list.pages.map((page) => bare(page.url)));
        for (const site of answer.sites.slice(0, MISSIONS_PER_PAIR)) {
          const home = await fetchPage(site.url);
          if (home.status !== "ok") {
            proposal.notes.push(`${site.url}: could not be read (${home.error || home.status})`);
            continue;
          }
          const publisher = (home.title || site.text || hostOf(site.url)).replace(/\s+/g, " ").trim();
          let found = visaPages(home.links, site.url, PAGES_PER_MISSION, site.scope);
          if (!found.length) {
            for (const section of ownLinks(home.links, site.url, 3, site.scope, (words) => CONSULAR_WORDS.test(words), visaRank)) {
              const inner = await fetchPage(section.url);
              if (inner.status !== "ok") continue;
              found = visaPages(inner.links, site.url, PAGES_PER_MISSION, site.scope);
              if (!found.length && hasVisaHeading(inner.text)) found = [{ url: section.url, text: section.text || inner.title }];
              if (found.length) break;
            }
          }
          if (!found.length) found = centralVisaPages(home.links, site.url, 1);
          if (site.exact || aboutVisas(`${lastPart(new URL(site.url))} ${home.title}`) || (!found.length && hasVisaHeading(home.text, true))) {
            const self = new URL(site.url);
            const address = self.search ? self.href : bare(site.url);
            found = [{ url: address, text: home.title }, ...found.filter((link) => bare(link.url) !== bare(site.url))].slice(0, PAGES_PER_MISSION);
          }
          found = found.filter((link) => !taken.has(bare(link.url)));
          if (!found.length) {
            proposal.notes.push(`${site.url}: no page about visas was found from its front page. Look for one by hand`);
            continue;
          }
          const prefix = `${pair.destination}-${pair.residence}`.toLowerCase();
          proposal.missions.push({
            site: site.url,
            pages: found.map((link) => ({
              id: `${prefix}-${slug(new URL(link.url).pathname.split("/").filter(Boolean).slice(-2).join("-")) || "visa"}`,
              url: link.url,
              title: link.text || publisher,
              publisher,
              official: true,
              follow: 0,
              destinations: [pair.destination],
              servesResidents: [pair.residence],
            })),
          });
          for (const link of found) taken.add(bare(link.url));
        }
        proposal.notes.push(
          `Before accepting: open each page and check that this mission takes visa applications from people living in ${countryName(pair.residence)}, and delete the pages that are not about visiting. A directory says which missions are in a country, not which one its residents apply at.`,
        );
        proposals.push(proposal);
        const pages = proposal.missions.reduce((sum, mission) => sum + mission.pages.length, 0);
        summary.push(`${list.id}: ${where}: ${pages} page(s) of ${proposal.missions.length} mission site(s) proposed (asked ${answer.directoryUrl})`);
        if (dryRun) {
          for (const mission of proposal.missions) {
            summary.push(`    ${mission.site}`);
            for (const page of mission.pages) summary.push(`      ${page.title.slice(0, 60)} | ${page.url}`);
          }
          for (const note of proposal.notes.slice(0, -1)) summary.push(`    note: ${note}`);
        }
      }
    }
    if (proposals.length && !dryRun) {
      mkdirSync(folder, { recursive: true });
      const file: MissionsFile = { listId: list.id, proposedAt: today, proposals };
      writeFileSync(missionsFile(list.id, folder), `${JSON.stringify(file, null, 2)}\n`);
      summary.push(
        `${list.id}: written to candidates/${list.id}.missions.json. Read it, delete what does not belong, then \`npm run collect -- missions-accept --only ${list.id}\`, and fetch, index and forms as usual.`,
      );
    }
  }
  if (dryRun) summary.push("Tried only: nothing was written.");
  else if (!summary.length && !problems.length) summary.push("Every pair that trips exist for already has its mission in a source list.");
  return { summary, problems };
}

export async function runMissionsAccept(options: StageOptions, deps: { sourcesDir?: string; candidatesDir?: string } = {}): Promise<StageResult> {
  const sources = deps.sourcesDir ?? SOURCES_DIR;
  const folder = deps.candidatesDir ?? CANDIDATES_DIR;
  const summary: string[] = [];
  const problems: string[] = [];
  const ids = options.only.length ? options.only : loadSourceLists().map((list) => list.id);
  for (const id of ids) {
    const proposed = missionsFile(id, folder);
    if (!existsSync(proposed)) {
      if (options.only.length) problems.push(`${id}: there is no candidates/${id}.missions.json to accept`);
      continue;
    }
    const { proposals } = JSON.parse(readFileSync(proposed, "utf8")) as MissionsFile;
    const path = join(sources, `${id}.json`);
    const list = JSON.parse(readFileSync(path, "utf8")) as { pages: SourceListPage[] };
    const urls = new Set(list.pages.map((page) => bare(page.url)));
    const taken = new Set(list.pages.map((page) => page.id));
    let added = 0;
    for (const page of proposals.flatMap((proposal) => proposal.missions.flatMap((mission) => mission.pages))) {
      if (urls.has(bare(page.url))) continue;
      let pageId = page.id;
      for (let n = 2; taken.has(pageId); n += 1) pageId = `${page.id}-${n}`;
      const country = page.destinations?.[0];
      const after = list.pages.findLastIndex((entry) => country !== undefined && entry.destinations?.length === 1 && entry.destinations[0] === country);
      list.pages.splice(after === -1 ? list.pages.length : after + 1, 0, { ...page, id: pageId });
      urls.add(bare(page.url));
      taken.add(pageId);
      added += 1;
    }
    const checked = sourceListSchema.safeParse(list);
    if (!checked.success) {
      problems.push(
        `${id}: the list with the proposals added does not fit the schema (${checked.error.issues[0]?.path.join(".")}: ${checked.error.issues[0]?.message}). Nothing was written`,
      );
      continue;
    }
    if (added) writeFileSync(path, `${JSON.stringify(list, null, 2)}\n`);
    rmSync(proposed);
    summary.push(`${id}: ${added} page(s) added to sources/${id}.json${added ? ". Next: fetch, index, forms" : " (all were already listed)"}`);
  }
  if (!summary.length && !problems.length) summary.push("No proposals to accept.");
  return { summary, problems };
}
