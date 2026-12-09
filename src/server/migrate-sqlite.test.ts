import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { exportSqlite, exportTables, migrateSqliteExport } from "./migrate-sqlite.ts";
import { openLocalPostgres } from "./local-postgres.ts";

test("migrates and compares a Python database twice without overwriting existing changes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "crm-migrate-"));
  const path = join(directory, "python-fixture.sqlite3");
  const local = await openLocalPostgres();
  try {
    execFileSync("python3", ["-c", [
      "from crm.store import Store",
      "import sys",
      "db = Store(sys.argv[1])",
      "db.import_shortlist(sys.stdin.buffer.read())",
      "db.update_company(1, stage='Researching', owner='Fixture operator', next_action='', relationship_notes='', intro_path='')",
    ].join("\n"), path], { input: readFileSync("crm/demo.json") });
    const bundle = exportSqlite(path);
    const summary = await migrateSqliteExport(bundle, local.repositories);
    for (const table of exportTables) {
      expect(summary[table]).toEqual({ inserted: bundle[table].length, matched: 0 });
      const rows = (await local.db.query<{ row: Record<string, unknown> }>(`select to_jsonb(row) as row from ${table} row`)).rows;
      expect(rows).toHaveLength(bundle[table].length);
      expect(rows.map(({ row }) => row)).toEqual(expect.arrayContaining(bundle[table].map((row) =>
        Object.fromEntries(Object.entries(row).map(([key, value]) => [key, key.endsWith("_at") ? String(value).replace(/0+\+00:00$/, "+00:00") : value])),
      )));
    }
    expect((await migrateSqliteExport(bundle, local.repositories)).companies.matched).toBe(bundle.companies.length);
    await local.repositories.companies.edit(1, { owner: "Updated operator" });
    await expect(migrateSqliteExport(bundle, local.repositories)).rejects.toThrow(/conflicts/);
    expect((await local.repositories.companies.get(1))?.owner).toBe("Updated operator");
  } finally {
    await local.db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
