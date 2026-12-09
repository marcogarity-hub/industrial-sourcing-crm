import { createHash } from "node:crypto";
import { z } from "zod";
import { stages } from "../models.ts";

const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const text = z.string().max(10000).refine((value) => value.trim().length > 0);
const count = z.number().int().nonnegative();
const date = z.iso.date();
export const citationUrl = z.string().max(10000).refine((value) => {
  if (!/^https:\/\//i.test(value) || /[\s\x00-\x1f\x7f\\]/u.test(value)) return false;
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return Boolean(url.hostname && !url.username && !url.password);
}, "Expected an absolute HTTPS source URL without credentials");

const refs = z.array(identifier).nullish();
const fact = z.looseObject({ value: z.json(), source_ids: refs });
const criterion = z.looseObject({
  points: z.union([count.max(2), z.literal("unknown")]),
  source_ids: refs,
  reason: text.nullish(),
  verification_question: text.nullish(),
});
const candidate = z.looseObject({
  candidate_id: identifier,
  name: text,
  rank: count.min(1),
  eligible: z.boolean(),
  facts: z.record(identifier, fact),
  criteria: z.record(identifier, criterion),
  total: count.max(12).optional(),
  assessed: count.max(6).optional(),
});
const lead = z.looseObject({ name: text, reason: text, source_ids: refs });
const coverageRow = z.looseObject({ source: text, status: text, count: count.nullish(), reason: text.nullish() })
  .refine((row) => row.count != null || row.reason);
const coverageProvider = z.looseObject({ source: text, status: text, checks: count.nullish(), reason: text.nullish() });
const shortlist = z.looseObject({
  run_id: identifier,
  capture_date: date,
  target_region: text,
  rubric_version: text,
  themes: z.array(text),
  coverage: z.array(coverageRow),
  validated_provider_coverage: z.array(coverageProvider),
  counts: z.object({ discovered: count, distinct: count, scored: count, eligible: count, shortlisted: count }).catchall(count),
  sources: z.record(identifier, citationUrl),
  companies: z.array(candidate).max(100000),
  follow_up: z.array(lead),
});

export const companyPatch = z.strictObject({
  stage: z.enum(stages).optional(),
  owner: z.string().max(10000).optional(),
  next_action: z.string().max(10000).optional(),
  relationship_notes: z.string().max(10000).optional(),
  intro_path: z.string().max(10000).optional(),
});
export type CompanyPatch = z.infer<typeof companyPatch>;
export type Candidate = z.infer<typeof candidate>;

export function normalizeDomain(domain: string) {
  if (typeof domain !== "string") throw new Error("Cited domain must be a hostname.");
  const hostname = domain.replace(/\.$/, "").toLowerCase();
  const labels = hostname.split(".");
  if (hostname.length > 253 || labels.length < 2 || labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error("Cited domain must be a bare hostname.");
  }
  return hostname.replace(/^www\./, "");
}

function sourceLinks(groups: (string[] | null | undefined)[], sources: Record<string, string>) {
  const ids = new Set<string>();
  for (const group of groups) {
    if (group && new Set(group).size !== group.length) throw new Error("A citation repeats a source ID.");
    for (const id of group ?? []) {
      if (!Object.hasOwn(sources, id)) throw new Error(`Unknown source ID: ${id}`);
      ids.add(id);
    }
  }
  return [...ids].map((id) => ({ id, url: sources[id] }));
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function parseUpload(raw: string) {
  const value: unknown = JSON.parse(raw);
  // JSON.parse accepts repeated keys. Scan strings and container boundaries to reject them.
  const objects: (Set<string> | null)[] = [];
  for (const token of raw.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]]/g)) {
    const fragment = token[0];
    if (fragment === "{") objects.push(new Set());
    else if (fragment === "[") objects.push(null);
    else if (fragment === "}" || fragment === "]") objects.pop();
    else if (/^\s*:/.test(raw.slice(token.index + fragment.length))) {
      const key: string = JSON.parse(fragment);
      const object = objects.at(-1);
      if (object?.has(key)) throw new Error(`Shortlist contains duplicate key: ${key}`);
      object?.add(key);
    }
    if (objects.length > 65) throw new Error("Shortlist exceeds the maximum JSON depth.");
  }
  return value;
}

export function buildImport(raw: unknown) {
  const data = shortlist.parse(typeof raw === "string" ? parseUpload(raw) : raw);
  const { counts, companies, sources, follow_up, ...metadata } = data;
  const totals = [counts.discovered, counts.distinct, counts.scored, counts.eligible, counts.shortlisted];
  if (totals.some((value, index) => index > 0 && value > totals[index - 1]) || counts.shortlisted !== companies.length) {
    throw new Error("Shortlist counts are inconsistent.");
  }
  if (new Set(companies.map((item) => item.candidate_id)).size !== companies.length) throw new Error("Duplicate candidate ID.");
  return {
    run: {
      run_id: metadata.run_id,
      capture_date: metadata.capture_date,
      target_region: metadata.target_region,
      rubric_version: metadata.rubric_version,
      themes_json: metadata.themes,
      counts_json: counts,
      coverage_json: metadata.coverage,
      validated_provider_coverage_json: metadata.validated_provider_coverage,
      payload_digest: createHash("sha256").update(canonical(data)).digest("hex"),
    },
    candidates: companies.map((item) => {
      const criteria = Object.values(item.criteria);
      const numeric = criteria.flatMap(({ points }) => typeof points === "number" ? [points] : []);
      if (criteria.length > 6 || (item.total !== undefined && item.assessed !== undefined &&
        (item.total !== numeric.reduce((sum, points) => sum + points, 0) || item.assessed !== numeric.length))) {
        throw new Error(`Inconsistent criterion totals for ${item.candidate_id}.`);
      }
      const domain = item.facts.domain;
      return {
        name: item.name,
        name_key: item.name.toLowerCase().trim().replace(/\s+/gu, " "),
        domain: domain?.source_ids?.length && domain.value != null ? normalizeDomain(domain.value as string) : null,
        facts_json: item.facts,
        criteria_json: item.criteria,
        total: item.total ?? null,
        assessed: item.assessed ?? null,
        source_links_json: sourceLinks([...Object.values(item.facts), ...criteria].map((field) => field.source_ids), sources),
      };
    }),
    leads: follow_up.map((item) => ({
      name: item.name,
      reason: item.reason,
      source_links_json: sourceLinks([item.source_ids], sources),
    })),
  };
}
export type ImportBundle = ReturnType<typeof buildImport>;
