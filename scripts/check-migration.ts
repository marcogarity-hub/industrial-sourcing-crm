import { openLocalPostgres } from "../src/server/local-postgres";
import { compareSqliteExport, exportSqlite, migrateSqliteExport } from "../src/server/migrate-sqlite";
import { readConfig } from "../src/config";
import { createRepositories } from "../src/server/repositories";
import { createServerClient } from "../src/server/supabase";
import { mockProviders } from "../src/server/agents/providers";
import { runCompanyWorkflow } from "../src/server/agents/orchestrator";

const [sqlitePath, target, ...extra] = process.argv.slice(2);
if (!sqlitePath || extra.length || (target && target !== "--supabase")) {
  console.error("Usage: npm run check:migration -- /path/to/workspace.sqlite3 [--supabase]");
  process.exit(2);
}
const local = target ? undefined : await openLocalPostgres();
try {
  const repositories = local?.repositories ?? createRepositories(createServerClient(readConfig(process.env)));
  const bundle = exportSqlite(sqlitePath);
  await migrateSqliteExport(bundle, repositories);
  const comparison = await compareSqliteExport(bundle, repositories);
  console.log(JSON.stringify(comparison, null, 2));
  if (Object.values(comparison).some(({ missing, conflicts }) => missing || conflicts)) process.exitCode = 1;
  if (local && !process.exitCode) {
    let completed = 0;
    const { companies } = await repositories.runs.workspace();
    for (const company of companies) {
      const run = await runCompanyWorkflow(company.id, repositories, mockProviders());
      if (run.attempts.length !== 3 || run.attempts.some(({ status }) => status !== "succeeded")) {
        throw new Error("A mocked workflow stage did not complete.");
      }
      completed++;
    }
    console.log(`Mock research, grading and Jev completed for ${completed} companies.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Migration check failed.");
  process.exitCode = 1;
} finally {
  await local?.db.close();
}
