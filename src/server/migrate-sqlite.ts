import { DatabaseSync } from "node:sqlite";
import { type CrmRepositories } from "./repositories.ts";
import { citationUrl, normalizeDomain } from "./validation.ts";

export const exportTables = ["runs", "companies", "company_domains", "pending", "evidence", "stage_history"] as const;
export type SqliteExport = Record<typeof exportTables[number], Record<string, unknown>[]>;

export function exportSqlite(path: string): SqliteExport {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    database.exec("begin");
    const pairs = exportTables.map((table) => {
      const records = database.prepare(`select * from ${table}`).all();
      return [table, records.map((record) => Object.fromEntries(
        Object.entries(record).map(([key, value]) => [key, key.endsWith("_json") ? JSON.parse(String(value)) : value]),
      ))];
    });
    return Object.fromEntries(pairs) as SqliteExport;
  } finally {
    database.close();
  }
}

function validatedExport(bundle: SqliteExport) {
  const aliases = new Map<string, number>();
  const copy = structuredClone(bundle);
  for (const [rows, identity] of [[copy.companies, "id"], [copy.company_domains, "company_id"]] as const) {
    for (const row of rows) {
      if (!row.domain) continue;
      const domain = normalizeDomain(String(row.domain));
      const company = Number(row[identity]);
      if (aliases.has(domain) && aliases.get(domain) !== company) throw new Error(`Conflicting legacy domain: ${domain}`);
      aliases.set(domain, company);
      row.domain = domain;
    }
  }
  copy.company_domains = [...aliases].map(([domain, company_id]) => ({ domain, company_id }));
  for (const row of copy.evidence) {
    for (const source of row.source_links_json as { url: string }[]) citationUrl.parse(source.url);
  }
  return copy;
}

export async function migrateSqliteExport(bundle: SqliteExport, repositories: CrmRepositories) {
  return repositories.runs.migrate(validatedExport(bundle));
}

function comparisonJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(comparisonJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${comparisonJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function compareSqliteExport(bundle: SqliteExport, repositories: CrmRepositories) {
  const expected = validatedExport(bundle);
  const actual = await repositories.runs.legacySnapshot();
  const keys = { runs: "run_id", company_domains: "domain" } as const;
  return Object.fromEntries(exportTables.map((table) => {
    const key = table === "runs" || table === "company_domains" ? keys[table] : "id";
    const indexed = new Map(actual[table].map((row) => [row[key], row]));
    const comparison = { sqliteRows: expected[table].length, postgresRows: actual[table].length, matched: 0, missing: 0, conflicts: 0 };
    for (const row of expected[table]) {
      const other = indexed.get(row[key]);
      if (!other) {
        comparison.missing++;
        continue;
      }
      const match = Object.entries(row).every(([column, value]) => column.endsWith("_at")
        ? Date.parse(String(value)) === Date.parse(String(other[column]))
        : comparisonJson(value) === comparisonJson(other[column]));
      if (match) comparison.matched++;
      else comparison.conflicts++;
    }
    return [table, comparison];
  }));
}
