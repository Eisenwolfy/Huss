export type PageLink = { url: string; text: string };

const DOCUMENT = /\.(pdf|docx?|xlsx?|rtf|odt|ods)$/i;

function words(alternatives: string) {
  return new RegExp(`(?<![a-z0-9])(?:${alternatives})(?![a-z0-9])`, "i");
}

const APPLYING = words(
  "apply|applying|applications?|forms?|appointments?|downloads?|e[-_ ]?visas?|eta|portals?",
);
const VISA_TOPIC = words(
  "visas?|entry|immigration|consular|fees?|requirements?|documents?|applications?|e[-_ ]?visas?|eta|transit",
);

function parse(url: string, base?: string) {
  try {
    return new URL(url, base);
  } catch {
    return null;
  }
}

function decoded(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function sameSite(a: URL, b: URL) {
  return a.hostname.replace(/^www\./, "") === b.hostname.replace(/^www\./, "");
}

function tellingPart(link: URL, page: URL | null) {
  const path = decoded(link.pathname + link.search);
  return page && sameSite(link, page) ? path : link.hostname + path;
}

export function isDocumentUrl(url: string) {
  const parsed = parse(url);
  return parsed ? DOCUMENT.test(parsed.pathname) : false;
}

const TOKEN = /[A-Za-z0-9+=]{40,}/;
const TRACKING = /^(?:utm_.+|fbclid|gclid|gbraid|wbraid|gad_.+|msclkid|mc_[ce]id)$/i;

export function withoutTracking(url: URL) {
  const copy = new URL(url);
  for (const name of [...copy.searchParams.keys()]) {
    if (TRACKING.test(name)) copy.searchParams.delete(name);
  }
  return copy.href;
}

export function keepsLink(text: string, url: string, pageUrl: string) {
  const link = parse(url);
  if (!link || !/^https?:$/.test(link.protocol)) return false;
  if (DOCUMENT.test(link.pathname)) return true;
  const page = parse(pageUrl);
  if (page && sameSite(link, page) && TOKEN.test(decoded(link.pathname + link.search))) return false;
  return APPLYING.test(text) || APPLYING.test(tellingPart(link, page));
}

const NOT_A_PAGE = /\.(jpe?g|png|gif|svg|webp|ico|css|js|zip|rar|7z|mp[34]|avi|mov|wmv|exe|apk|xml|rss)$/i;

function withoutFragment(url: URL) {
  const copy = new URL(url);
  copy.hash = "";
  return copy.href;
}

export function pickFollowLinks(
  links: readonly PageLink[],
  pageUrl: string,
  max: number,
  alreadyListed: Iterable<string> = [],
): PageLink[] {
  const page = parse(pageUrl);
  if (!page || max <= 0) return [];
  const seen = new Set([withoutFragment(page)]);
  for (const url of alreadyListed) {
    const parsed = parse(url);
    if (parsed) seen.add(withoutFragment(parsed));
  }
  const picked: PageLink[] = [];
  for (const link of links) {
    if (picked.length >= max) break;
    const target = parse(link.url, pageUrl);
    if (!target || !/^https?:$/.test(target.protocol)) continue;
    if (!sameSite(target, page) || NOT_A_PAGE.test(target.pathname)) continue;
    const url = withoutFragment(target);
    if (seen.has(url)) continue;
    if (!VISA_TOPIC.test(link.text) && !VISA_TOPIC.test(decoded(target.pathname + target.search))) continue;
    seen.add(url);
    picked.push({ url, text: link.text.trim() });
  }
  return picked;
}
