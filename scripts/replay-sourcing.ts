import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runCompanyWorkflow } from "../src/server/agents/orchestrator.ts";
import { mockProviders } from "../src/server/agents/providers.ts";
import { renderCompanyBrief } from "../src/server/brief.ts";
import { openLocalPostgres } from "../src/server/local-postgres.ts";
import { buildImport } from "../src/server/validation.ts";

const fixture = JSON.parse(await readFile(new URL("../crm/demo.json", import.meta.url), "utf8"));
const bundle = buildImport(fixture);
const { db, repositories } = await openLocalPostgres();

try {
  const imported = await repositories.runs.import(bundle);
  assert.equal(imported.added, bundle.candidates.length);
  assert.equal(imported.held, bundle.leads.length);
  const { companies } = await repositories.runs.workspace();
  const sample = companies.find(({ domain }) => domain === "northline.example");
  assert.ok(sample, "Northline Machine Vision should be in the pipeline.");

  const review = await runCompanyWorkflow(sample.id, repositories, mockProviders());
  assert.deepEqual(review.attempts.map(({ stage, status }) => [stage, status]),
    [["research", "succeeded"], ["grading", "succeeded"], ["jev", "succeeded"]]);
  const action = "Confirm whether Alder Fabrication kept the inspection system.";
  await repositories.nextSteps.record(review.id, "edit", action, "Replay reviewer");

  const repeated = await repositories.runs.import(bundle);
  assert.equal(repeated.already_imported, bundle.candidates.length + bundle.leads.length);
  const update = structuredClone(fixture);
  update.run_id = "replay-follow-up";
  update.capture_date = "2026-12-08";
  update.companies.find(({ candidate_id }: { candidate_id: string }) => candidate_id === "demo-northline").facts.pilot_limitations.value += " The fixture contains no production rollout record.";
  await repositories.runs.import(buildImport(update));

  const company = await repositories.companies.get(sample.id);
  assert.ok(company);
  assert.equal(company.evidence.length, 2);
  assert.equal(company.workflows[0].decisions[0].text, action);
  assert.equal((await repositories.runs.workspace()).companies.length, companies.length);
  const brief = renderCompanyBrief(company);
  assert.ok(brief.includes("mock\\-research"), "Brief should identify the simulated research model.");
  assert.match(brief, /inspection system/);
  console.error(`Replay passed: ${imported.added} companies, ${imported.held} held leads, 3 simulated stages, decision preserved after reimport.`);
  if (process.argv.includes("--brief")) process.stdout.write(brief);
} finally {
  await db.close();
}
