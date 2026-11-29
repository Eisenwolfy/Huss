import { requirementLabel, type PolicyFile, type PolicyGroup } from "@/lib/visa/schema";
import { describeConditions, type ConditionsResult } from "./conditions";
import { listCodes, type Agreement, type PolicyDiff } from "./diff";
import type { MergeReview, PageInput } from "./merge";

export const stageMark = (stage: "enrich" | "extract") => `<!-- stage: ${stage} -->`;
export const stageOf = (review: string) => /^<!-- stage: (enrich|extract) -->/.exec(review)?.[1];

const quote = (text: string) =>
  text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

export type EnrichedGroup = {
  index: number;
  group: PolicyGroup;
  outcome: "structured" | "nothing" | "skipped" | "failed";
  result?: ConditionsResult;
  error?: string;
};

export function enrichReview(input: {
  policy: PolicyFile;
  model: string;
  today: string;
  groups: EnrichedGroup[];
  notSent: PolicyGroup[];
}): string {
  const lines = [
    stageMark("enrich"),
    `# ${input.policy.id}: structured conditions to check`,
    "",
    `Written ${input.today} by ${input.model}. Nationality lists, fees, stays and wording are unchanged from the current file;`,
    "only `requires`, `residentsOf` and `entryBy` were added. Read each rule below against its sentence:",
    "is every structured line really what the sentence says, and is anything the sentence says missing?",
    "",
    `${input.groups.filter((entry) => entry.outcome === "structured").length} of ${input.groups.length} groups sent to the model got structured conditions.`,
    "",
  ];
  for (const entry of input.groups) {
    const { group } = entry;
    lines.push(
      `## ${entry.index + 1}. ${group.label}`,
      "",
      `${requirementLabel[group.requirement]}, ${group.nationalities.length} nationalities${group.needsOtherVisa ? ", needs another country's visa or permit" : ""}.`,
      "",
      quote(group.conditions || "(no conditions text)"),
      "",
    );
    if (entry.outcome === "failed") {
      lines.push(`**Not structured:** the model's answer could not be used (${entry.error}).`, "");
      continue;
    }
    if (entry.outcome === "skipped") {
      lines.push("Already has structured conditions in the current file; not sent again.", "");
      continue;
    }
    const structured = describeConditions(entry.result?.structured ?? {});
    if (structured.length) {
      lines.push("Structured as:", "", ...structured.map((line) => `- ${line}`), "");
      if ((entry.result?.structured.requires?.length ?? 0) > 1) lines.push("Any one of the `requires` lines opens the route.", "");
    } else {
      lines.push("**Nothing structured.** The words stay as they are.", "");
    }
    if (entry.result?.notes.length) lines.push("To check:", "", ...entry.result.notes.map((note) => `- ${note}`), "");
    lines.push(`Model's answer: \`${JSON.stringify(entry.result?.answer)}\``, "");
  }
  if (input.notSent.length) {
    lines.push(
      "## Not sent to the model",
      "",
      "These groups do not depend on another visa and their text mentions no residence or way of arriving:",
      "",
      ...input.notSent.map((group) => `- ${group.label}`),
      "",
    );
  }
  return lines.join("\n");
}

const moveLine = (move: PolicyDiff["moves"][number]) =>
  `- **${requirementLabel[move.from]} → ${requirementLabel[move.to]}** (${move.nationalities.length}): ${listCodes(move.nationalities)}`;

export function agreementLines(result: Agreement): string[] {
  const lines = [
    "| Requirement | Match | Missing from candidate | Extra in candidate |",
    "| --- | --- | --- | --- |",
    ...result.rows.map(
      (row) => `| ${row.requirement} | ${row.match.length} | ${row.missing.length} | ${row.extra.length} |`,
    ),
    "",
    `Same requirement for ${result.same} of ${result.total} passports: ${result.percent}%.`,
    `Counting only passports with an easier route than the standard visa in either file: ${result.easierSame} of ${result.easierTotal}, ${result.easierPercent}%.`,
    `Routes that need another country's visa: ${result.shortcuts.match.length} match, ${result.shortcuts.missing.length} missing, ${result.shortcuts.extra.length} extra.`,
  ];
  return lines;
}

export function extractReview(input: {
  policy: PolicyFile | null;
  current?: PolicyFile;
  model: string;
  today: string;
  pages: PageInput[];
  review: MergeReview;
  diff?: PolicyDiff;
  agreement?: Agreement;
  problems: string[];
}): string {
  const { review, diff, policy } = input;
  const lines = [
    stageMark("extract"),
    `# ${policy?.id ?? input.current?.id ?? "?"}: candidate built from the fetched pages`,
    "",
    `Written ${input.today} by ${input.model} from ${input.pages.length} page(s). Everything below that says "left out" or "kept" is a decision for you.`,
    "",
  ];
  if (!policy) lines.push("**No candidate was written:** the pages gave nothing that could be used.", "");
  if (input.problems.length) {
    lines.push("## The candidate cannot be accepted as it is", "", ...input.problems.map((problem) => `- ${problem}`), "");
  }

  const attention: string[] = [];
  const section = (title: string, items: string[]) => {
    if (items.length) attention.push(`### ${title}`, "", ...items.map((item) => `- ${item}`), "");
  };
  section("Read from a part of a page that visitors cannot see", review.hidden);
  section("Read from an image by a vision model", review.fromImages);
  section("Pages that disagree", review.conflicts);
  section(
    "Names that are not a known country (not in any list)",
    review.unmapped.map((item) => `"${item.name}" (${item.reason}), ${item.sourceId}: "${item.quote.slice(0, 160)}"`),
  );
  section(
    "Facts with no evidence in the page (left out)",
    review.noEvidence.map((item) => `${item.what}, ${item.sourceId}: the quote "${item.quote.slice(0, 160)}" is not in the page`),
  );
  section(
    "Nationalities the model named that the page does not (left out)",
    review.notOnPage.map((item) => `"${item.name}", ${item.sourceId}`),
  );
  section(
    "Pieces the model could not read (skipped, will be tried again)",
    review.failed.map((item) => `${item.sourceId}, ${item.job}: ${item.error.slice(0, 200)}`),
  );
  section("Not stated on any page", review.notCovered);
  section("Kept from the current file", review.kept);
  section("Pages read that gave nothing used", review.unusedPages);
  section("Smaller things", review.notes);
  lines.push("## Needs your attention", "", ...(attention.length ? attention : ["Nothing.", ""]));

  if (diff && input.current) {
    lines.push("## What would change", "");
    if (input.agreement) lines.push(...agreementLines(input.agreement), "");
    lines.push("### Nationalities that would move", "");
    lines.push(...(diff.moves.length ? diff.moves.map(moveLine) : ["None."]), "");
    if (diff.shortcutsAdded.length || diff.shortcutsRemoved.length) {
      lines.push(
        `Routes needing another country's visa: gained by ${listCodes(diff.shortcutsAdded)}; lost by ${listCodes(diff.shortcutsRemoved)}.`,
        "",
      );
    }
    lines.push("### Standard visa", "", ...(diff.visaChanges.length ? diff.visaChanges.map((change) => `- ${change}`) : ["No change."]), "");
    lines.push("### Groups", "");
    for (const change of diff.groupsChanged) {
      lines.push(`- **${change.after.label}** (was "${change.before.label}")`);
      for (const item of change.changes) lines.push(`  - ${item}`);
      if (change.added.length) lines.push(`  - added (${change.added.length}): ${listCodes(change.added)}`);
      if (change.removed.length) lines.push(`  - removed (${change.removed.length}): ${listCodes(change.removed)}`);
    }
    for (const group of diff.groupsAdded) {
      lines.push(`- **New group: ${group.label}** (${requirementLabel[group.requirement]}): ${group.everyone ? "any nationality" : listCodes(group.nationalities)}`);
    }
    for (const group of diff.groupsRemoved) {
      lines.push(`- **Group gone: ${group.label}** (${requirementLabel[group.requirement]}): ${listCodes(group.nationalities)}`);
    }
    if (!diff.groupsChanged.length && !diff.groupsAdded.length && !diff.groupsRemoved.length) lines.push("No change.");
    lines.push("", "### New structured fields", "", ...(diff.newFields.length ? diff.newFields.map((field) => `- ${field}`) : ["None."]), "");
  } else if (policy) {
    lines.push("## What would change", "", "There is no current policy file: everything in the candidate is new.", "");
  }

  const evidenceLines = (label: string, sourceIds: string[]) => {
    const quotes = new Map<string, string>();
    for (const item of review.evidence) {
      if (item.label !== label || !item.quote) continue;
      const key = `${item.sourceId}|${item.quote}`;
      if (!quotes.has(key)) quotes.set(key, `- ${item.sourceId}: "${item.quote.slice(0, 300)}"`);
    }
    const shown = [...quotes.values()];
    const more = shown.length > 6 ? [`- and ${shown.length - 6} more quote(s) from the same pages`] : [];
    const silent = sourceIds.filter((id) => !review.evidence.some((item) => item.label === label && item.sourceId === id));
    return [...shown.slice(0, 6), ...more, ...silent.map((id) => `- ${id}: filled in a detail (fee, stay or processing time)`)];
  };

  if (policy) {
    lines.push("## Evidence, group by group", "");
    for (const group of policy.groups) {
      lines.push(
        `### ${group.label}`,
        "",
        `${requirementLabel[group.requirement]}; stay ${group.maxStayDays || "not stated"}${group.stayRule ? ` ("${group.stayRule}")` : ""}; fee ${group.feeKnown ? `USD ${group.feeUsd}` : "not known"}; ${group.everyone ? "any nationality" : `${group.nationalities.length} nationalities`}.`,
        "",
        ...describeConditions(group).map((line) => `- ${line}`),
        ...(group.conditions ? [`- conditions: ${group.conditions}`] : []),
        ...evidenceLines(group.label, group.sourceIds),
        "",
      );
    }
    lines.push("## Pages", "", "| Source | Fetched | Pieces | Facts used | URL |", "| --- | --- | --- | --- | --- |");
    for (const page of input.pages) {
      const usedHere = policy.sources.some((source) => source.id === page.sourceId);
      lines.push(`| ${page.sourceId} | ${page.fetchedOn} | ${page.facts.pieces.length} | ${usedHere ? "yes" : "no"} | ${page.url} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
