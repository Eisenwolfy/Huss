import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const SOURCES_DIR = join(import.meta.dirname, "../../data/visa/sources");
export const POLICIES_DIR = join(import.meta.dirname, "../../data/visa/policies");
export const CANDIDATES_DIR = join(import.meta.dirname, "../../data/visa/candidates");
export const DECLINED_DOCUMENTS = join(import.meta.dirname, "../../data/visa/declined-documents.json");

export const TEMPLATE_PLACE = /\{(?:iso2|ISO2|iso3|ISO3|name|name_|Name)\}/g;
export const missionDirectorySchema = z
  .object({
    destination: z.string().regex(/^[A-Z]{2}$/),
    url: z.string().min(8),
    publisher: z.string(),
    search: z.object({ field: z.string().min(1), with: z.record(z.string(), z.string()).default({}) }).optional(),
    template: z
      .object({
        names: z.record(z.string().regex(/^[A-Z]{2}$/), z.string().min(1)).default({}),
        gives: z.enum(["site", "list"]).default("site"),
      })
      .optional(),
    note: z.string().optional(),
  })
  .superRefine((directory, context) => {
    const places = directory.url.match(TEMPLATE_PLACE) ?? [];
    if (!URL.canParse(directory.url.replace(TEMPLATE_PLACE, "xx"))) context.addIssue({ code: "custom", path: ["url"], message: "not an address" });
    if (directory.search && directory.template) context.addIssue({ code: "custom", path: ["template"], message: "a directory is a search form or an address per country, not both" });
    if (directory.template && !places.length) context.addIssue({ code: "custom", path: ["url"], message: "an address per country needs a place for the country, such as {iso2} or {name}" });
    if (!directory.template && /[{}]/.test(directory.url)) context.addIssue({ code: "custom", path: ["url"], message: "has a placeholder, and the directory has no `template`" });
  });
export type MissionDirectory = z.infer<typeof missionDirectorySchema>;

export const sourceListSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9-]+$/),
    name: z.string(),
    destinations: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
    pages: z
      .array(
        z.object({
          id: z.string().min(1),
          url: z.url(),
          title: z.string(),
          publisher: z.string(),
          official: z.boolean(),
          follow: z.number().int().min(0).max(20).default(0),
          destinations: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).optional(),
          form: z.boolean().optional(),
          servesResidents: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).optional(),
        }),
      )
      .min(1),
    missionDirectories: z.array(missionDirectorySchema).optional(),
    applying: z
      .array(
        z.object({
          destination: z.string().regex(/^[A-Z]{2}$/),
          onlineOnly: z.boolean(),
          howToApply: z.string(),
          caveats: z.array(z.string()).default([]),
          checkedAt: z.iso.date(),
        }),
      )
      .optional(),
  })
  .superRefine((list, context) => {
    list.pages.forEach((page, index) => {
      for (const code of page.destinations ?? []) {
        if (!list.destinations.includes(code)) {
          context.addIssue({
            code: "custom",
            path: ["pages", index, "destinations"],
            message: `${code} is not one of the destinations of ${list.id}`,
          });
        }
      }
      if (page.servesResidents && list.destinations.length > 1 && page.destinations?.length !== 1) {
        context.addIssue({
          code: "custom",
          path: ["pages", index, "servesResidents"],
          message: "a page of one mission names the one country it belongs to in `destinations`",
        });
      }
    });
    (list.missionDirectories ?? []).forEach((directory, index) => {
      if (!list.destinations.includes(directory.destination)) {
        context.addIssue({
          code: "custom",
          path: ["missionDirectories", index, "destination"],
          message: `${directory.destination} is not one of the destinations of ${list.id}`,
        });
      }
    });
  });
export type SourceList = z.infer<typeof sourceListSchema>;
export type SourceListPage = SourceList["pages"][number];

export function loadSourceLists(only?: readonly string[]): SourceList[] {
  return readdirSync(SOURCES_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => sourceListSchema.parse(JSON.parse(readFileSync(join(SOURCES_DIR, name), "utf8"))))
    .filter((list) => !only?.length || only.includes(list.id));
}

const comparable = (url: string) => url.replace(/#.*$/, "").replace(/\/$/, "");

export function pageScope(
  list: { pages: readonly { url: string; destinations?: string[] }[] } | undefined,
  url: string,
  stored: readonly string[] = [],
): string[] {
  const listed = list?.pages.find((page) => comparable(page.url) === comparable(url));
  return [...(listed ? (listed.destinations ?? []) : stored)].sort();
}

export function pageResidents(
  list: { pages: readonly { url: string; servesResidents?: string[] }[] } | undefined,
  url: string,
  stored: readonly string[] = [],
): string[] {
  const listed = list?.pages.find((page) => comparable(page.url) === comparable(url));
  return [...(listed ? (listed.servesResidents ?? []) : stored)].sort();
}

export const readablePages = (list: SourceList) => list.pages.filter((page) => !page.form);
export const listedForms = (list: SourceList) => list.pages.filter((page) => page.form);
