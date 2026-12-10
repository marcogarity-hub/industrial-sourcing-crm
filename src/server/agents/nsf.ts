import { z } from "zod";
import { type Company } from "../../models.ts";
import { type ApprovedSource, type SourceCollection } from "./types.ts";

const awards = z.object({
  response: z.object({
    award: z.array(z.object({
      id: z.string().regex(/^\d+$/),
      awardeeName: z.string(),
      title: z.string().nullish(),
      abstractText: z.string().nullish(),
      date: z.string().nullish(),
      awardeeCity: z.string().nullish(),
      awardeeStateCode: z.string().nullish(),
    })).nullish(),
  }),
});

function companyKey(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim().replace(/\s+/g, " ")
    .replace(/ (?:inc|incorporated|llc|corp|corporation|ltd|limited)$/, "");
}

export async function collectNsfEvidence(
  company: Pick<Company, "name" | "domain">, fetcher: typeof fetch = fetch,
): Promise<SourceCollection> {
  const name = companyKey(company.name);
  if (!name || company.domain?.endsWith(".example")) return { status: "skipped", sources: [] };
  try {
    const endpoint = new URL("https://api.nsf.gov/services/v1/awards.json");
    endpoint.search = new URLSearchParams({ awardeeName: `"${name}"`, awardeeCountryCode: "US", rpp: "10" }).toString();
    const response = await fetcher(endpoint, { redirect: "error", signal: AbortSignal.timeout(12_000) });
    if (!response.ok) return { status: "unavailable", sources: [] };
    const { response: { award = [] } } = awards.parse(await response.json());
    const date = new Date().toISOString().slice(0, 10);
    const matches = new Map<string, ApprovedSource>();
    for (const record of award ?? []) {
      if (companyKey(record.awardeeName) !== name) continue;
      const location = [record.awardeeCity, record.awardeeStateCode].filter(Boolean).join(", ");
      const abstract = record.abstractText?.replace(/\s+/g, " ").trim().slice(0, 1400);
      matches.set(record.id, {
        id: `nsf-${record.id}`,
        url: `https://www.nsf.gov/awardsearch/showAward?AWD_ID=${record.id}`,
        date,
        title: record.title?.trim().slice(0, 240) || `NSF award ${record.id}`,
        facts: [
          { field: "award_recipient", value: record.awardeeName },
          ...(record.date ? [{ field: "award_date", value: record.date }] : []),
          ...(location ? [{ field: "awardee_location", value: location }] : []),
          ...(abstract ? [{ field: "proposed_work", value: abstract }] : []),
        ],
      });
      if (matches.size >= 3) break;
    }
    return { status: "complete", sources: [...matches.values()] };
  } catch {
    return { status: "unavailable", sources: [] };
  }
}
