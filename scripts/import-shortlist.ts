import { readFile } from "node:fs/promises";
import { runCompanyWorkflow, retryWorkflow } from "../src/server/agents/orchestrator.ts";
import { localProviders } from "../src/server/agents/providers.ts";
import { openLocalPostgres } from "../src/server/local-postgres.ts";
import { buildImport } from "../src/server/validation.ts";

const [file, option, ...extra] = process.argv.slice(2);
if (file === "--help" && !option) {
  console.log("Usage: npm run sourcing:import -- shortlist.json [--review]");
  process.exit(0);
}
if (!file || extra.length || (option && option !== "--review")) {
  throw new Error("Usage: npm run sourcing:import -- shortlist.json [--review]");
}
if (option && !process.env.OLLAMA_MODEL?.trim()) {
  throw new Error("Set OLLAMA_MODEL to run live research and grading.");
}

const bundle = buildImport(await readFile(file, "utf8"));
const { db, repositories } = await openLocalPostgres(process.env.CRM_LOCAL_DB || ".crm-dev");
try {
  console.log(JSON.stringify(await repositories.runs.import(bundle)));
  if (option) {
    const providers = localProviders(process.env);
    const { runs } = await repositories.runs.workspace();
    const imported = runs.find(({ run_id }) => run_id === bundle.run.run_id);
    for (const id of imported?.company_ids ?? []) {
      const company = await repositories.companies.get(id);
      const prior = company?.workflows[0];
      const workflow = prior && (await repositories.agentRuns.get(prior.id));
      const previousResults = workflow?.attempts.filter(({ status }) => status === "succeeded");
      const wasSimulated = previousResults?.some(({ stage, result }) =>
        stage !== "jev" && (result as { model?: string } | null)?.model?.startsWith("mock-"));
      const collectionMissing = providers.collectSources && (!workflow?.evidence_snapshot.collection ||
        workflow.evidence_snapshot.collection.status === "unavailable");
      const matches = company && workflow && !wasSimulated && !collectionMissing &&
        JSON.stringify(workflow.evidence_snapshot.evidence.map((item) => item.id)) ===
        JSON.stringify(company.evidence.map((item) => item.id));
      const result = matches ? await retryWorkflow(workflow.id, repositories, providers)
        : await runCompanyWorkflow(id, repositories, providers);
      const statuses = Object.fromEntries(result.attempts.map(({ stage, status }) => [stage, status]));
      console.log(JSON.stringify({ companyId: id, workflowId: result.id, stages: statuses }));
      if (statuses.research !== "succeeded" || statuses.grading !== "succeeded") process.exitCode = 1;
    }
  }
} finally {
  await db.close();
}
