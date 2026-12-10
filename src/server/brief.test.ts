import { expect, test } from "vitest";
import { demoCompanies } from "./demo.ts";
import { renderCompanyBrief } from "./brief.ts";

test("brief includes source-linked outcomes and escapes injected Markdown and HTML", () => {
  const company = structuredClone(demoCompanies[0]);
  company.name = "Test\n# Injected <script>";
  const brief = renderCompanyBrief(company);
  expect(brief).toContain("## Company overview");
  expect(brief).toContain("### Product and market");
  expect(brief).toContain("### Deployments and results");
  const overview = brief.split("## Company overview")[1].split("### Company overview sources")[0];
  expect(overview).not.toContain("https://fieldnote.example");
  expect(brief).toContain("### Company overview sources");
  expect(brief).toContain("4 / 4 points");
  expect(brief).toContain("### Research report");
  expect(brief).toContain("### Independent grading");
  expect(brief).toContain("Team evidence · Unknown");
  expect(brief).toContain("**91%** chance that further research is worthwhile");
  expect(brief).toContain("Who leads product deployment?");
  expect(brief).toContain("https://fieldnote.example/robotics-deployment");
  expect(brief).toContain("&lt;script&gt;");
  expect(brief).not.toContain("\n# Injected");
});

test("brief links cited public contact channels and filters unsafe or uncited links", () => {
  const company = structuredClone(demoCompanies[0]);
  company.evidence[0].facts_json.founders = { value: [{ name: "Sample Founder", title: "CEO" }], source_ids: ["fieldnote"] };
  company.evidence[0].facts_json.contact_channels = {
    value: [
      { person: "Sample Founder", label: "Published work email", url: "mailto:contact@fieldnote.example", source_id: "fieldnote" },
      { label: "Unsafe", url: "javascript:alert(1)", source_id: "fieldnote" },
      { label: "Uncited", url: "https://other.example/", source_id: "missing" },
    ],
    source_ids: ["fieldnote"],
  };
  const brief = renderCompanyBrief(company);
  expect(brief).toContain("[Published work email](<mailto:contact@fieldnote.example>)");
  expect(brief).toContain("### Contact sources");
  expect(brief).not.toContain("javascript:");
  expect(brief).not.toContain("other.example");
});
