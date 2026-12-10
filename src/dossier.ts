import { type ApolloContact, type Evidence, type SourceLink } from "./models.ts";

export function fieldLabel(key: string) {
  return key.replaceAll("_", " ").replace(/^./, (character) => character.toUpperCase());
}

const topics = [
  { title: "Product and market", fields: ["product", "technology", "integration", "market", "customers"] },
  { title: "Origins and locations", fields: ["domain", "origins", "founded", "founding_date", "headquarters", "location"] },
  { title: "Team and size", fields: ["team", "founders", "size", "headcount"] },
  { title: "Funding and stage", fields: ["stage", "funding"] },
  { title: "Deployments and results", fields: ["progress", "deployment", "traction", "customer_evidence", "reported_outcome", "pilot_limitations"] },
];

export function snapshotFacts(snapshot: Evidence) {
  return Object.entries(snapshot.facts_json).map(([name, fact]) => ({ name, fact, snapshot }));
}

export function overviewSections(evidence: Evidence[]) {
  const latest = new Map<string, ReturnType<typeof snapshotFacts>[number]>();
  for (const snapshot of evidence) {
    for (const field of snapshotFacts(snapshot)) {
      if (!latest.has(field.name)) latest.set(field.name, field);
    }
  }
  const sections = topics.map(({ title, fields }) => ({ title, facts: fields.flatMap((field) => latest.get(field) ?? []) }));
  const covered = new Set(topics.flatMap(({ fields }) => fields));
  sections.push({ title: "Other company details", facts: [...latest.values()].filter(({ name }) => name !== "contact_channels" && !covered.has(name)) });
  return sections.filter(({ facts }) => facts.length);
}

export function distinctSources(sources: SourceLink[]) {
  return [...new Map(sources.map((source) => [source.url, source])).values()];
}

export function overviewSources(sections: ReturnType<typeof overviewSections>) {
  return sections.map(({ title, facts }) => ({ title, sources: distinctSources(facts.flatMap(({ fact, snapshot }) =>
    snapshot.source_links_json.filter(({ id }) => fact.source_ids?.includes(id)))) })).filter(({ sources }) => sources.length);
}

export function sourceLabel(id: string) {
  return fieldLabel(id.replaceAll("-", " "));
}

function namedPeople(value: unknown): { name: string; title: string }[] {
  return Array.isArray(value) ? value.filter((person) => person && typeof person === "object" &&
    typeof person.name === "string" && person.name.trim() && typeof person.title === "string" && person.title.trim()) : [];
}

export function factText(name: string, value: unknown): string {
  if (value == null) return "Unknown";
  const people = name === "founders" ? namedPeople(value) : [];
  if (people.length) return people.map((person) => `${person.name} (${person.title})`).join(", ");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function sourcedLeadership(evidence: Evidence[]) {
  for (const snapshot of evidence) {
    const founders = snapshot.facts_json.founders;
    const sources = snapshot.source_links_json.filter(({ id }) => founders?.source_ids?.includes(id));
    const people = namedPeople(founders?.value);
    if (sources.length && people.length) return people.map((person) => ({ ...person, sources }));
  }
  return [];
}

function contactUrl(value: unknown): value is string {
  if (typeof value !== "string" || /[\s\\]/.test(value)) return false;
  const url = URL.canParse(value) ? new URL(value) : null;
  return Boolean(url && ((url.protocol === "https:" && !url.username && !url.password) ||
    /^mailto:[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(value)));
}

export function sourcedContactChannels(evidence: Evidence[]) {
  for (const snapshot of evidence) {
    const fact = snapshot.facts_json.contact_channels;
    if (!Array.isArray(fact?.value)) continue;
    const channels = fact.value.flatMap((channel) => {
      if (!channel || typeof channel !== "object" || typeof channel.label !== "string" || !contactUrl(channel.url)) return [];
      const sources = snapshot.source_links_json.filter(({ id }) => fact.source_ids?.includes(id) && id === channel.source_id);
      return sources.length ? [{ person: typeof channel.person === "string" ? channel.person : null,
        label: channel.label, url: channel.url, sources }] : [];
    });
    if (channels.length) return channels;
  }
  return [];
}

export function additionalApolloContacts(contacts: ApolloContact[], leadership: { name: string }[]) {
  return contacts.filter(({ name }) => {
    const mask = name.toLowerCase();
    const [prefix, suffix, ...rest] = mask.split(/\*+/);
    const matches = leadership.filter((person) => {
      const full = person.name.toLowerCase();
      return full === mask || (suffix !== undefined && rest.length === 0 && prefix.includes(" ") && suffix.length > 0 &&
        full.startsWith(prefix) && full.endsWith(suffix) && full.length >= prefix.length + suffix.length);
    });
    return matches.length !== 1;
  });
}
