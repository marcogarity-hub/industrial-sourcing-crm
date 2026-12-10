import { expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runCompanyWorkflow, retryWorkflow } from "./orchestrator.ts";
import { openLocalPostgres } from "../local-postgres.ts";
import { buildImport } from "../validation.ts";
import { mockProviders } from "./providers.ts";

test("persists separate inputs, gates Jev on both results, and retries without replacing successful attempts", async () => {
  const local = await openLocalPostgres();
  try {
    await local.repositories.runs.import(buildImport(JSON.parse(readFileSync("crm/demo.json", "utf8"))));
    const [company] = (await local.repositories.runs.workspace()).companies;
    const mocks = mockProviders();
    const grade = vi.fn(mocks.grading.grade).mockRejectedValueOnce(new Error("test grading failure"));
    const chooseNext = vi.fn(mocks.jev.chooseNext);
    const providers = { ...mocks, grading: { grade }, jev: { chooseNext } };
    const first = await runCompanyWorkflow(company.id, local.repositories, providers);
    expect(first.attempts.map((item) => item.status)).toEqual(["succeeded", "failed"]);
    expect(chooseNext).not.toHaveBeenCalled();
    const second = await retryWorkflow(first.id, local.repositories, providers);
    expect(second.attempts.map((item) => item.stage)).toEqual(["research", "grading", "grading", "jev"]);
    expect(second.attempts[0]).toEqual(first.attempts[0]);
    expect(grade.mock.calls[0][0]).toEqual(grade.mock.calls[1][0]);
    expect(grade.mock.calls[1][0]).not.toHaveProperty("research");
    expect(chooseNext.mock.calls[0][0]).toMatchObject({
      research: second.attempts[0].result,
      grading: second.attempts[2].result,
    });
    expect(chooseNext.mock.calls[0][0].sources.length).toBeGreaterThan(0);
    expect(chooseNext.mock.calls[0][0].options).toContainEqual(expect.objectContaining({ id: "verify_current_status" }));
    expect(second.attempts[3].result).toMatchObject({ questionVersion: "sourcing-follow-up-v3", model: "mock-jev" });
  } finally {
    await local.db.close();
  }
});

test("changing research prose leaves grader input unchanged and invalid citations stop the workflow", async () => {
  const local = await openLocalPostgres();
  try {
    await local.repositories.runs.import(buildImport(JSON.parse(readFileSync("crm/demo.json", "utf8"))));
    const [company] = (await local.repositories.runs.workspace()).companies;
    const mocks = mockProviders();
    const research = vi.fn(mocks.research.research);
    const grade = vi.fn(mocks.grading.grade);
    const providers = { ...mocks, research: { research }, grading: { grade } };
    await runCompanyWorkflow(company.id, local.repositories, providers);
    research.mockImplementationOnce(async (input) => ({
      ...await mocks.research.research(input),
      openQuestions: ["A deliberately different research report."],
    }));
    await runCompanyWorkflow(company.id, local.repositories, providers);
    expect(grade.mock.calls[0][0]).toEqual(grade.mock.calls[1][0]);
    research.mockImplementationOnce(async (input) => ({
      ...await mocks.research.research(input),
      claims: [{ text: "Unsupported claim", sourceIds: ["invented-citation"], uncertainty: "Unknown" }],
    }));
    const failed = await runCompanyWorkflow(company.id, local.repositories, providers);
    expect(failed.attempts.map((item) => [item.stage, item.status])).toEqual([["research", "failed"]]);
    expect(grade).toHaveBeenCalledTimes(2);
  } finally {
    await local.db.close();
  }
});

test("freezes collected evidence across retries and exposes new citations in the dossier", async () => {
  const local = await openLocalPostgres();
  try {
    await local.repositories.runs.import(buildImport(readFileSync("crm/demo.json", "utf8")));
    const company = (await local.repositories.runs.workspace()).companies.find(({ domain }) => domain === "northline.example")!;
    const sources = [{ id: "nsf-111", url: "https://www.nsf.gov/awardsearch/showAward?AWD_ID=111",
      title: "Synthetic award", date: "2026-12-08", facts: [{ field: "proposed_work", value: "Prototype a test fixture." }] }];
    const mocks = mockProviders();
    const collectSources = vi.fn(async () => ({ status: "complete" as const, sources }));
    const research = vi.fn(mocks.research.research).mockRejectedValueOnce(new Error("Unavailable"));
    const grade = vi.fn(async (input: Parameters<typeof mocks.grading.grade>[0]) => {
      const result = await mocks.grading.grade(input);
      const criterion = result.criteria.find(({ id }) => id === "deployment_readiness");
      if (!criterion) throw new Error("Demo criterion is missing.");
      Object.assign(criterion, { score: 1, sourceIds: ["nsf-111"], verificationQuestion: null });
      return result;
    });
    const providers = { ...mocks, collectSources, research: { research }, grading: { grade } };
    const run = await runCompanyWorkflow(company.id, local.repositories, providers);
    await retryWorkflow(run.id, local.repositories, providers);
    expect(collectSources).toHaveBeenCalledTimes(1);
    expect(research.mock.calls[1][0].sources).toContainEqual(sources[0]);
    expect(grade.mock.calls[0][0].sources).toContainEqual(sources[0]);
    const dossier = await local.repositories.companies.get(company.id);
    expect(dossier?.workflows[0].attempts[1].result).toMatchObject({
      collection: { status: "complete", sources: [{ id: "nsf-111", title: "Synthetic award" }] },
    });
    expect(dossier?.workflows[0].attempts[2].result).toMatchObject({
      criteria: expect.arrayContaining([expect.objectContaining({
        id: "deployment_readiness", score: "unknown", sourceIds: ["nsf-111"],
      })]),
    });
  } finally {
    await local.db.close();
  }
});
