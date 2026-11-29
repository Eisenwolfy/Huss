import type { VisaRequirement } from "./schema";

const BAND: Record<VisaRequirement, readonly [low: number, high: number]> = {
  visa_free: [90, 100],
  eta: [78, 89],
  visa_on_arrival: [66, 77],
  e_visa: [45, 65],
  visa_required: [5, 44],
};

const WEIGHT: Record<VisaRequirement, readonly [fee: number, wait: number, papers: number, stay: number]> = {
  visa_free: [0, 0, 0, 1],
  eta: [0.5, 0.3, 0, 0.2],
  visa_on_arrival: [0.7, 0, 0, 0.3],
  e_visa: [0.4, 0.4, 0, 0.2],
  visa_required: [0.3, 0.4, 0.2, 0.1],
};

const USUAL_FEE: Record<VisaRequirement, number> = {
  visa_free: 0,
  eta: 10,
  visa_on_arrival: 35,
  e_visa: 40,
  visa_required: 80,
};

const KIND: Record<VisaRequirement, string> = {
  visa_free: "No visa to arrange",
  eta: "An online permit before you travel",
  visa_on_arrival: "A visa at the border",
  e_visa: "A visa applied for online",
  visa_required: "A visa from a consulate or visa centre",
};

export type EaseInput = {
  requirement: VisaRequirement;
  feeUsd: number | null;
  processingDays: number;
  maxStayDays: number;
  documents?: number;
};

export type Ease = {
  score: number;
  reasons: string[];
};

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export function ease({ requirement, feeUsd, processingDays, maxStayDays, documents = 0 }: EaseInput): Ease {
  const [low, high] = BAND[requirement];
  const [feeWeight, waitWeight, papersWeight, stayWeight] = WEIGHT[requirement];
  const fee = feeUsd ?? USUAL_FEE[requirement];
  const waits = requirement !== "visa_free" && requirement !== "visa_on_arrival";

  const feePart = Math.min(1, Math.log2(1 + fee / 20) / 3);
  const waitPart = waits ? Math.min(1, Math.log2(1 + processingDays) / 5) : 0;
  const papersPart = requirement === "visa_required" ? Math.min(1, documents / 10) : 0;
  const stayPart = maxStayDays === 0 || maxStayDays >= 30 ? 0 : maxStayDays >= 14 ? 0.5 : 1;

  const penalty = feeWeight * feePart + waitWeight * waitPart + papersWeight * papersPart + stayWeight * stayPart;

  const reasons = [KIND[requirement]];
  if (feeWeight && feeUsd === null) reasons.push("fee not published");
  else if (feeWeight && fee > 0) reasons.push("$" + Math.round(fee) + " fee");
  if (waitWeight && waits && processingDays > 0) {
    reasons.push("about " + processingDays + " " + plural(processingDays, "day", "days") + " to wait");
  }
  if (papersWeight && papersPart > 0) {
    reasons.push(documents + " " + plural(documents, "document", "documents") + " to prepare");
  }
  if (stayPart > 0) reasons.push("stay limited to " + maxStayDays + " days");

  return { score: Math.round(high - (high - low) * penalty), reasons };
}

export const NOTHING_TO_ARRANGE: Ease = { score: 100, reasons: ["You already hold what this country asks for"] };
