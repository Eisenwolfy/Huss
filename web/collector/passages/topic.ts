import { plainText } from "@/lib/knowledge/rank";
import type { Topic } from "@/lib/knowledge/topics";

type Rule = [pattern: RegExp, weight: number];

const RULES: [Exclude<Topic, "other">, Rule[]][] = [
  [
    "photo",
    [
      [/\bphoto(graph)?s?\b/g, 3],
      [/\b(passport[- ]siz(e|ed)|white background|plain background|35\s?(mm)?\s?[x×]\s?45|2\s?[x×]\s?2 inch(es)?|head ?shot|facial (expression|features)|neutral expression|head covering|taken within the (last|past))\b/g, 3],
    ],
  ],
  [
    "transit",
    [
      [/\btransit(s|ing)?\b/g, 3],
      [/\b(layovers?|stopovers?|connecting flights?|onward (flight|journey|ticket|travel)|third country|airside|vftf|twov)\b/g, 2],
    ],
  ],
  [
    "health_and_insurance",
    [
      [/\binsurance\b/g, 3],
      [/\b(vaccin\w+|yellow fever|immuni[sz]ations?|health (declaration|certificate|requirements?|screening|insurance)|medical (certificate|examination|insurance|cover)|covid(-19)?|quarantine|pcr|infectious disease)\b/g, 2.5],
    ],
  ],
  [
    "money_and_customs",
    [
      [/\bcustoms\b/g, 3],
      [/\b(duty[- ]free|dutiable|currency|cash|prohibited (items|goods)|controlled (items|goods|drugs|substances)|medications?|medicines?|tobacco|cigarettes|alcohol|liquor|chewing gum|firearms)\b/g, 2],
      [/\b(sufficient|adequate|enough) (funds|finances|money|means)\b|\bmeans of (subsistence|support)\b|\bproof of (adequate )?(funds|finance)\b/g, 2],
    ],
  ],
  [
    "fees",
    [
      [/\bfees?\b/g, 2.5],
      [/\b(costs?|prices?|charges?|charged|payments?|pay|paid|payable|non-?refundable|refund(ed|able)?)\b/g, 1.5],
      [/\b(usd|us\$|eur|gbp|sgd|s\$|myr|thb|baht|ringgit|dollars?|euros?|pounds?)\b|[$€£฿]\s?\d/g, 1],
      [/\b(free of charge|credit card|debit card|money order|cashier'?s che(ck|que)|bank transfer)\b/g, 1.5],
    ],
  ],
  [
    "processing_time",
    [
      [/\bprocessing (times?|period|takes?)\b/g, 3],
      [/\b(working|business) days?\b/g, 2],
      [/\b(takes?|taking|processed within|within) (approximately |about |around |up to |at least )?\d+ (to \d+ )?(working |business |calendar )?(days?|weeks?|months?|hours?)\b/g, 2],
      [/\b\d+ (days?|weeks?|months?) (before|prior to|in advance|ahead)\b/g, 2],
      [/\b(in advance|how long|turnaround|expedited?|urgent(ly)?|express service|status of (your|the) (visa )?application)\b/g, 1],
    ],
  ],
  [
    "forms",
    [
      [/\bapplication forms?\b/g, 3],
      [/\bforms?\b/g, 1.5],
      [/\b(arrival card|landing card|declaration form|fill(ed|ing)? (in|out)|duly (completed|signed)|completed and signed|download(ed|able)?|signature|tm\.? ?\d+)\b/g, 1.5],
    ],
  ],
  [
    "where_to_apply",
    [
      [/\b(where|how) to apply\b/g, 3],
      [/\b(embass(y|ies)|consulates?|consulate-general|high commissions?|overseas missions?|visa (application )?cent(re|er)s?|vfs|authori[sz]ed (visa )?agents?)\b/g, 1.5],
      [/\b(jurisdiction|appointments?|in person|by (post|mail)|(office|opening|working) hours|submit(ted)? (at|to|through|via|online)|appl(y|ied|ications?) (online|at|through|in person|via)|e-?visa (system|portal|website|platform)|online (application|portal)|residents? of|residing in)\b/g, 2],
    ],
  ],
  [
    "documents",
    [
      [/\b(required|supporting|necessary|additional|following|relevant) documents?\b/g, 3],
      [/\bdocuments? (required|needed|to (upload|submit|bring|provide|prepare))\b/g, 3],
      [/\b(checklists?|bank statements?|proof of (accommodation|income|employment|residence|relationship|stay|travel|onward travel)|invitation letters?|letters? of (invitation|introduction|employment|consent|guarantee)|employment letter|(flight|travel) (itinerary|ticket|reservation|booking)|(hotel|accommodation) (booking|reservation)s?|(birth|marriage) certificates?|copy of (the |your |a |an )?(valid )?(passport|visa|permanent|residence|id)\w*|biodata page|return ticket)\b/g, 1.5],
      [/\bdocuments?\b/g, 0.5],
    ],
  ],
  [
    "stay_and_extension",
    [
      [/\b(exten(d|ds|ded|ding|sions?)|overstay(s|ing|ed)?)\b/g, 3],
      [/\b(period|length|duration) of (the |your )?stay\b/g, 2.5],
      [/\b(stay|remain)(ing)? (in \w+ )?(for )?(up to|of up to|not exceeding|not more than|no more than|a maximum of|a period of)\b/g, 2],
      [/\b(re-?entry|visit pass|stvp|e-?pass|maximum stay|days? per (visit|entry))\b/g, 1.5],
      [/\b(validity of (the |your )?visa|valid for \d+ (days?|months?|years?))\b/g, 1],
    ],
  ],
  [
    "entry_rules",
    [
      [/\bvisa[- ](exempt(ion|ed)?s?|free|waiver)\b/g, 2],
      [/\b(visa on arrival|voa|entry (visa|requirements?|rules?|conditions?|permit)|visa requirements?)\b/g, 2],
      [/\b(do(es)? not|don't|doesn't|no) (need|require)( a| an)? visa\b|\b(need|require[sd]?|requiring)( a| an)?( valid)?( entry)? visa\b|\bvisa (is |are )?(not )?required\b|\bwithout a visa\b/g, 2],
      [/\b(nationals?|citizens?|passport holders?|holders? of) (of|from)?\b/g, 1],
      [/\b(eligib(le|ility)|ordinary passports?|travel documents?|immigration (officers?|clearance|checkpoints?|authorit(y|ies))|refused entry|entry (is|will be|may be) (refused|denied)|blank pages?|valid for at least|months? validity|bilateral agreements?)\b/g, 1],
    ],
  ],
];

const HEADING_WEIGHT = 3;
const MAX_HITS = 3;
const MIN_SCORE = 2;

const hits = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

export function labelTopic(passage: { heading: string; text: string }): Topic {
  const path = plainText(passage.heading).toLowerCase().split(" > ");
  const heading = path.pop() ?? "";
  const above = path.join(" ");
  const text = plainText(passage.text).toLowerCase().replace(/\s+/g, " ");
  let best: Topic = "other";
  let bestScore = 0;
  for (const [topic, rules] of RULES) {
    let score = 0;
    for (const [pattern, weight] of rules) {
      score +=
        weight *
        (HEADING_WEIGHT * hits(heading, pattern) + hits(above, pattern) + Math.min(MAX_HITS, hits(text, pattern)));
    }
    if (score > bestScore) {
      best = topic;
      bestScore = score;
    }
  }
  return bestScore >= MIN_SCORE ? best : "other";
}
