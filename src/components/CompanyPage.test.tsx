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
  expect(result).toContain("https://fieldnote.example");
});
