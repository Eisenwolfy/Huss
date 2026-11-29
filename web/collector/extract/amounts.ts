import { durationDays } from "./conditions";

export const USD_PER_UNIT: Record<string, number> = {
  USD: 1,
  EUR: 1.17,
  GBP: 1.33,
  CHF: 1.25,
  CAD: 0.72,
  AUD: 0.66,
  NZD: 0.59,
  JPY: 0.00627,
  CNY: 0.14,
  HKD: 0.127,
  TWD: 0.0313,
  SGD: 0.767,
  MYR: 0.25,
  THB: 0.03,
  IDR: 0.00006,
  INR: 0.0115,
  KRW: 0.0007,
  AED: 0.27,
  SAR: 0.267,
  QAR: 0.27,
  KWD: 3.33,
  BHD: 2.65,
  OMR: 2.6,
  ILS: 0.276,
  TRY: 0.023,
  AMD: 0.0026,
  GEL: 0.37,
  BND: 0.75,
  LBP: 0.000011,
  MNT: 0.00028,
};

const UNCONVERTED = new Set(
  "RUB UAH KZT UZS AZN BYN KGS TJS TMT PKR BDT LKR NPR VND PHP KHR LAK MMK JOD EGP IQD IRR SYP YER AFN MXN BRL ZAR PLN CZK HUF RON BGN RSD MKD ALL BAM MDL SEK NOK DKK ISK MOP BTN MVR".split(
    " ",
  ),
);

const MARKERS: { source: string; flags: string; code: string }[] = [
  { source: "US\\s?\\$|USD", flags: "", code: "USD" },
  { source: "U\\.S\\. dollars?|US dollars?|american dollars?", flags: "i", code: "USD" },
  { source: "CAN?\\s?\\$|C\\$", flags: "", code: "CAD" },
  { source: "canadian dollars?", flags: "i", code: "CAD" },
  { source: "AU?\\$", flags: "", code: "AUD" },
  { source: "australian dollars?", flags: "i", code: "AUD" },
  { source: "NZ\\$", flags: "", code: "NZD" },
  { source: "HK\\$", flags: "", code: "HKD" },
  { source: "S\\$", flags: "", code: "SGD" },
  { source: "NT\\$", flags: "", code: "TWD" },
  { source: "€|euros?\\b", flags: "i", code: "EUR" },
  { source: "£|pounds? sterling\\b|british pounds?\\b", flags: "i", code: "GBP" },
  { source: "¥|yen\\b", flags: "i", code: "JPY" },
  { source: "(?:uae|emirati) dirhams?\\b|Dhs?\\b", flags: "i", code: "AED" },
  { source: "saudi riyals?\\b", flags: "i", code: "SAR" },
  { source: "lari\\b", flags: "i", code: "GEL" },
  { source: "drams?\\b", flags: "i", code: "AMD" },
  { source: "t[uö]gr[uö]gs?\\b|₮", flags: "i", code: "MNT" },
  { source: "baht\\b|฿", flags: "i", code: "THB" },
  { source: "ringgit\\b|RM\\b", flags: "", code: "MYR" },
  { source: "rupiah\\b|Rp\\b", flags: "", code: "IDR" },
  { source: "₹|indian rupees?\\b", flags: "i", code: "INR" },
  { source: "turkish liras?\\b|₺", flags: "i", code: "TRY" },
  { source: "swiss francs?\\b", flags: "i", code: "CHF" },
  { source: "₩|korean won\\b", flags: "i", code: "KRW" },
  { source: "yuan\\b|RMB\\b", flags: "i", code: "CNY" },
  { source: "\\$|dollars?\\b", flags: "i", code: "USD" },
];
const BEFORE = MARKERS.map((marker) => ({ pattern: new RegExp(`(?:${marker.source})\\s?$`, marker.flags), code: marker.code }));
const AFTER = MARKERS.map((marker) => ({ pattern: new RegExp(`^\\s?(?:${marker.source})`, marker.flags), code: marker.code }));

function currencyAround(before: string, after: string): string | undefined {
  const codeAfter = /^\s?([A-Z]{3})\b/.exec(after)?.[1];
  const codeBefore = /\b([A-Z]{3})\s?$/.exec(before)?.[1];
  for (const code of [codeBefore, codeAfter]) {
    if (code && (code in USD_PER_UNIT || UNCONVERTED.has(code))) return code;
  }
  return (
    BEFORE.find((marker) => marker.pattern.test(before))?.code ?? AFTER.find((marker) => marker.pattern.test(after))?.code
  );
}

export type Fee =
  | { known: true; amount: number; currency: string; usd: number }
  | { known: false; amount: number; currency: string; usd: 0 }
  | null;

const FREE = /\bfree\b|\bno (?:fee|charge|cost)\b|\bgratis\b|\bwithout (?:fee|charge)\b|\bnot charged\b|\bwaived\b|\bexempt(?:ed)? from (?:the )?(?:visa )?fees?\b/i;

export function parseFee(raw: string): Fee {
  const [first] = feesIn(raw);
  if (first) return first;
  return FREE.test(raw) ? { known: true, amount: 0, currency: "USD", usd: 0 } : null;
}

export function feesIn(raw: string): NonNullable<Fee>[] {
  const text = raw.replace(/(\d)[\s\u00a0](?=\d{3}\b)/g, "$1");
  const fees: NonNullable<Fee>[] = [];
  for (const match of text.matchAll(/\d[\d.,]*\d|\d/g)) {
    const amount = parseNumber(match[0]);
    if (amount === null) continue;
    const end = match.index + match[0].length;
    const currency = currencyAround(text.slice(Math.max(0, match.index - 20), match.index), text.slice(end, end + 24));
    if (!currency) continue;
    const rate = USD_PER_UNIT[currency];
    fees.push(rate === undefined ? { known: false, amount, currency, usd: 0 } : { known: true, amount, currency, usd: roundUsd(amount * rate) });
  }
  return fees;
}

function roundUsd(value: number) {
  return value >= 10 ? Math.round(value) : Math.round(value * 100) / 100;
}

function parseNumber(raw: string): number | null {
  const text = raw.replace(/\s/g, "");
  const thousands = /^\d{1,3}(?:[.,]\d{3})+$/.test(text);
  const value = thousands ? Number(text.replace(/[.,]/g, "")) : Number(text.replace(/,(?=\d{1,2}$)/, ".").replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

const COUNT = "\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve";
const STAY = new RegExp(`((?:(?:${COUNT})\\s*(?:,|/|or|and|to|-|–)\\s*)*)(${COUNT})[\\s-]*(?:calendar |consecutive |full )?(day|week|month|year)s?`, "gi");
const WINDOW_BEFORE = /(?:in any|in every|in each|in a|within|within any|within a|within each|per|every|each|out of|during any|of any|over)\s*(?:period of\s*)?$/i;

export function readStay(text: string): { days: number | null; several: boolean } {
  if (!text.trim()) return { days: null, several: false };
  let stays: number[] = [];
  const yearly: number[] = [];
  for (const match of text.matchAll(STAY)) {
    if (WINDOW_BEFORE.test(text.slice(0, match.index).trimEnd() + " ")) continue;
    const perYear = /^\s*(?:per|a|in a|in any|each|every|in one)\s+(?:calendar\s+)?year/i.test(text.slice(match.index + match[0].length));
    const counts = [...match[1].matchAll(new RegExp(COUNT, "gi")).map((count) => count[0]), match[2]];
    for (const count of counts) {
      const days = durationDays(`${count} ${match[3]}`);
      const into = perYear ? yearly : stays;
      if (days !== null && !into.includes(days)) into.push(days);
    }
  }
  if (stays.length === 0) stays = yearly;
  if (stays.length === 0) {
    const bare = /^\D{0,12}(\d{1,3})\D{0,12}$/.exec(text.trim());
    return { days: bare ? Number(bare[1]) : null, several: false };
  }
  return { days: stays[0], several: stays.length > 1 };
}

export const parseStay = (text: string) => readStay(text).days;

export function parseProcessing(text: string): number | null {
  if (!text.trim()) return null;
  const hours = /(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*hours?/i.exec(text);
  if (hours) return Math.ceil(Number(hours[2] ?? hours[1]) / 24);
  const range = /(\d+)\s*(?:-|–|to)\s*(\d+)\s*(?:working |business |calendar |work )?(day|week|month)s?/i.exec(text);
  if (range) return Number(range[2]) * { day: 1, week: 7, month: 30 }[range[3].toLowerCase() as "day" | "week" | "month"];
  const plain = /(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:working |business |calendar |work )?(day|week|month)s?/i.exec(text);
  if (plain) return durationDays(`${plain[1]} ${plain[2]}`);
  if (/\bminutes?\b|\bimmediate|\binstant|\bon the spot\b|\bsame day\b/i.test(text)) return 0;
  return null;
}

export const firstUrl = (text: string) => /https?:\/\/[^\s)>\]"']+/i.exec(text)?.[0].replace(/[.,;]+$/, "") ?? "";
