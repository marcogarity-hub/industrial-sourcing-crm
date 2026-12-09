import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { buildImport } from "./validation.ts";
import { openLocalPostgres } from "./local-postgres.ts";

let local: Awaited<ReturnType<typeof openLocalPostgres>>;
beforeAll(async () => { local = await openLocalPostgres(); });
afterAll(async () => { await local?.db.close(); });

test("transactionally imports, replays, holds ambiguous identities, and records stage history", async () => {
  const fixture = JSON.parse(readFileSync("crm/demo.json", "utf8"));
  const { repositories } = local;
  const first = buildImport(fixture);
  expect(await repositories.runs.import(first)).toMatchObject({ added: fixture.companies.length });
  expect(await repositories.runs.import(first)).toMatchObject({ already_imported: fixture.companies.length + fixture.follow_up.length });
  const changed = buildImport({ ...fixture, target_region: "Another region" });
  await expect(repositories.runs.import(changed)).rejects.toThrow(/different content/);
  const sameDomain = buildImport({ ...fixture, run_id: "same-domain-fixture" });
  const result = await repositories.runs.import(sameDomain);
  expect(result.updated).toBeGreaterThan(0);
  const run = buildImport({ ...fixture, run_id: "ambiguous-fixture", companies: fixture.companies.map(
    (company: { facts: object }) => ({ ...company, facts: { ...company.facts, domain: { value: null } } }),
  ) });
  expect(await repositories.runs.import(run)).toMatchObject({ held: fixture.companies.length + fixture.follow_up.length });
  const { companies, pending } = await repositories.runs.workspace();
  const company = companies[0];
  await repositories.companies.edit(company.id, { stage: "Researching", owner: "Operator" });
  const detail = await repositories.companies.get(company.id);
  expect(detail).toMatchObject({ owner: "Operator", history: [{ to_stage: "Researching" }, { to_stage: "New" }] });
  expect(detail?.evidence[0].source_links_json.length).toBeGreaterThan(0);
  const lead = pending.find((row) => row.run_id === "ambiguous-fixture" && row.name === company.name)!;
  await expect(repositories.pending.resolve(lead.id, company.id)).resolves.toBe(company.id);
  expect((await repositories.companies.get(company.id))?.evidence).toHaveLength(3);
});

test("blocks anonymous workspace reads and grants the service role access to the import RPC", async () => {
  await local.db.exec("set role anon");
  try {
    await expect(local.db.query("select crm_list()")).rejects.toThrow(/permission denied/);
    await expect(local.db.query("select id from companies")).rejects.toThrow(/permission denied/);
  } finally {
    await local.db.exec("reset role");
  }
  await local.db.exec("set role service_role");
  try {
    const result = await local.db.query("select crm_list()");
    expect(result.rows).toHaveLength(1);
  } finally {
    await local.db.exec("reset role");
  }
});
