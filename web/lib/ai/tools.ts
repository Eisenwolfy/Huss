import { tool, type InferUITools, type UIDataTypes, type UIMessage } from "ai";
import { z } from "zod";
import { countryName } from "@/lib/countries";
import { LIMIT_WORDS } from "@/lib/visa/limits";
import { requirementLabel } from "@/lib/visa/schema";
import { TOPICS } from "@/lib/knowledge/topics";
import {
  answersSchema,
  downloadsInputSchema,
  downloadsSchema,
  emailDraftSchema,
  formGuideSchema,
  heldDocumentSchema,
  knowledgeListSchema,
  knowledgePageSchema,
  knowledgeSearchSchema,
  linkedPageSchema,
  planSchema,
  planShownSchema,
  questionsSchema,
  savedProfileSchema,
  travellerFactsSchema,
  visaLookupSchema,
  type MessageMetadata,
  type Source,
} from "./schemas";

const PASSAGE_LIMIT = 2400;

const countryCode = z
  .string()
  .regex(/^[A-Z]{2}$/)
  .describe("ISO 3166-1 alpha-2 country code, uppercase.");

const countryCodes = z
  .array(countryCode)
  .min(1)
  .max(4)
  .describe("One to four countries, as ISO codes.");

const travellerContext = z.object({ userId: z.string(), journeyId: z.string() });
export type TravellerContext = z.infer<typeof travellerContext>;

const tripContext = z.object({ destinations: z.array(z.string()), residence: z.string().optional() });

function missionNote(hasMissionPages: boolean, residence: string | undefined): string {
  if (hasMissionPages) {
    return ` Pages marked fromTheirMission are from the embassy or consulate that takes applications from people living in ${countryName(residence!)}: where they differ from the country's general pages, they are what applies to this person. They may be in another language: read them with readVisaSource when keywords find nothing in them.`;
  }
  return residence
    ? ` Huss has no pages from the embassy or consulate that serves people living in ${countryName(residence)}. For someone who has to apply for a visa, what is stored is the country's general rule: that mission may ask for its own form, papers or booking system, so say that this is the general rule and that the mission's own page has the last word.`
    : " Huss does not know where this person lives, so nothing from any one embassy or consulate is included. For someone who has to apply for a visa, what is stored is the country's general rule.";
}

export const tools = {
  lookupVisaRules: tool({
    description:
      "Look up, in Huss's checked dataset, what one destination asks of this traveller for a short visit: whether a visa is needed, which kind, the fee, the wait, how long they may stay, the documents, where to apply and the official sources. Use it for every destination and every stopover before you say what is required. Everything in their saved profile (passports, where they live, the visas and permits they hold) is counted by itself. Pass only what they have told you in this conversation that is not in the profile yet, and save that with saveTravellerFacts as well. If the result says covered is false, the dataset has nothing for that country.",
    inputSchema: z.object({
      nationality: countryCode,
      destination: countryCode,
      otherPassports: z
        .array(countryCode)
        .max(4)
        .optional()
        .describe("Other nationalities they hold a passport of. The best result across all counts."),
      residence: countryCode.optional().describe("The country they live in, once they have told you."),
      heldDocuments: z
        .array(heldDocumentSchema)
        .max(8)
        .optional()
        .describe(
          "Valid visas and residence permits they have told you they hold, with only the details they stated. Never fill in a detail they did not give (multiple-entry, already used, expiry date): the lookup then tells you what to ask. Pass an empty list when they have told you they hold none. Leave it out when you have not asked.",
        ),
      arrivingBy: z.enum(["air", "land", "sea"]).optional(),
    }),
    outputSchema: visaLookupSchema,
    contextSchema: travellerContext,
    execute: async ({ nationality, destination, otherPassports, residence, heldDocuments, arrivingBy }, { context }) => {
      const [{ lookupForTraveller }, { getSavedTraveller }, { withFacts }, { describeDocument }] = await Promise.all([
        import("@/lib/visa/queries"),
        import("@/lib/journeys"),
        import("@/lib/visa/profile"),
        import("@/lib/visa/profile-words"),
      ]);
      const saved = await getSavedTraveller(context.userId);
      const said = {
        passports: [...new Set([nationality, ...(otherPassports ?? [])])].map((code) => ({ nationality: code })),
        residence,
        documents: heldDocuments,
        holdsNone: heldDocuments?.length === 0,
      };
      const profile = { ...withFacts(saved ?? { passports: [nationality] }, said), entryBy: arrivingBy };
      const found = await lookupForTraveller(profile, destination);
      if (!found) {
        return {
          covered: false as const,
          destination,
          note: "Not in the dataset. Anything you say about this country is general knowledge and unverified.",
        };
      }
      const { best, possible, eachPassport, alreadyHeld, policy, whereToApply, sources } = found;
      const shortcut = possible.find((route) => !route.limitedTo);
      return {
        covered: true as const,
        destination,
        nationality,
        requirement: best.requirement,
        requirementInWords: requirementLabel[best.requirement],
        routeName: best.label,
        maxStayDays: best.maxStayDays,
        stayRule: best.stayRule,
        feeUsd: best.feeUsd,
        processingDays: best.processingDays,
        applyUrl: best.applyUrl,
        conditions: best.conditions,
        shortcut: shortcut ? `${shortcut.label}. ${shortcut.conditions}`.trim() : "",
        viaPassport: best.viaPassport,
        ...(eachPassport.length > 1
          ? {
              eachPassport: eachPassport.map((entry) => ({
                passport: entry.passport,
                requirementInWords: requirementLabel[entry.requirement],
                maxStayDays: entry.maxStayDays,
                ...(entry.onlyWith ? { onlyBecauseOf: entry.onlyWith } : {}),
              })),
            }
          : {}),
        alreadyHolds: alreadyHeld
          ? `Their profile has a ${describeDocument(alreadyHeld, new Date().toISOString().slice(0, 10))}. It already lets them in: they need no new visa for this trip, provided it is still valid on their travel dates${alreadyHeld.kind === "visa" ? " and has an entry left" : ""}. Tell them that first. If its expiry date or entries are not given, ask once and save the answer.`
          : "",
        appliesBecause: best.conditional ? best.conditions : "",
        otherRoutes: possible.map((route) => ({
          requirementInWords: requirementLabel[route.requirement],
          routeName: route.label,
          viaPassport: route.viaPassport,
          conditions: route.conditions,
          stillToKnow: route.stillToKnow,
          ...(route.limitedTo ? { onlyFor: LIMIT_WORDS[route.limitedTo] } : {}),
        })),
        whereToApply,
        documents: best.requirement === "visa_required" ? policy.documents : [],
        passportValidity: policy.passportValidity,
        ...(best.requirement === "visa_required" ? { applyAt: policy.applyAt, processingNote: policy.processingNote } : {}),
        fromItsOwnPages: policy.ownPages,
        caveats: policy.caveats,
        checkedAt: policy.checkedAt,
        confidence: policy.confidence,
        sources,
      };
    },
  }),

  saveTravellerFacts: tool({
    description:
      "Save lasting facts about the person to their profile, the moment they give them: when a passport expires, another passport they hold, a visa or residence permit from any country and its details, the country they live in. Saved facts are kept for every trip, shown to you in <person> next time, and counted by lookupVisaRules, so they are never asked again. Save only what they stated. Not for facts about one trip (dates, purpose, companions).",
    inputSchema: travellerFactsSchema,
    outputSchema: savedProfileSchema,
    contextSchema: travellerContext,
    execute: async (facts, { context }) => {
      const [{ getSavedTraveller, saveTraveller, rememberTraveller }, { withFacts, travellerProfileSchema }, { describeTraveller }] = await Promise.all([
        import("@/lib/journeys"),
        import("@/lib/visa/profile"),
        import("@/lib/visa/profile-words"),
      ]);
      const before = await getSavedTraveller(context.userId);
      if (!before) {
        return { saved: false, note: "This account has no profile yet, so nothing was saved.", profile: "" };
      }
      const today = new Date().toISOString().slice(0, 10);
      const next = travellerProfileSchema.safeParse(withFacts(before, facts));
      if (!next.success) {
        return {
          saved: false,
          note: "Not saved: something in it is not a real country, passport or date. Check the codes and dates and try again.",
          profile: describeTraveller(before, today),
        };
      }
      await saveTraveller(context.userId, next.data);
      if (context.journeyId) await rememberTraveller(context.userId, context.journeyId, next.data);
      return {
        saved: true,
        note: "Saved to their profile. It now reads as below: use it from here on, and do not ask for any of it again.",
        profile: describeTraveller(next.data, today),
      };
    },
  }),

  listVisaSources: tool({
    description:
      "See what Huss has stored about one or more countries: whether the rules dataset covers each, which official pages are stored, when each was read, and which topics they do and do not touch. Use it when someone asks what you know about a country, before comparing countries, and whenever a search comes back empty, so you can say exactly what Huss has and has not got.",
    inputSchema: z.object({ destinations: countryCodes }),
    outputSchema: knowledgeListSchema,
    contextSchema: travellerContext,
    execute: async ({ destinations }, { context }) => {
      const [{ describeKnowledge }, { prisma }, { getCoveredDestinations }, { getSavedTraveller }] = await Promise.all([
        import("@/lib/knowledge/library"),
        import("@/lib/prisma"),
        import("@/lib/visa/queries"),
        import("@/lib/journeys"),
      ]);
      const covered = new Set(await getCoveredDestinations());
      const residence = (await getSavedTraveller(context.userId))?.residence;
      const overviews = await Promise.all(
        [...new Set(destinations)].map((destination) => describeKnowledge(prisma, destination, residence)),
      );
      return {
        countries: overviews.map((overview) => {
          const rulesStored = covered.has(overview.destination);
          const pagesStored = overview.pages.length > 0;
          return {
            destination: overview.destination,
            rulesStored,
            pagesStored,
            note: !rulesStored && !pagesStored
              ? "Huss has nothing on this country: no rules and no official pages. Say so plainly."
              : !pagesStored
                ? "Huss has the visa rules for this country but no official pages. Details beyond the rules lookup are not stored."
                : `Huss has ${overview.pages.length} official pages on this country. A topic listed under nothingOn has no stored text at all.${missionNote(overview.pages.some((page) => page.servesResidents?.length), residence)}`,
            pages: overview.pages.map((page) => ({
              sourceId: page.source.id,
              title: page.source.title,
              publisher: page.source.publisher ?? "",
              checkedAt: page.source.checkedAt ?? "",
              passages: page.passages,
              archivedCopy: page.archived,
              ...(page.servesResidents?.length ? { fromTheirMission: true } : {}),
            })),
            topics: overview.topics,
            nothingOn: overview.nothingOn,
          };
        }),
        sources: overviews.flatMap((overview) => overview.pages.map((page) => page.source)),
      };
    },
  }),

  searchVisaKnowledge: tool({
    description:
      "Search the official pages Huss has stored for one or more countries: document lists, photo rules, fees, forms, where and how to apply, processing times, transit, extensions, travelling with children or pets, health and customs rules. Use it for any detail the rules lookup does not give, before answering from memory. Ask in a few plain keywords ('tourist visa photo size'), and try other words once if nothing comes back. Give several countries to compare them. A country whose result has found false has nothing stored on the question: say that, do not fill it in.",
    inputSchema: z.object({
      destinations: countryCodes,
      query: z.string().min(2).max(200).describe("A few keywords, in English."),
      topic: z.enum(TOPICS).optional().describe("What the question is about, when it is clearly one of these."),
    }),
    outputSchema: knowledgeSearchSchema,
    contextSchema: travellerContext,
    execute: async ({ destinations, query, topic }, { context }) => {
      const [{ searchKnowledge }, { prisma }, { getSavedTraveller }] = await Promise.all([
        import("@/lib/knowledge/search"),
        import("@/lib/prisma"),
        import("@/lib/journeys"),
      ]);
      const unique = [...new Set(destinations)];
      const residence = (await getSavedTraveller(context.userId))?.residence;
      const limit = unique.length > 2 ? 2 : unique.length === 2 ? 3 : 4;
      const searches = await Promise.all(
        unique.map(async (destination) => ({
          destination,
          ...(await searchKnowledge(prisma, { destination, query, topic, limit, residence })),
        })),
      );
      const sources = new Map<string, Source>();
      const results = searches.map(({ destination, passages, searched, missionPages }) => {
        for (const passage of passages) sources.set(passage.source.id, passage.source);
        for (const page of missionPages) sources.set(page.source.id, page.source);
        return {
          destination,
          found: passages.length > 0,
          note:
            (searched.passages === 0
              ? "Huss has no official pages stored for this country. Say that Huss does not have this information."
              : passages.length === 0
                ? `Nothing on this in the ${searched.pages} official pages Huss has for this country. Try other keywords once. If it is still empty, say plainly that Huss does not have this information.`
                : `From ${searched.pages} stored official pages. Each passage is a quote: do not add to it.`) +
            (searched.passages === 0 ? "" : missionNote(missionPages.length > 0, residence)),
          passages: passages.map((passage) => ({
            heading: passage.heading,
            text: passage.text.length > PASSAGE_LIMIT ? `${passage.text.slice(0, PASSAGE_LIMIT)}… (cut: readVisaSource has the rest)` : passage.text,
            sourceId: passage.source.id,
            ...(passage.servesResidents ? { fromTheirMission: true } : {}),
          })),
          ...(missionPages.length
            ? { theirMissionPages: missionPages.map((page) => ({ sourceId: page.source.id, title: page.source.title, publisher: page.source.publisher ?? "" })) }
            : {}),
        };
      });
      const found = results.some((result) => result.found);
      return {
        found,
        note: found
          ? "Answer only from the passages. For a country with found false, say Huss does not have that information."
          : "Huss has nothing stored on this. Say so plainly and point them to the official page. Do not answer from memory as if it were checked.",
        results,
        sources: [...sources.values()],
      };
    },
  }),

  readVisaSource: tool({
    description:
      "Read one stored official page in order, by the sourceId a search or listVisaSources gave you. Use it when a search result is cut short or is one piece of a longer list or table, or when you need a whole section. Give `heading` to read only the sections whose heading contains those words, and `from` to continue where the last call stopped.",
    inputSchema: z.object({
      sourceId: z.string().regex(/^page:\d+$/).describe("A sourceId such as page:12."),
      heading: z.string().max(80).optional(),
      from: z.number().int().min(0).optional(),
    }),
    outputSchema: knowledgePageSchema,
    execute: async ({ sourceId, heading, from }) => {
      const [{ readKnowledge }, { prisma }] = await Promise.all([
        import("@/lib/knowledge/library"),
        import("@/lib/prisma"),
      ]);
      const reading = await readKnowledge(prisma, { sourceId, heading, from });
      if (!reading) {
        return { found: false, note: "No stored page has that sourceId.", passages: [], nextFrom: null, sources: [] };
      }
      return {
        found: reading.passages.length > 0,
        note:
          reading.passages.length === 0
            ? "The page has no section with that heading."
            : reading.nextFrom === null
              ? `The end of the page as stored on ${reading.source.checkedAt}.`
              : `${reading.total - reading.nextFrom} more passages follow: call again with from ${reading.nextFrom}.`,
        passages: reading.passages,
        nextFrom: reading.nextFrom,
        sources: [reading.source],
      };
    },
  }),

  openSourceLink: tool({
    description:
      "Open a link that appears in a stored official page (in a passage, a lookup result or a source), and read what is there now: the page the consulate links to, a PDF form, a regulation. Only addresses that Huss's stored pages contain can be opened; any other is refused. What comes back was read just now and has not been checked by Huss: say so when you rely on it, and cite it. Give `from` to read on in a long document.",
    inputSchema: z.object({
      url: z.string().min(8).max(600).describe("The address, copied exactly from a stored page or tool result."),
      from: z.number().int().min(0).optional(),
    }),
    outputSchema: linkedPageSchema,
    execute: async ({ url, from = 0 }) => {
      const [links, { prisma }] = await Promise.all([import("@/lib/knowledge/links"), import("@/lib/prisma")]);
      const nothing = { url, title: "", kind: "", text: "", nextFrom: null, sources: [] };
      const link = await links.findKnownLink(prisma, url);
      if (!link) {
        return {
          ...nothing,
          opened: false,
          note: "That address is not in any page Huss has stored, so it cannot be opened. Only links that appear in stored official pages can. Do not describe what it might contain.",
        };
      }
      const today = new Date().toISOString().slice(0, 10);
      const page = link.stored
        ? { title: link.page.title, text: link.page.text, kind: "html", at: 0 }
        : await links.openLink(link.url);
      if ("failed" in page) {
        return {
          ...nothing,
          url: link.url,
          opened: false,
          note: `The site did not give the page (${page.failed}). Tell the person to open it themselves; do not guess what it says.`,
        };
      }
      const text = page.text.slice(from, from + links.LINK_TEXT_LIMIT);
      const nextFrom = from + links.LINK_TEXT_LIMIT < page.text.length ? from + links.LINK_TEXT_LIMIT : null;
      const source = link.stored
        ? { id: `page:${link.page.id}`, title: link.page.title || links.hostOf(link.url), publisher: link.page.publisher || undefined, url: link.url, checkedAt: link.page.fetchedAt.toISOString().slice(0, 10) }
        : links.linkSource(link, page.title, today);
      return {
        opened: true,
        note: link.stored
          ? `This is a page Huss has stored, as read on ${source.checkedAt}.`
          : `Read from the site just now, through a link on "${link.page.title || links.hostOf(link.page.url)}". Huss has not checked this page: say that it is what the page says today.${nextFrom === null ? "" : ` More follows: call again with from ${nextFrom}.`}`,
        url: link.url,
        title: page.title || link.label,
        kind: page.kind,
        text,
        nextFrom,
        sources: [source],
      };
    },
  }),

  offerDownloads: tool({
    description:
      "Give the person files to download, shown as buttons: an application form, a checklist, an invitation template, the text of a law. Use it when a stored page links to a file they need for the step they are on, instead of pasting the address. Only addresses that appear in Huss's stored pages are accepted; others are left out and reported back. Do not repeat the addresses in your message.",
    inputSchema: downloadsInputSchema,
    outputSchema: downloadsSchema,
    contextSchema: tripContext,
    execute: async ({ files }, { context }) => {
      const [links, { prisma }] = await Promise.all([import("@/lib/knowledge/links"), import("@/lib/prisma")]);
      const offered: z.infer<typeof downloadsSchema>["files"] = [];
      const refused: string[] = [];
      const sources = new Map<string, Source>();
      for (const file of files) {
        if (file.formId) {
          const { getFormGuide, listFormsFor } = await import("@/lib/forms/registry");
          const allowed = (await listFormsFor(context.destinations, context.residence)).some((form) => form.id === file.formId);
          const guide = allowed ? await getFormGuide(file.formId) : null;
          if (!guide) {
            refused.push(`form ${file.formId}`);
            continue;
          }
          if (offered.some((other) => other.href === `${guide.documentUrl}?download=1`)) continue;
          const official = guide.sources.find((source) => source.url)?.url ?? "";
          offered.push({
            url: official,
            href: `${guide.documentUrl}?download=1`,
            title: file.title,
            note: file.note ?? "",
            kind: "PDF",
            host: official ? links.hostOf(official) : guide.issuer,
            foundOn: guide.title,
          });
          for (const source of guide.sources) sources.set(source.id, source);
          continue;
        }
        const link = file.url ? await links.findKnownLink(prisma, file.url) : null;
        if (!link) {
          refused.push(file.url ?? "(no address)");
          continue;
        }
        if (offered.some((other) => other.url === link.url)) continue;
        const foundOn = link.page.title || links.hostOf(link.page.url);
        offered.push({ url: link.url, title: file.title, note: file.note ?? "", kind: links.fileKindOf(link.url), host: links.hostOf(link.url), foundOn });
        sources.set(`page:${link.page.id}`, {
          id: `page:${link.page.id}`,
          title: foundOn,
          publisher: link.page.publisher || undefined,
          url: link.page.url,
          checkedAt: link.page.fetchedAt.toISOString().slice(0, 10),
        });
      }
      return {
        note: !offered.length
          ? "None of these addresses is in Huss's stored pages, so nothing was shown. Do not offer them as downloads."
          : refused.length
            ? `${offered.length} shown. ${refused.length} left out: not in Huss's stored pages.`
            : "Shown to the person as download buttons.",
        files: offered,
        refused,
        sources: [...sources.values()],
      };
    },
  }),

  presentPlan: tool({
    description:
      "Show the user their step-by-step plan, or an updated version of it. Call it again with the full plan whenever a step or a task changes status, or the steps change. The plan stays pinned next to the conversation, and its next open task is shown above the message box with its button, so do not repeat steps or tasks in your message. A button that cannot work (a form that is not available, a file not in the stored pages) is taken off and reported back to you.",
    inputSchema: planSchema,
    outputSchema: planShownSchema,
    contextSchema: tripContext,
    execute: async (plan, { context }) => {
      const { checkPlanActions, planGaps } = await import("./plan");
      const checked = await checkPlanActions(plan, {
        openForm: async (formId) => {
          const { listFormsFor } = await import("@/lib/forms/registry");
          return (await listFormsFor(context.destinations, context.residence)).some((form) => form.id === formId);
        },
        download: async (url) => {
          const [links, { prisma }] = await Promise.all([import("@/lib/knowledge/links"), import("@/lib/prisma")]);
          return (await links.findKnownLink(prisma, url))?.url ?? null;
        },
      });
      return {
        shown: true as const,
        plan: checked.plan,
        ...(() => {
          const notes = [
            checked.dropped.length ? `Shown, without these buttons: ${checked.dropped.join("; ")}. Offer those another way if they matter.` : "",
            planGaps(checked.plan),
          ].filter(Boolean);
          return notes.length ? { note: notes.join(" ") } : {};
        })(),
      };
    },
  }),

  askQuestions: tool({
    description:
      "Ask the user up to five questions, shown one at a time as a short friendly quiz: options to pick, a date, a number, countries, or a free answer. Use it whenever you need facts from them, instead of asking in your message. Ask only what changes what they must do.",
    inputSchema: questionsSchema,
    outputSchema: answersSchema,
  }),

  draftEmail: tool({
    description:
      "Write an email for the user to send themselves, for example to ask a consulate about an appointment or a missing document. It is shown as a draft they can open in their own mail app, edit and send. Huss cannot send email and you will not be told whether it went out, unless they say so.",
    inputSchema: emailDraftSchema,
    outputSchema: z.object({ shown: z.literal(true) }),
    execute: async () => ({ shown: true as const }),
  }),

  openFormGuide: tool({
    description:
      "Open a form next to the conversation and walk the user through it field by field, with the place to write highlighted on the document. Only forms from the list in your instructions can be opened.",
    inputSchema: z.object({
      formId: z.string().describe("ID of a form from the list of available forms."),
    }),
    outputSchema: formGuideSchema,
    contextSchema: tripContext,
    execute: async ({ formId }, { context }) => {
      const { getFormGuide, listFormsFor } = await import("@/lib/forms/registry");
      const allowed = await listFormsFor(context.destinations, context.residence);
      const guide = allowed.some((form) => form.id === formId) ? await getFormGuide(formId) : null;
      if (!guide) {
        const available = allowed.map((form) => form.id).join(", ");
        throw new Error(
          `No form with ID "${formId}" for this trip. Forms that can be opened: ${available || "none"}. Do not open a different country's form in its place.`,
        );
      }
      return guide;
    },
  }),
};

export type HusTools = InferUITools<typeof tools>;
export type HusUIMessage = UIMessage<MessageMetadata, UIDataTypes, HusTools>;
