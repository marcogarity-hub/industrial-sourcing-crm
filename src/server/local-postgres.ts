import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { RepositoryError, repositoriesFromRpc } from "./repositories.ts";

export async function openLocalPostgres(location = "memory://") {
  const db = await PGlite.create(location);
  await db.exec(`
    create table if not exists public.local_schema_versions (version integer primary key);
    do $$ begin
      if not exists (select from pg_roles where rolname = 'anon') then
        create role anon;
        create role authenticated;
        create role service_role bypassrls;
      end if;
    end $$;
  `);
  if (!(await db.query("select 1 from local_schema_versions where version = 1")).rows.length) {
    const sql = await readFile(new URL("../../supabase/migrations/0001_crm.sql", import.meta.url), "utf8");
    await db.transaction(async (transaction) => {
      await transaction.exec(sql);
      await transaction.exec("insert into local_schema_versions values (1)");
    });
  }
  return {
    db,
    repositories: repositoriesFromRpc(async <Result>(name: string, args: Record<string, unknown> = {}) => {
      const entries = Object.entries(args);
      const parameters = entries.map(([key], index) => `${key} => $${index + 1}`).join(", ");
      try {
        const { rows } = await db.query<{ result: Result }>(
          `select to_jsonb(${name}(${parameters})) as result`,
          entries.map(([, value]) => value !== null && typeof value === "object" ? JSON.stringify(value) : value),
        );
        return rows[0].result;
      } catch (error) {
        const failure = error as Error & { code?: string };
        throw new RepositoryError(failure.message, failure.code);
      }
    }),
  };
}
