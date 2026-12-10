import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { demoCompanies } from "../server/demo";
import { DecisionPanels } from "./DecisionPanels";

test("public sample shows each review stage and its citations without edit controls", () => {
  const result = renderToStaticMarkup(<DecisionPanels company={demoCompanies[0]} demo
    send={async () => { throw new Error(); }} reload={async () => {}} />);
  expect(result).toContain("Research report");
  expect(result).toContain("Independent grades");
  expect(result).toContain("Jev follow-up");
  expect(result).toContain("Recommended next step");
  expect(result).toContain("<strong>91%</strong><span>Chance that further research is worthwhile</span>");
  expect(result).toContain("81%");
  expect(result).toContain("https://fieldnote.example");
  expect(result).not.toContain("Accept follow-up");
});
