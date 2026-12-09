import { expect, test } from "vitest";
import { demoCompanies } from "./demo.ts";
import { renderCompanyBrief } from "./brief.ts";

test("brief includes source-linked outcomes and escapes injected Markdown and HTML", () => {
  const company = structuredClone(demoCompanies[0]);
  company.name = "Test\n# Injected <script>";
  const brief = renderCompanyBrief(company);
  expect(brief).toContain("## Research");
  expect(brief).toContain("## Independent grading");
  expect(brief).toContain("team\\_evidence: unknown");
  expect(brief).toContain("Who leads product deployment?");
  expect(brief).toContain("https://fieldnote.example/robotics-deployment");
  expect(brief).toContain("&lt;script&gt;");
  expect(brief).not.toContain("\n# Injected");
});
