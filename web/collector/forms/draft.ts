import { z } from "zod";
import type { FormField } from "@/lib/ai/schemas";
import { FORM_KINDS, type FormKind } from "@/lib/forms/schema";
import type { Asker } from "@/collector/extract/model";
import { placeBox, type FormLayout, type PageLayout } from "./layout";

const field = {
  label: z.string().describe("The form's own name for this place, in English, a few words."),
  instruction: z.string().describe("One or two plain sentences on what to write or tick here."),
  example: z.string().describe("A realistic made-up value, or an empty string when an example makes no sense (a signature, a tick box)."),
  tips: z.array(z.string()).max(2).describe("Up to two short hints the form itself gives for this place. Empty when it gives none."),
};

const flatAnswer = z.object({
  fields: z.array(
    z.object({
      line: z.number().int().min(1).describe("The number of the line that names this place."),
      where: z.enum(["blank", "right", "below"]).describe("blank: on the dots or underscores of that line. right: to the right of its words. below: under it."),
      ...field,
    }),
  ),
});

const fillableAnswer = z.object({
  fields: z.array(
    z.object({
      first: z.number().int().min(1).describe("The number of the field. For several tick boxes that answer one question, the first of them."),
      last: z.number().int().min(1).describe("The same number, or the last tick box of that question."),
      ...field,
    }),
  ),
});

const aboutAnswer = z.object({
  title: z.string().describe("What the form is called, in English, as printed on it: 'Visa application form'."),
  issuer: z.string().describe("The authority that issues it, in English. Empty when the form does not say."),
  kind: z
    .enum(FORM_KINDS)
    .describe(
      "What the form is for. short_stay_application: applying for a visa or entry permit for a visit (tourism, family, business, transit). invitation: a letter of invitation, sponsorship, guarantee or accommodation written by a host. extension: extending a visa or a stay. long_stay: work, study, residence, immigration, any stay that is not a visit. other: anything else, or when the form does not say.",
    ),
  countries: z
    .array(
      z.object({
        country: z.string().describe("The country, by its English name."),
        quote: z.string().describe("The exact words on the form that name it, copied as printed: 'Republik Österreich', 'Embassy of Mongolia'."),
      }),
    )
    .describe("The country whose authorities this form is handed to, only when the form itself names it. Empty when it names none. Do not guess from the language."),
  languages: z.array(z.string()).describe("The languages the form's own labels are printed in, as ISO 639-1 codes: ['en', 'ru']."),
  mission: z.string().describe("The embassy or consulate the form names as the one it is for ('Embassy of Mongolia in Ankara'). Empty when it names none."),
  forWhom: z
    .string()
    .describe("Who fills this form in and whose case it is for, in one short sentence, only as far as the form itself says: 'The applicant, for a visit of up to 90 days', 'An organisation inviting a foreign visitor, on its letterhead and signed by its director'. Empty when the form does not say."),
});

export type About = {
  title: string;
  issuer: string;
  kind?: FormKind;
  countries: { country: string; quote: string }[];
  languages: string[];
  mission: string;
  forWhom?: string;
};

const RULES = `You prepare a walk-through that helps a traveller fill in an official form by themselves.
- Give one entry for every place the applicant must write, tick or sign, in the order they come on the page.
- Leave out what the office fills in ("for official use only"), headings, and notes.
- Write the instruction from what the form says (the format it asks for, block letters, which document to copy from). Never invent a requirement the form does not state.
- Plain words, one or two short sentences. The applicant is not an expert and may not be a native speaker.
- When the form is in two languages, use the English.`;

export type Draft = { fields: FormField[]; notes: string[] };

export const HEADER_LINES = 25;
export const headerOf = (layout: FormLayout) => (layout.pages[0]?.lines ?? []).slice(0, HEADER_LINES).map((line) => line.text);

export async function readAbout(asker: Asker, layout: FormLayout, known: { label: string; publisher: string; pageTitle: string }): Promise<About> {
  const empty: About = { title: "", issuer: "", countries: [], languages: [], mission: "" };
  const answer = await asker
    .ask({
      label: "form title",
      schema: aboutAnswer,
      instructions: "You describe an official form from its first lines. Answer only from the text given: when the form does not say something, leave it empty.",
      prompt: `The page "${known.pageTitle}" of ${known.publisher || "an official site"} links to this form as "${known.label}".\n\nIts first lines:\n${headerOf(layout).join("\n")}`,
    })
    .catch(() => empty);
  return {
    title: (answer.title ?? "").trim(),
    issuer: (answer.issuer ?? "").trim(),
    kind: answer.kind,
    countries: (answer.countries ?? []).filter((entry) => entry?.country?.trim() && entry?.quote?.trim()),
    languages: (answer.languages ?? []).filter((code) => typeof code === "string"),
    mission: (answer.mission ?? "").trim(),
    forWhom: (answer.forWhom ?? "").trim().slice(0, 240),
  };
}

const numbered = (page: PageLayout) =>
  page.lines.map((line, index) => `${index + 1}${line.blank ? " [to write on]" : ""}: ${line.text.slice(0, 200)}`).join("\n");

function near(page: PageLayout, index: number) {
  const { box } = page.widgets[index];
  const middle = box.y + box.height / 2;
  const sameRow = page.lines.filter((line) => line.box.y <= middle && line.box.y + line.box.height >= middle && line.box.x < box.x);
  const above = page.lines.filter((line) => line.box.y + line.box.height <= box.y + 0.004 && box.y - line.box.y < 0.05);
  const found = sameRow.at(-1) ?? above.sort((a, b) => Math.abs(a.box.x - box.x) - Math.abs(b.box.x - box.x))[0];
  return found?.text.slice(0, 120) ?? "";
}

export async function draftFields(asker: Asker, layout: FormLayout, log: (line: string) => void = () => {}): Promise<Draft> {
  const notes: string[] = [];

  const fields: FormField[] = [];
  for (const page of layout.pages) {
    const id = (position: number) => `p${page.number}-${position + 1}`;
    const common = (entry: z.infer<typeof flatAnswer>["fields"][number] | z.infer<typeof fillableAnswer>["fields"][number]) => ({
      label: entry.label.trim(),
      page: page.number,
      instruction: entry.instruction.trim(),
      ...(entry.example.trim() ? { example: entry.example.trim() } : {}),
      ...(entry.tips.filter((tip) => tip.trim()).length ? { tips: entry.tips.filter((tip) => tip.trim()) } : {}),
      sourceIds: ["form"],
    });
    try {
      if (layout.fillable && page.widgets.length) {
        const list = page.widgets
          .map((widget, index) => `${index + 1} (${widget.kind}${widget.hint ? `, hint "${widget.hint.slice(0, 80)}"` : ""}${widget.name ? `, named "${widget.name.slice(0, 60)}"` : ""}): near "${near(page, index)}"`)
          .join("\n");
        const answer = await asker.ask({
          label: `form page ${page.number}`,
          schema: fillableAnswer,
          instructions: `${RULES}\n\nThis PDF has fields of its own. They are numbered below with the words printed nearest each. Point at them by number.`,
          prompt: `Page ${page.number} of ${layout.pageCount}.\n\nThe page's text:\n${page.lines.map((line) => line.text).join("\n").slice(0, 6000)}\n\nIts fields:\n${list}`,
        });
        for (const entry of answer.fields) {
          const from = Math.min(entry.first, entry.last);
          const to = Math.max(entry.first, entry.last);
          const boxes = page.widgets.slice(from - 1, to).map((widget) => widget.box);
          if (!boxes.length || !entry.label.trim()) {
            notes.push(`page ${page.number}: "${entry.label}" points at field ${entry.first}, which is not on the page: left out`);
            continue;
          }
          const x = Math.min(...boxes.map((box) => box.x));
          const y = Math.min(...boxes.map((box) => box.y));
          fields.push({
            id: id(fields.length),
            ...common(entry),
            box: { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y },
          });
        }
      } else if (page.lines.length) {
        const answer = await asker.ask({
          label: `form page ${page.number}`,
          schema: flatAnswer,
          instructions: `${RULES}\n\nThe page is given as numbered lines. "[to write on]" marks a line with dots or underscores for the answer. Point at the line that names each place, and say where the answer goes.`,
          prompt: `Page ${page.number} of ${layout.pageCount}.\n\n${numbered(page).slice(0, 9000)}`,
        });
        for (const entry of answer.fields) {
          const line = page.lines[entry.line - 1];
          if (!line || !entry.label.trim()) {
            notes.push(`page ${page.number}: "${entry.label}" points at line ${entry.line}, which is not on the page: left out`);
            continue;
          }
          const where = entry.where === "blank" && !line.blank ? "right" : entry.where;
          fields.push({ id: id(fields.length), ...common(entry), box: placeBox(line, where) });
        }
      }
    } catch (error) {
      notes.push(`page ${page.number}: could not be drafted (${error instanceof Error ? error.message.slice(0, 160) : String(error)})`);
    }
    log(`  page ${page.number}: ${fields.filter((entry) => entry.page === page.number).length} field(s)`);
  }
  return { fields, notes };
}
