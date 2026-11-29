import type { EmailDraft, FormGuide, Plan, Question, Source } from "@/lib/ai/schemas";
import type { ConditionalRoute } from "@/lib/visa/expand";
import type { TravellerProfile } from "@/lib/visa/profile";
import { ease } from "@/lib/visa/scores";
import { resolveTravel } from "@/lib/visa/traveller";
import type { VisaRequirement } from "@/lib/visa/schema";
import type { TravelData, TravelRule } from "@/lib/visa/types";
import type { HusUIMessage } from "@/lib/ai/tools";

export const mockUser = { name: "Olena Ivanova", email: "olena.ivanova@example.com" };

export const mockFormGuide: FormGuide = {
  id: "mock-visa-form",
  title: "Visitor Visa Application",
  issuer: "Sample Consulate",
  documentUrl: "/mock/visa-form.pdf",
  sources: [
    {
      id: "sample-form-notes",
      title: "Guidance notes for form HUS-DEMO-1",
      publisher: "Sample Consulate",
      excerpt:
        "Names must be written exactly as they appear in the machine-readable zone of the passport. Dates use the format DD.MM.YYYY.",
      checkedAt: "2026-11-01",
    },
  ],
  fields: [
    {
      id: "family-name",
      label: "Family name",
      page: 1,
      box: { x: 0.0952, y: 0.2357, width: 0.381, height: 0.0337 },
      instruction:
        "Write your family name exactly as it is printed in your passport, in block capitals.",
      example: "IVANOVA",
      tips: [
        "If your passport shows two family names, write both in the same order.",
        "Do not add titles such as Dr. or Mr.",
      ],
      sourceIds: ["sample-form-notes"],
    },
    {
      id: "given-names",
      label: "Given names",
      page: 1,
      box: { x: 0.5238, y: 0.2357, width: 0.381, height: 0.0337 },
      instruction:
        "Write all given names from your passport, in the same order, in block capitals.",
      example: "OLENA MARIA",
      sourceIds: ["sample-form-notes"],
    },
    {
      id: "date-of-birth",
      label: "Date of birth",
      page: 1,
      box: { x: 0.0952, y: 0.3199, width: 0.2381, height: 0.0337 },
      instruction: "Write your date of birth as day, month, year, separated by dots.",
      example: "04.09.1994",
      tips: ["Use two digits for the day and month, and four for the year."],
      sourceIds: ["sample-form-notes"],
    },
    {
      id: "nationality",
      label: "Nationality",
      page: 1,
      box: { x: 0.381, y: 0.3199, width: 0.5238, height: 0.0337 },
      instruction:
        "Write the nationality shown in the passport you are travelling on. If you hold more than one, list the one you are using for this application first.",
      example: "Ukrainian",
      sourceIds: [],
    },
    {
      id: "passport-number",
      label: "Passport number",
      page: 1,
      box: { x: 0.0952, y: 0.404, width: 0.381, height: 0.0337 },
      instruction:
        "Copy the passport number from the top right of the photo page, without spaces.",
      example: "FE123456",
      tips: ["The letter O and the digit 0 are easy to mix up. Check the photo page."],
      sourceIds: [],
    },
    {
      id: "passport-expiry",
      label: "Passport valid until",
      page: 1,
      box: { x: 0.5238, y: 0.404, width: 0.2381, height: 0.0337 },
      instruction: "Write the expiry date printed on the photo page of your passport.",
      example: "17.03.2031",
      sourceIds: ["sample-form-notes"],
    },
    {
      id: "address",
      label: "Address during your stay",
      page: 2,
      box: { x: 0.0952, y: 0.1515, width: 0.8095, height: 0.0673 },
      instruction:
        "Write the full address of where you will stay: the hotel or host's name, street and number, postcode and town.",
      example: "Hotel Sakura, 2-14-5 Asakusa, Taito-ku, Tokyo 111-0032",
      tips: ["Staying in several places? Give the first one."],
      sourceIds: [],
    },
    {
      id: "arrival-date",
      label: "Date of arrival",
      page: 2,
      box: { x: 0.0952, y: 0.2694, width: 0.2381, height: 0.0337 },
      instruction: "Write the date you plan to enter the country.",
      example: "12.03.2027",
      sourceIds: ["sample-form-notes"],
    },
    {
      id: "purpose",
      label: "Purpose of visit",
      page: 2,
      box: { x: 0.0952, y: 0.3535, width: 0.8095, height: 0.0337 },
      instruction:
        "Tick exactly one box. Choose the main reason for your trip.",
      example: "Tourism",
      tips: ["If you tick Other, attach a short written explanation."],
      sourceIds: [],
    },
    {
      id: "signature",
      label: "Signature and date",
      page: 2,
      box: { x: 0.0952, y: 0.4545, width: 0.5238, height: 0.0673 },
      instruction:
        "Sign by hand inside the box, then write today's date next to your signature.",
      tips: ["Sign only after you have checked every other field."],
      sourceIds: [],
    },
  ],
};

export const mockSources: Source[] = [
  {
    id: "mock-visa-rule",
    title: "Short-stay visas for visitors",
    publisher: "Sample Consulate",
    url: "https://example.com/visitor-visa",
    excerpt:
      "Visitors apply at the consulate that serves their place of residence, no earlier than three months before the trip.",
    checkedAt: "2026-11-12",
  },
  {
    id: "mock-appointment-rule",
    title: "Booking an appointment by email",
    publisher: "Sample Consulate",
    url: "https://example.com/appointments",
    excerpt:
      "Appointments can be requested by email. State your full name, travel dates and the visa you are applying for.",
    checkedAt: "2026-11-12",
  },
  ...mockFormGuide.sources,
];

export const mockPlan: Plan = {
  title: "Tourist visa for Japan",
  summary: "Two weeks in March, travelling alone.",
  deadline: { date: "2027-03-03", reason: "You fly on 12 March and the consulate takes about five working days." },
  steps: [
    {
      id: "passport",
      title: "Check your passport",
      detail: "It must be valid for the whole trip and have two empty pages.",
      status: "done",
      sourceIds: [],
    },
    {
      id: "documents",
      title: "Gather your documents",
      detail: "Everything the consulate wants to see with your application.",
      status: "in_progress",
      tasks: [
        {
          id: "passport",
          title: "Passport valid until at least 12 June 2027, with two blank pages",
          doneWhen: "The expiry date printed on the photo page is 12 June 2027 or later, and two pages have no stamps.",
          why: "It must outlast your trip by three months.",
          effort: "2 minutes",
          dueBy: "2027-02-20",
          done: true,
          action: { kind: "date", label: "Check my passport", question: "When does your passport expire?", notBefore: "2027-06-12" },
          sourceIds: ["mock-visa-rule"],
        },
        {
          id: "photo",
          title: "One 35×45 mm colour photo taken after 12 September 2026",
          doneWhen: "You hold a printed photo of that size, on a white background, less than six months old.",
          effort: "15 minutes at a photo booth, about USD 8",
          dueBy: "2027-02-24",
          done: false,
          sourceIds: ["mock-visa-rule"],
        },
        {
          id: "invitation",
          title: "A booking confirmation from your hotel in Tokyo",
          doneWhen: "You have an email or PDF from the hotel showing your name and the nights of 12 to 26 March.",
          why: "It shows where you will stay.",
          effort: "One email, usually answered within a day",
          dueBy: "2027-02-26",
          done: false,
          action: { kind: "ask", label: "Draft the email", message: "Please draft the email asking my hotel for a booking confirmation." },
          sourceIds: [],
        },
        {
          id: "form",
          title: "The visa application form, filled in and signed",
          doneWhen: "Every field is filled in, and you have signed and dated the last page by hand.",
          effort: "About 20 minutes",
          dueBy: "2027-03-01",
          done: false,
          action: { kind: "form", formId: "mock-visa-form" },
          sourceIds: [],
        },
      ],
      sourceIds: ["mock-visa-rule"],
    },
    {
      id: "form",
      title: "Fill in the application form",
      detail: "Huss opens the form and explains each field.",
      status: "todo",
      sourceIds: [],
    },
    {
      id: "itinerary",
      title: "Prepare your itinerary",
      detail: "Waiting for your flight booking, which fixes the dates.",
      status: "blocked",
      sourceIds: ["an-id-the-model-made-up"],
    },
  ],
};

export const mockEmail: EmailDraft = {
  to: "appointments@consulate.example",
  subject: "Appointment request: visitor visa",
  body: `Dear Sir or Madam,

I plan to visit Japan from 12 to 26 March 2027 and would like to apply for a visitor visa. My passport number is [passport number].

Could you offer me an appointment in the next two weeks? I am available on [days and times you are free].

Kind regards,
Olena Ivanova`,
  purpose:
    "The consulate gives appointments by email, and you need one before you can hand in your application.",
  sourceIds: ["mock-visa-rule", "mock-appointment-rule"],
};

export const mockConversation: HusUIMessage[] = [
  {
    id: "m1",
    role: "user",
    parts: [{ type: "text", text: "I want to see the cherry blossoms in Japan in March. Where do I start?" }],
  },
  {
    id: "m2",
    role: "assistant",
    parts: [
      {
        type: "text",
        text: "Hi Olena! Japan in cherry blossom season, lovely. A few quick questions so I get this right:",
      },
      {
        type: "tool-askQuestions",
        toolCallId: "call-questions",
        state: "output-available",
        input: {
          questions: [
            {
              id: "who",
              kind: "choice",
              question: "Who is travelling?",
              options: [
                { id: "alone", label: "Just me" },
                { id: "partner", label: "Me and my partner" },
                { id: "family", label: "Me and my children" },
              ],
            },
            { id: "days", kind: "number", question: "How long will you stay?", unit: "days" },
            { id: "stops", kind: "countries", question: "Any stopovers on the way?" },
          ],
        },
        output: {
          answers: [
            { id: "who", answer: "Just me" },
            { id: "days", answer: "14 days" },
            { id: "stops", answer: "", skipped: true },
          ],
        },
      },
    ],
  },
  {
    id: "m3",
    role: "assistant",
    parts: [
      {
        type: "text",
        text: "That keeps it simple. Here is your plan. The step to do **now** is booking the appointment, because the others wait on its date.\n\n> This is general guidance. Confirm the details with the consulate before you go.",
      },
      {
        type: "tool-presentPlan",
        toolCallId: "call-plan",
        state: "output-available",
        input: mockPlan,
        output: { shown: true },
      },
      {
        type: "text",
        text: "The consulate takes appointment requests by email. I've drafted one for you:",
      },
      {
        type: "tool-draftEmail",
        toolCallId: "call-email",
        state: "output-available",
        input: mockEmail,
        output: { shown: true },
      },
    ],
  },
];

export const mockQuestions: Question[] = [
  {
    id: "purpose",
    kind: "choice",
    question: "What is the trip for?",
    help: "It decides which kind of visa you need.",
    options: [
      { id: "tourism", label: "Tourism", description: "A holiday or sightseeing" },
      { id: "family", label: "Visiting family or friends" },
      { id: "business", label: "A short business trip", description: "Meetings or a conference" },
    ],
  },
  { id: "arrive", kind: "date", dateRange: "future", question: "When do you arrive?" },
  { id: "days", kind: "number", question: "How long will you stay?", unit: "days", min: 1, max: 365 },
  {
    id: "stops",
    kind: "countries",
    question: "Does your route pass through other countries?",
    help: "A stopover can need its own visa. Leave it empty for a direct trip.",
  },
  {
    id: "docs",
    kind: "choice",
    allowMultiple: true,
    question: "Which of these do you already have?",
    options: [
      { id: "passport", label: "Valid passport" },
      { id: "flights", label: "Flight booking" },
      { id: "stay", label: "Hotel booking" },
    ],
  },
];

export const mockTravelDatesQuestion: Question = {
  id: "trip",
  kind: "date_range",
  dateRange: "future",
  maxDays: 90,
  question: "When will you be in Japan?",
  help: "Your first and last day there. A visa-free stay is up to 90 days.",
};

export const mockEmailQuestion: Question = {
  id: "email",
  kind: "text",
  format: "email",
  question: "Which email address should the consulate write to?",
  help: "They send their decision there.",
};

const mockRequirements: Record<string, [VisaRequirement, number, number]> = {
  JP: ["visa_free", 0, 0], KR: ["eta", 8, 1], TH: ["visa_free", 0, 0], MY: ["visa_free", 0, 0],
  VN: ["e_visa", 25, 3], CN: ["visa_required", 140, 7], US: ["visa_required", 185, 30],
  CA: ["visa_required", 75, 21], MX: ["e_visa", 53, 5], AE: ["visa_on_arrival", 60, 0],
  SA: ["e_visa", 107, 2], TR: ["visa_free", 0, 0], GE: ["visa_free", 0, 0], GB: ["eta", 21, 3],
  IE: ["visa_required", 65, 15], FR: ["visa_free", 0, 0], DE: ["visa_free", 0, 0],
  ES: ["visa_free", 0, 0], IT: ["visa_free", 0, 0], PL: ["visa_free", 0, 0], SE: ["visa_free", 0, 0],
  NO: ["visa_free", 0, 0], GR: ["visa_free", 0, 0], PT: ["visa_free", 0, 0], MT: ["visa_free", 0, 0],
};

const mockRoute = (
  requirement: VisaRequirement,
  label: string,
  conditions: string,
  more: Partial<ConditionalRoute> = {},
): ConditionalRoute => ({
  requirement,
  label,
  maxStayDays: 90,
  stayRule: "",
  feeUsd: 0,
  feeKnown: true,
  processingDays: 0,
  applyUrl: "",
  conditions,
  sourceIds: ["mock-visa-rule"],
  ...more,
});

const mockAlternatives: Record<string, ConditionalRoute[]> = {
  MX: [
    mockRoute("visa_free", "Visa-free with a US visa", "With a valid visa from the United States.", {
      requires: [{ issuers: ["US"], kinds: ["visa"] }],
    }),
  ],
  SA: [
    mockRoute("visa_on_arrival", "Visa on arrival", "With a Schengen, UK or US visa that has been used at least once.", {
      requires: [{ issuers: ["schengen", "GB", "US"], kinds: ["visa"], usedBefore: true }],
    }),
  ],
  IE: [
    mockRoute("visa_free", "Short-stay visa waiver", "With a valid multiple-entry UK visa.", {
      requires: [{ issuers: ["GB"], kinds: ["visa"], multipleEntry: true }],
    }),
  ],
  CA: [mockRoute("eta", "eTA instead of a visa", "For some travellers who held a Canadian visa in the last ten years.")],
};

const mockRules: Record<string, TravelRule> = Object.fromEntries(
  Object.entries(mockRequirements).map(([destination, [requirement, feeUsd, processingDays]]) => [
    destination,
    {
      destination,
      requirement,
      label: "Mock rule",
      maxStayDays: requirement === "visa_required" ? 30 : 90,
      stayRule: "",
      feeUsd,
      processingDays,
      applyUrl: "",
      conditions: "",
      shortcut: "",
      alternatives: mockAlternatives[destination] ?? [],
      easeScore: ease({ requirement, feeUsd, processingDays, maxStayDays: requirement === "visa_required" ? 30 : 90, documents: 8 }).score,
      easeReasons: ease({ requirement, feeUsd, processingDays, maxStayDays: requirement === "visa_required" ? 30 : 90, documents: 8 }).reasons,
      documents: 8,
      sourceIds: ["mock-visa-rule"],
      policyId: "mock",
    },
  ]),
);

export const mockTravelDataFor = (passports: string[]): TravelData => ({
  passports,
  covered: Object.keys(mockRules),
  routes: Object.fromEntries(
    Object.entries(mockRules).map(([destination, rule]) => [
      destination,
      passports.filter((code) => code !== destination).map((nationality) => ({ ...rule, nationality })),
    ]),
  ),
  policies: {
    mock: {
      id: "mock",
      name: "Mock policy",
      summary: "",
      checkedAt: "2026-11-12",
      confidence: "high",
      caveats: [],
      documents: [],
      passportValidity: "",
      applyFrom: null,
      processingNote: "",
      applyAt: "",
      ownPages: false,
    },
  },
  sources: mockSources,
});

export const mockTraveller: TravellerProfile = { passports: ["UA"], held: [{ issuer: "US", kind: "visa" }] };
export const mockTravelData = mockTravelDataFor(mockTraveller.passports);
export const mockResolvedRules = resolveTravel(mockTravelData.routes, mockTraveller, "2026-11-28");
