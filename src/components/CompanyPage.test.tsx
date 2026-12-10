import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { demoCompanies } from "../server/demo";
import { CompanyPage } from "./CompanyPage";

test("renders company evidence as text, and leaves private controls out of demo", () => {
  const company = structuredClone(demoCompanies[0]);
  company.evidence[0].facts_json.product.value = "<script>alert(1)</script>";
  const result = renderToStaticMarkup(<CompanyPage company={company} demo send={async () => { throw new Error(); }} reload={async () => {}} />);
  expect(result).toContain("Fieldnote Robotics");
  expect(result).toContain("&lt;script&gt;");
  expect(result).not.toContain("<script>");
  expect(result).not.toContain("Save company");
  expect(result).not.toContain("Loading Apollo contacts");
  expect(result).toContain("https://fieldnote.example");
});

test("places company identity and Apollo lookup above the private Relationship panel", () => {
  const result = renderToStaticMarkup(<CompanyPage company={demoCompanies[0]} demo={false}
    send={async () => { throw new Error(); }} reload={async () => {}} />);
  expect(result).toContain('href="https://fieldnote.example/"');
  expect(result.indexOf("Loading Apollo contacts")).toBeGreaterThan(-1);
  expect(result.indexOf("Loading Apollo contacts")).toBeLessThan(result.indexOf("<h2>Relationship</h2>"));
});

test("presents company details as an evidence dossier with a compact evidence summary", () => {
  const company = structuredClone(demoCompanies[0]);
  const result = renderToStaticMarkup(<CompanyPage company={company} demo send={async () => { throw new Error(); }} reload={async () => {}} />);
  expect(result).toContain("dossier-summary");
  expect(result).toContain("Imported fit score");
  expect(result).toContain("4 / 4 points");
  expect(result).toContain("2 of 3 criteria scored");
  expect(result).toContain("6 points across the full rubric");
  expect(result).toContain("Team evidence <strong>Unknown</strong>");
  expect(result).toContain("Sources");
  expect(result).toContain("Latest evidence");
  expect(result).toContain("Company overview");
  expect(result).toContain("Product and market");
  expect(result).toContain("Deployments and results");
  expect(result).toContain("Source history and imported scores");
  expect(result.indexOf("Company overview")).toBeLessThan(result.indexOf("Research report"));
  expect(result.indexOf("Research report")).toBeLessThan(result.indexOf("Independent grades"));
  expect(result.indexOf("Independent grades")).toBeLessThan(result.indexOf("Jev follow-up"));
});
