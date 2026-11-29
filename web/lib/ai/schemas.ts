import { z } from "zod";
import { ISSUER_GROUPS } from "@/lib/visa/schema";

export const sourceSchema = z.object({
  id: z.string(),
  title: z.string(),
  publisher: z.string().optional(),
  url: z.url().optional(),
  excerpt: z.string().optional(),
  checkedAt: z.string().optional(),
});
export type Source = z.infer<typeof sourceSchema>;

const sourceIds = z
  .array(z.string())
  .default([])
  .describe(
    "IDs of sources returned by earlier tool results that back this up. Leave empty when no tool result gave you one. Never invent an ID.",
  );

export const planStepStatus = z.enum(["todo", "in_progress", "done", "blocked"]);
export type PlanStepStatus = z.infer<typeof planStepStatus>;

export const taskActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("form").describe("Open a form from the list of available forms and guide them through it."),
    formId: z.string(),
  }),
  z.object({
    kind: z.literal("download").describe("Give them a file from an official site to save."),
    url: z.string().describe("The address exactly as it appears in a stored page or a tool result."),
    label: z.string().max(36).optional().describe("What the button says, like 'Download the form'."),
  }),
  z.object({
    kind: z.literal("link").describe("Open an official page where the next thing is done: the online application, the appointment system, the payment."),
    url: z.string().describe("The address exactly as it appears in a stored page or a tool result."),
    label: z.string().max(36).describe("What the button says, starting with a verb: 'Start the application'."),
  }),
  z.object({
    kind: z.literal("ask").describe("Have them ask you for the help this task needs: drafting an email, explaining a rule, choosing between options."),
    label: z.string().max(36).describe("What the button says, starting with a verb: 'Draft the email'."),
    message: z.string().max(240).describe("What is sent to you in their name when they press it, in their words: 'Please draft the email asking the hotel for a booking confirmation.'"),
  }),
  z.object({
    kind: z.literal("date").describe("Check a date they read off a document against a limit, like a passport's expiry date."),
    label: z.string().max(36).describe("What the button says: 'Check my passport'."),
    question: z.string().max(120).describe("What to ask: 'When does your passport expire?'"),
    notBefore: z.iso.date().optional().describe("The date must be this day or later. YYYY-MM-DD."),
    notAfter: z.iso.date().optional().describe("The date must be this day or earlier. YYYY-MM-DD."),
    saves: z
      .discriminatedUnion("fact", [
        z.object({ fact: z.literal("passport_expiry"), passport: z.string().regex(/^[A-Z]{2}$/).describe("ISO code of the passport's country.") }),
        z.object({
          fact: z.literal("document_expiry"),
          issuer: z.string().describe("ISO code of the country that issued the visa or permit, or 'schengen'."),
          kind: z.enum(["visa", "residence_permit"]),
        }),
      ])
      .optional()
      .describe("Set it when the date is the expiry date of their passport, or of a visa or permit they hold: the app then keeps the answer in their profile, and they are never asked again."),
  }),
]);
export type TaskAction = z.infer<typeof taskActionSchema>;

export const planTaskSchema = z.object({
  id: z.string().describe("Stable ID, unique within the step. Keep it the same when you update the plan."),
  title: z.string().describe("One concrete thing to have or do, with its numbers: 'One 35x45 mm photo taken after 12 September'. Never two things in one."),
  doneWhen: z.string().describe("How they can tell by themselves that it is done, as something they can look at: 'The expiry date printed in your passport is 12 June 2027 or later.'"),
  why: z.string().optional().describe("One short line on why it is asked for, when a source says or it is plain."),
  effort: z.string().optional().describe("Roughly what it takes, when you know: '10 minutes', 'about 3 working days, USD 25'."),
  dueBy: z.iso.date().optional().describe("The day to have it by, YYYY-MM-DD, worked back from the day they must apply. Only when you know their travel dates."),
  done: z.boolean().default(false).describe("True once they told you it is done, or the app told you they ticked it."),
  action: taskActionSchema.optional().describe("The one button that moves this task forward. Leave out when there is nothing the app can do for it."),
  sourceIds,
});
export type PlanTask = z.infer<typeof planTaskSchema>;

export const planSchema = z.object({
  title: z.string().describe("Short name of the plan, like 'Tourist visa for Japan'."),
  summary: z.string().optional().describe("One or two sentences on what the plan covers."),
  deadline: z
    .object({
      date: z.iso.date().describe("The last sensible day to hand the application in, YYYY-MM-DD."),
      reason: z.string().describe("How you worked it out: 'You fly on 24 March and the consulate takes about 5 working days.'"),
    })
    .optional()
    .describe("Only when you know their travel dates and the processing time."),
  steps: z
    .array(
      z.object({
        id: z.string().describe("Stable ID. Keep it the same when you update the plan."),
        title: z.string().describe("The action, starting with a verb."),
        detail: z
          .string()
          .describe("One or two sentences on what this step is for. The things to do go in `tasks`, not here."),
        status: planStepStatus,
        tasks: z
          .array(planTaskSchema)
          .max(12)
          .optional()
          .describe("Everything this step takes, one task for each thing, in the order to do them. Give them for every step that is more than a single action."),
        sourceIds,
      }),
    )
    .min(1),
});
export type Plan = z.infer<typeof planSchema>;

export const questionKind = z.enum(["choice", "text", "number", "date", "date_range", "country", "countries"]);
export type QuestionKind = z.infer<typeof questionKind>;

export const questionSchema = z.object({
  id: z.string().describe("Short stable ID, like 'dates' or 'stopovers'."),
  kind: questionKind.describe(
    "choice: pick from options. text: a free answer. number: a whole number, with a unit. date: one calendar date. date_range: a first and a last day asked together, such as the day they arrive and the day they leave. country: exactly one country, such as where they live. countries: several countries, such as the stops on the route.",
  ),
  question: z.string().describe("The question, as you would ask it aloud."),
  help: z
    .string()
    .optional()
    .describe("One short line shown under the question: why you ask, or how to answer."),
  options: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        description: z.string().optional(),
      }),
    )
    .max(8)
    .optional()
    .describe("Only for kind 'choice': the answers to pick from."),
  allowMultiple: z
    .boolean()
    .optional()
    .describe(
      "Only for kind 'choice': whether more than one option may be picked (default no).",
    ),
  dateRange: z
    .enum(["future", "past", "any"])
    .optional()
    .describe(
      "For kinds 'date' and 'date_range'. future: today or later, like travel dates or when a passport expires. past: today or earlier, like a birth date or when a passport was issued. any: either. Always set it: left out, any date since 1900 is accepted.",
    ),
  notBefore: z.iso
    .date()
    .optional()
    .describe("For 'date' and 'date_range': the earliest day that makes sense, YYYY-MM-DD, when you know one from an earlier turn (they told you they arrive on 12 March, so a hotel check-out cannot be before it). For two dates asked in this same set, use one 'date_range', or 'after'."),
  notAfter: z.iso.date().optional().describe("For 'date' and 'date_range': the latest day that makes sense, YYYY-MM-DD."),
  after: z
    .string()
    .optional()
    .describe(
      "Only for kind 'date': the id of an earlier question of kind 'date' (not 'date_range') in this same set that this date cannot come before, such as the return date after the departure date. Prefer one 'date_range' question to two dates.",
    ),
  minDays: z.number().int().min(0).optional().describe("Only for 'date_range': the fewest nights between the two dates (default 0, the same day). 12 to 26 March is 14."),
  maxDays: z.number().int().min(1).optional().describe("Only for 'date_range': the most nights between the two dates that makes sense. It counts the difference, so 12 to 26 March is 14: for a stay limit that counts both the first and the last day, give the limit minus one (89 for a 90-day limit)."),
  format: z
    .enum(["email", "phone"])
    .optional()
    .describe("Only for kind 'text': set it when the answer must be an email address or a phone number, so a mistyped one is caught."),
  min: z.number().int().optional().describe("Only for kind 'number': the smallest answer that makes sense (default 0)."),
  max: z.number().int().optional().describe("Only for kind 'number': the largest answer that makes sense, like 365 for days of a stay."),
  unit: z
    .string()
    .optional()
    .describe("Only for kind 'number': what is counted, like 'days' or 'people'."),
});
export type Question = z.infer<typeof questionSchema>;

export const questionsSchema = z.object({
  questions: z.array(questionSchema).min(1).max(5),
});

export const answersSchema = z.object({
  answers: z.array(
    z.object({
      id: z.string(),
      answer: z.string(),
      skipped: z.boolean().optional(),
    }),
  ),
});
export type Answers = z.infer<typeof answersSchema>;

export const emailDraftSchema = z.object({
  to: z
    .email()
    .optional()
    .describe(
      "The recipient's address, only when a tool result or the user gave it to you. Leave it out otherwise: the user adds it. Never guess one.",
    ),
  subject: z.string().min(1).max(200),
  body: z
    .string()
    .min(1)
    .max(4000)
    .describe(
      "Plain text, ready to send, signed with the user's name. Put anything you do not know in square brackets where it belongs, like [passport number] or [booking reference]: the user fills those in.",
    ),
  purpose: z
    .string()
    .describe("One or two sentences telling the user why this email is worth sending and what it achieves."),
  sourceIds,
});
export type EmailDraft = z.infer<typeof emailDraftSchema>;

export const boxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
});
export type Box = z.infer<typeof boxSchema>;

export const formFieldSchema = z.object({
  id: z.string(),
  label: z.string(),
  page: z.number().int().min(1),
  box: boxSchema,
  instruction: z.string(),
  example: z.string().optional(),
  tips: z.array(z.string()).optional(),
  sourceIds: z.array(z.string()),
});
export type FormField = z.infer<typeof formFieldSchema>;

export const formGuideSchema = z.object({
  id: z.string(),
  title: z.string(),
  issuer: z.string(),
  documentUrl: z.string(),
  fields: z.array(formFieldSchema).min(1),
  sources: z.array(sourceSchema),
});
export type FormGuide = z.infer<typeof formGuideSchema>;

export const visaLookupSchema = z.discriminatedUnion("covered", [
  z.object({
    covered: z.literal(false),
    destination: z.string(),
    note: z.string(),
  }),
  z.object({
    covered: z.literal(true),
    destination: z.string(),
    nationality: z.string(),
    requirement: z.enum(["visa_free", "eta", "visa_on_arrival", "e_visa", "visa_required"]),
    requirementInWords: z.string(),
    routeName: z.string(),
    maxStayDays: z.number(),
    stayRule: z.string(),
    feeUsd: z.number().nullable(),
    processingDays: z.number(),
    applyUrl: z.string(),
    conditions: z.string(),
    shortcut: z.string(),
    viaPassport: z.string().optional(),
    eachPassport: z
      .array(z.object({ passport: z.string(), requirementInWords: z.string(), maxStayDays: z.number(), onlyBecauseOf: z.string().optional() }))
      .optional(),
    alreadyHolds: z.string().optional(),
    appliesBecause: z.string().optional(),
    otherRoutes: z
      .array(
        z.object({
          requirementInWords: z.string(),
          routeName: z.string(),
          viaPassport: z.string(),
          conditions: z.string(),
          stillToKnow: z.array(z.string()),
          onlyFor: z.string().optional(),
        }),
      )
      .optional(),
    whereToApply: z
      .object({
        rule: z.enum(["residence", "anywhere", "unknown"]),
        note: z.string(),
        missions: z.array(
          z.object({ name: z.string(), city: z.string(), url: z.string(), note: z.string() }),
        ),
      })
      .nullable()
      .optional(),
    documents: z.array(z.string()),
    passportValidity: z.string(),
    applyAt: z.string().optional(),
    processingNote: z.string().optional(),
    fromItsOwnPages: z.boolean().optional(),
    caveats: z.array(z.string()),
    checkedAt: z.string(),
    confidence: z.string(),
    sources: z.array(sourceSchema),
  }),
]);
export type VisaLookup = z.infer<typeof visaLookupSchema>;

export const heldDocumentSchema = z.object({
  issuer: z
    .union([z.string().regex(/^[A-Z]{2}$/), z.enum(ISSUER_GROUPS)])
    .describe(
      "ISO code of the country that issued it. When they named only a group and not the country (\"a Schengen visa\"), the group: schengen, eu or gcc.",
    ),
  kind: z
    .enum(["visa", "residence_permit"])
    .describe("residence_permit also covers permanent residence and long-stay (D) visas."),
  multipleEntry: z
    .boolean()
    .optional()
    .describe("For a visa: whether it allows several entries. Only if they said so; otherwise leave it out."),
  used: z
    .boolean()
    .optional()
    .describe("Whether they have already entered the issuing country with it. Only if they said so; otherwise leave it out."),
  validUntil: z.iso
    .date()
    .optional()
    .describe("Its last day of validity, YYYY-MM-DD. Only a date they gave you; never estimate one."),
});

const storedPassage = z.object({
  heading: z.string(),
  text: z.string(),
  sourceId: z.string(),
  fromTheirMission: z.boolean().optional(),
});

export const knowledgeSearchSchema = z.object({
  found: z.boolean(),
  note: z.string(),
  results: z.array(
    z.object({
      destination: z.string(),
      found: z.boolean(),
      note: z.string(),
      passages: z.array(storedPassage),
      theirMissionPages: z.array(z.object({ sourceId: z.string(), title: z.string(), publisher: z.string() })).optional(),
    }),
  ),
  sources: z.array(sourceSchema),
});
export type KnowledgeSearch = z.infer<typeof knowledgeSearchSchema>;

export const messageMetadataSchema = z
  .object({ kickoff: z.boolean().optional() })
  .optional();
export type MessageMetadata = z.infer<typeof messageMetadataSchema>;

export const KICKOFF_TEXT =
  "I've just set up this trip. Please start: tell me in a sentence or two what my destinations ask of my passport, then ask me what you need to know.";

export const knowledgeListSchema = z.object({
  countries: z.array(
    z.object({
      destination: z.string(),
      rulesStored: z.boolean(),
      pagesStored: z.boolean(),
      note: z.string(),
      pages: z.array(
        z.object({
          sourceId: z.string(),
          title: z.string(),
          publisher: z.string(),
          checkedAt: z.string(),
          passages: z.number(),
          archivedCopy: z.boolean(),
          fromTheirMission: z.boolean().optional(),
        }),
      ),
      topics: z.array(z.object({ topic: z.string(), passages: z.number() })),
      nothingOn: z.array(z.string()),
    }),
  ),
  sources: z.array(sourceSchema),
});
export type KnowledgeList = z.infer<typeof knowledgeListSchema>;

export const knowledgePageSchema = z.object({
  found: z.boolean(),
  note: z.string(),
  passages: z.array(z.object({ heading: z.string(), text: z.string() })),
  nextFrom: z.number().nullable(),
  sources: z.array(sourceSchema),
});
export type KnowledgePage = z.infer<typeof knowledgePageSchema>;

export const linkedPageSchema = z.object({
  opened: z.boolean(),
  note: z.string(),
  url: z.string(),
  title: z.string(),
  kind: z.string(),
  text: z.string(),
  nextFrom: z.number().nullable(),
  sources: z.array(sourceSchema),
});
export type LinkedPage = z.infer<typeof linkedPageSchema>;

export const downloadsInputSchema = z.object({
  files: z
    .array(
      z.object({
        url: z.string().optional().describe("The address exactly as it appears in a stored page or a tool result. Leave out when you give formId."),
        formId: z.string().optional().describe("The ID of a form from the list of forms that can be opened for this trip, to hand that form over as a file."),
        title: z.string().min(2).max(90).describe("What it is, in a few words: 'Visa application form', 'Invitation letter template'."),
        note: z.string().max(160).optional().describe("One short line on what to do with it, when that helps."),
      }),
    )
    .min(1)
    .max(6),
});
export const downloadsSchema = z.object({
  note: z.string(),
  files: z.array(
    z.object({
      url: z.string(),
      href: z.string().optional(),
      title: z.string(),
      note: z.string(),
      kind: z.string(),
      host: z.string(),
      foundOn: z.string(),
    }),
  ),
  refused: z.array(z.string()),
  sources: z.array(sourceSchema),
});
export type Downloads = z.infer<typeof downloadsSchema>;

export const planShownSchema = z.object({
  shown: z.literal(true),
  plan: planSchema.optional(),
  note: z.string().optional(),
});

export const tripProgressSchema = z.record(z.string(), z.object({ title: z.string(), value: z.string().optional() }));
export type TripProgress = z.infer<typeof tripProgressSchema>;
export const taskKey = (stepId: string, taskId: string) => `${stepId}/${taskId}`;

export const travellerFactsSchema = z.object({
  passports: z
    .array(
      z.object({
        nationality: z.string().regex(/^[A-Z]{2}$/).describe("ISO code of the country that issued the passport."),
        validUntil: z.iso.date().optional().describe("Its expiry date, YYYY-MM-DD, only if they gave it."),
      }),
    )
    .max(4)
    .optional()
    .describe("A passport they hold that is not in their profile yet, or one whose expiry date they just gave."),
  residence: z.string().regex(/^[A-Z]{2}$/).optional().describe("The country they live in, ISO code."),
  documents: z
    .array(heldDocumentSchema)
    .max(8)
    .optional()
    .describe("Visas and residence permits they hold, from any country, with only the details they stated. Also used to add a detail to one already saved."),
  noLongerHeld: z
    .array(z.object({ issuer: z.string(), kind: z.enum(["visa", "residence_permit"]) }))
    .max(8)
    .optional()
    .describe("Ones in their profile that they say they no longer hold."),
  holdsNone: z.boolean().optional().describe("True when they told you they hold no visa or residence permit at all."),
});

export const savedProfileSchema = z.object({
  saved: z.boolean(),
  note: z.string(),
  profile: z.string(),
});
export type SavedProfile = z.infer<typeof savedProfileSchema>;
