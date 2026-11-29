import type { Source } from "@/lib/ai/schemas";
import type { ConditionalRoute } from "./expand";
import type { ApplyFrom, VisaRequirement } from "./schema";

export type TravelRule = {
  destination: string;
  requirement: VisaRequirement;
  label: string;
  maxStayDays: number;
  stayRule: string;
  feeUsd: number | null;
  processingDays: number;
  applyUrl: string;
  conditions: string;
  shortcut: string;
  alternatives: ConditionalRoute[];
  easeScore: number;
  easeReasons: string[];
  documents: number;
  sourceIds: string[];
  policyId: string;
};

export type PolicyInfo = {
  id: string;
  name: string;
  summary: string;
  checkedAt: string;
  confidence: "high" | "medium" | "low";
  caveats: string[];
  documents: string[];
  passportValidity: string;
  applyFrom: ApplyFrom | null;
  processingNote: string;
  applyAt: string;
  ownPages: boolean;
};

export type PassportTravelRule = TravelRule & { nationality: string };

export type ResolvedRule = TravelRule & {
  viaPassport: string;
  viaAny?: boolean;
  conditional: boolean;
  possible: { requirement: VisaRequirement; label: string; conditions: string; stillToKnow: string[] }[];
};

export type TravelData = {
  passports: string[];
  covered: string[];
  routes: Record<string, PassportTravelRule[]>;
  policies: Record<string, PolicyInfo>;
  sources: Source[];
};
