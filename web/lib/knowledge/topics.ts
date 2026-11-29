export const TOPICS = [
  "entry_rules",
  "documents",
  "fees",
  "processing_time",
  "where_to_apply",
  "forms",
  "photo",
  "transit",
  "stay_and_extension",
  "health_and_insurance",
  "money_and_customs",
  "other",
] as const;
export type Topic = (typeof TOPICS)[number];
