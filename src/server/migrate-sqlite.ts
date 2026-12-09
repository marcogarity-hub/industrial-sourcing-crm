import { DatabaseSync } from "node:sqlite";
import { type CrmRepositories } from "./repositories";
import { citationUrl, normalizeDomain } from "./validation";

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

export async function migrateSqliteExport(bundle: SqliteExport, repositories: CrmRepositories) {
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
  return repositories.runs.migrate(copy);
}
