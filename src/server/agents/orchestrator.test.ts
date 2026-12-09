import { expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runCompanyWorkflow, retryWorkflow } from "./orchestrator";
import { openLocalPostgres } from "../local-postgres";
import { buildImport } from "../validation";
import { mockProviders } from "./providers";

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
    expect(second.attempts[3].result).toMatchObject({ questionVersion: "sourcing-follow-up-v1", model: "mock-jev" });
  } finally {
    await local.db.close();
  }
});
