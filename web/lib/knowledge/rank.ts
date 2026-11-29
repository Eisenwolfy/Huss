export type RankDoc = {
  id: number;
  heading: string;
  text: string;
  topic?: string;
  context?: string;
  embedding?: readonly number[];
  preferred?: boolean;
};

export type RankOptions = {
  query: string;
  queryEmbedding?: readonly number[];
  topic?: string;
  limit?: number;
  minCoverage?: number;
  minSimilarity?: number;
};

export type Ranked<T extends RankDoc> = {
  doc: T;
  score: number;
  lexical: number;
  coverage: number;
  similarity: number | null;
};

export const MIN_COVERAGE = 0.55;
export const MIN_SIMILARITY = 0.4;

const K1 = 1.2;
const B = 0.75;
const RRF_K = 60;
const TOPIC_BOOST = 1.15;
const HEADING_BOOST = 0.25;
const TOPIC_SIMILARITY_BONUS = 0.02;
const CONTEXT_WEIGHT = 0.5;
const SYNONYM_WEIGHT = 0.6;

const STOP_WORDS = new Set(
  (
    "a an the of to in on at for from by with and or but if then than so as is are was were be been being am " +
    "do does did done can could should would will shall may might must have has had having i me my mine we us " +
    "our you your he she it its they their them this that these those what which who whom whose when where " +
    "why how there here about into onto over under through without within via during while until upon up " +
    "out off any some all each every other another such both either also much many more most very just only " +
    "still already ever please get got need needs needed want wants take takes taken make makes made go " +
    "goes going come comes let tell know say not no yes s t d ll re ve"
  ).split(" "),
);

const SYNONYM_LIST: Record<string, string> = {
  fee: "cost price charge",
  cost: "fee price charge",
  price: "fee cost charge",
  pay: "payment fee",
  payment: "pay fee",
  photo: "photograph picture",
  photograph: "photo picture",
  picture: "photo photograph",
  document: "paper documentation certificate",
  paper: "document",
  apply: "application submit",
  application: "apply",
  submit: "apply submission lodge",
  embassy: "consulate mission",
  consulate: "embassy mission",
  extend: "extension prolong",
  extension: "extend",
  open: "office consular",
  transit: "layover stopover transfer",
  layover: "transit stopover",
  stopover: "transit layover",
  vaccination: "vaccine immunisation immunization",
  vaccine: "vaccination",
  insurance: "insured",
  require: "requirement",
  requirement: "require",
  valid: "validity",
  validity: "valid",
  child: "children minor",
  children: "child minor",
  kid: "child children minor",
  minor: "child children",
  consent: "permission authorisation authorization signed",
  permission: "consent authorisation authorization",
  parent: "mother father guardian",
  guardian: "parent",
  pet: "animal dog cat",
  animal: "pet dog cat",
  money: "fund cash financial bank",
  fund: "money financial bank",
  cash: "money currency",
  duration: "period length",
  exempt: "exemption",
  exemption: "exempt",
  resident: "residence reside live",
  live: "resident reside residence",
  citizen: "national nationality",
  national: "citizen nationality",
  online: "electronic evisa portal",
  work: "employment",
  penalty: "fine punishment",
  arrive: "arrival",
  arrival: "arrive",
  enter: "entry",
  entry: "enter",
};

const INTENT_LIST: [RegExp, string][] = [
  [/\bhow much\b/, "fee cost price charge"],
  [/\bhow long\b/, "day week month duration period"],
  [/\bwhere\b/, "embassy consulate mission centre center online office"],
];

export function plainText(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, "$1")
    .replace(/\bhttps?:\/\/\S+/g, " ");
}

function stem(word: string): string {
  if (word.length <= 3) return word;
  let stemmed = word;
  if (stemmed.endsWith("s") && !/(ss|us|is)$/.test(stemmed)) {
    if (stemmed.endsWith("ies") && stemmed.length > 4) stemmed = `${stemmed.slice(0, -3)}y`;
    else if (/(sses|shes|ches|xes|zes)$/.test(stemmed)) stemmed = stemmed.slice(0, -2);
    else stemmed = stemmed.slice(0, -1);
  }
  if (stemmed.length > 5) {
    if (stemmed.endsWith("ied")) stemmed = `${stemmed.slice(0, -3)}y`;
    else if (stemmed.endsWith("ing")) stemmed = stemmed.slice(0, -3);
    else if (stemmed.endsWith("ed")) stemmed = stemmed.slice(0, -2);
  }
  if (/([bdfgklmnprtv])\1$/.test(stemmed)) stemmed = stemmed.slice(0, -1);
  if (stemmed.length > 4 && stemmed.endsWith("e")) stemmed = stemmed.slice(0, -1);
  return stemmed;
}

const SEPARATORS = /[^\p{L}\p{N}\p{M}]+/u;

export function tokenize(text: string): string[] {
  const words = plainText(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(SEPARATORS);
  const tokens: string[] = [];
  for (const word of words) {
    if (!word || STOP_WORDS.has(word)) continue;
    tokens.push(stem(word));
  }
  return tokens;
}

const stems = (words: string) => words.split(" ").map(stem);
const SYNONYMS = new Map(Object.entries(SYNONYM_LIST).map(([word, others]) => [stem(word), stems(others)]));
const INTENTS = INTENT_LIST.map(([pattern, words]): [RegExp, string[]] => [pattern, stems(words)]);

const NATIONALITY_LIST =
  "thai thailand|german germany|french france|british britain uk|spanish spain|turkish turkey turkiye|" +
  "dutch netherlands|swiss switzerland|filipino philippines|greek greece|polish poland|swedish sweden|" +
  "danish denmark|finnish finland|irish ireland|portuguese portugal|norwegian norway|belgian belgium|" +
  "czech czechia|lebanese lebanon|burmese myanmar|emirati emirates uae|saudi arabia|american usa america|" +
  "chinese china prc|japanese japan|vietnamese vietnam|taiwanese taiwan|nepalese nepali nepal|" +
  "kazakh kazakhstan|uzbek uzbekistan|afghan afghanistan|lao laos|bangladeshi bangladesh|pakistani pakistan|" +
  "israeli israel|iraqi iraq|peruvian peru|argentine argentinian argentina";
const NATIONALITIES = new Map<string, string[]>();
for (const entry of NATIONALITY_LIST.split("|")) {
  const forms = stems(entry);
  for (const form of forms) NATIONALITIES.set(form, forms.filter((other) => other !== form));
}

function nationalityForms(token: string): string[] {
  const listed = NATIONALITIES.get(token);
  if (listed) return listed;
  if (token.length < 5) return [];
  const base = token.slice(0, -1);
  const forms: string[] = [];
  const cut = (letters: number) => token.slice(0, -letters);
  if (token.endsWith("ian")) forms.push(`${cut(3)}ia`, `${cut(3)}a`, `${cut(3)}y`, cut(3));
  else if (token.endsWith("an")) forms.push(`${cut(2)}a`, `${cut(2)}o`);
  else if (token.endsWith("es")) forms.push(`${cut(2)}a`, cut(2));
  else if (token.endsWith("i")) forms.push(base);
  if (token.endsWith("a")) forms.push(`${token}n`, `${base}ian`);
  else if (token.endsWith("y") || token.endsWith("o")) forms.push(`${base}ian`, `${base}an`);
  else forms.push(`${token}ian`, `${token}i`, `${token}es`);
  return forms;
}

type TermGroup = Map<string, number>;

function queryGroups(query: string): TermGroup[] {
  const groups: TermGroup[] = [];
  const taken = new Set<string>();
  let words = query.toLowerCase();
  const hints: string[][] = [];
  for (const [pattern, terms] of INTENTS) {
    if (!pattern.test(words)) continue;
    words = words.replace(pattern, " ");
    hints.push(terms);
  }
  for (const token of tokenize(words)) {
    if (taken.has(token)) continue;
    const group: TermGroup = new Map([[token, 1]]);
    for (const form of nationalityForms(token)) group.set(form, 1);
    for (const synonym of SYNONYMS.get(token) ?? []) {
      if (!group.has(synonym)) group.set(synonym, SYNONYM_WEIGHT);
    }
    for (const term of group.keys()) taken.add(term);
    groups.push(group);
  }
  for (const terms of hints) {
    if (terms.some((term) => taken.has(term))) continue;
    groups.push(new Map(terms.map((term) => [term, SYNONYM_WEIGHT])));
  }
  return groups;
}

function counts(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const token of tokens) map.set(token, (map.get(token) ?? 0) + 1);
  return map;
}

function groupFrequency(group: TermGroup, words: Map<string, number>): number {
  let total = 0;
  for (const [term, weight] of group) total += weight * (words.get(term) ?? 0);
  return total;
}

export type LexicalScore = { bm25: number; coverage: number; headingShare: number };

export function lexicalScores(query: string, docs: readonly RankDoc[]): LexicalScore[] {
  const groups = queryGroups(query);
  if (!groups.length || !docs.length) {
    return docs.map(() => ({ bm25: 0, coverage: 0, headingShare: 0 }));
  }
  const indexed = docs.map((doc) => {
    const heading = tokenize(doc.heading);
    const body = tokenize(doc.text);
    return {
      heading: counts(heading),
      words: counts([...heading, ...body]),
      context: counts(tokenize(doc.context ?? "")),
      length: heading.length + body.length,
    };
  });
  const averageLength = indexed.reduce((sum, doc) => sum + doc.length, 0) / indexed.length || 1;

  const frequencies = groups.map((group) =>
    indexed.map(
      (doc) => groupFrequency(group, doc.words) + CONTEXT_WEIGHT * groupFrequency(group, doc.context),
    ),
  );
  const rarity = frequencies.map((perDoc) => {
    const containing = perDoc.filter((frequency) => frequency > 0).length;
    return Math.log(1 + (docs.length - containing + 0.5) / (containing + 0.5));
  });
  const totalRarity = rarity.reduce((sum, value) => sum + value, 0);

  return indexed.map((doc, d) => {
    let bm25 = 0;
    let covered = 0;
    let inHeading = 0;
    groups.forEach((group, g) => {
      const frequency = frequencies[g][d];
      if (frequency <= 0) return;
      const norm = K1 * (1 - B + (B * Math.max(doc.length, averageLength)) / averageLength);
      bm25 += (rarity[g] * frequency * (K1 + 1)) / (frequency + norm);
      covered += rarity[g];
      if (groupFrequency(group, doc.heading) > 0) inHeading += rarity[g];
    });
    return { bm25, coverage: covered / totalRarity, headingShare: inHeading / totalRarity };
  });
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

export function reciprocalRankFusion(rankings: readonly (readonly number[])[], k = RRF_K): Map<number, number> {
  const scores = new Map<number, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, place) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + place + 1));
    });
  }
  return scores;
}

export function rankPassages<T extends RankDoc>(docs: readonly T[], options: RankOptions): Ranked<T>[] {
  const { query, queryEmbedding, topic, limit = 5 } = options;
  const minCoverage = options.minCoverage ?? MIN_COVERAGE;
  const minSimilarity = options.minSimilarity ?? MIN_SIMILARITY;

  const lexical = lexicalScores(query, docs);
  const entries = docs.map((doc, i) => {
    const matchesTopic = Boolean(topic) && doc.topic === topic;
    const comparable = queryEmbedding?.length && doc.embedding?.length === queryEmbedding.length;
    const similarity = comparable ? cosineSimilarity(queryEmbedding, doc.embedding!) : null;
    return {
      doc,
      coverage: lexical[i].coverage,
      lexical:
        lexical[i].bm25 * (1 + HEADING_BOOST * lexical[i].headingShare) * (matchesTopic ? TOPIC_BOOST : 1) * (doc.preferred ? TOPIC_BOOST : 1),
      similarity,
      semantic: similarity === null ? null : similarity + (matchesTopic ? TOPIC_SIMILARITY_BONUS : 0) + (doc.preferred ? TOPIC_SIMILARITY_BONUS : 0),
    };
  });

  const byWords = entries
    .filter((entry) => entry.lexical > 0)
    .sort((a, b) => b.lexical - a.lexical || a.doc.id - b.doc.id)
    .map((entry) => entry.doc.id);
  const byMeaning = entries
    .filter((entry) => entry.semantic !== null)
    .sort((a, b) => b.semantic! - a.semantic! || a.doc.id - b.doc.id)
    .map((entry) => entry.doc.id);
  const fused = reciprocalRankFusion(byMeaning.length ? [byWords, byMeaning] : [byWords]);

  return entries
    .filter(
      (entry) =>
        (entry.lexical > 0 && entry.coverage >= minCoverage) ||
        (entry.similarity !== null && entry.similarity >= minSimilarity),
    )
    .map((entry) => ({
      doc: entry.doc,
      score: fused.get(entry.doc.id) ?? 0,
      lexical: entry.lexical,
      coverage: entry.coverage,
      similarity: entry.similarity,
    }))
    .sort((a, b) => b.score - a.score || b.lexical - a.lexical || a.doc.id - b.doc.id)
    .slice(0, limit);
}
