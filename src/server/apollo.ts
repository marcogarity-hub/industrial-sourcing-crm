import { z } from "zod";
import { createHash } from "node:crypto";
import { type ApolloContact } from "../models.ts";

const matches = z.object({ people: z.array(z.object({
  id: z.string(),
  first_name: z.string().nullish(),
  last_name_obfuscated: z.string().nullish(),
  title: z.string().nullish(),
  organization: z.object({ name: z.string().nullish(), primary_domain: z.string().nullish() }).nullish(),
})) });

const organizationName = (name: string) => name.toLowerCase()
  .replace(/\b(?:inc|llc|ltd|limited|corp|corporation|sas|gmbh)\.?$/i, "")
  .replace(/[^\p{L}\p{N}]/gu, "");

export async function findApolloContacts(apiKey: string, domain: string, company: string, fetcher = fetch): Promise<ApolloContact[]> {
  const response = await fetcher("https://api.apollo.io/api/v1/mixed_people/api_search", {
    method: "POST",
    headers: { "x-api-key": apiKey, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ q_organization_domains_list: [domain], person_seniorities: ["owner", "founder", "c_suite"], per_page: 12 }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if ([401, 403].includes(response.status)) throw new Error("Apollo rejected the key or its People Search permission.");
  if (response.status === 429) throw new Error("Apollo’s search limit was reached. Try again later.");
  if (!response.ok) throw new Error("Apollo search is temporarily unavailable.");
  const result = matches.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new Error("Apollo returned an unexpected search response.");

  return result.data.people.filter(({ organization }) => organization?.primary_domain
    ? organization.primary_domain.toLowerCase().replace(/^www\./, "") === domain
    : Boolean(organization?.name && organizationName(organization.name) === organizationName(company)))
    .slice(0, 8).map(({ id, first_name, last_name_obfuscated, title }) => ({
      id, name: [first_name, last_name_obfuscated].filter(Boolean).join(" ") || "Name unavailable", title: title || "Role unavailable",
    }));
}

const recentSearches = new Map<string, { expires: number; results: Promise<ApolloContact[]> }>();

export function lookupApolloContacts(apiKey: string, domain: string, company: string) {
  const cacheKey = createHash("sha256").update(JSON.stringify([apiKey, domain, company])).digest("hex");
  const recent = recentSearches.get(cacheKey);
  const now = Date.now();
  if (recent && recent.expires > now) return recent.results;
  if (recentSearches.size >= 128) recentSearches.delete(recentSearches.keys().next().value!);
  const results = findApolloContacts(apiKey, domain, company).catch((error: unknown) => {
    recentSearches.delete(cacheKey);
    throw error;
  });
  recentSearches.set(cacheKey, { expires: now + 15 * 60 * 1000, results });
  return results;
}
