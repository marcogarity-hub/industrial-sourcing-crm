import { expect, test } from "vitest";
import { validatedChoice } from "./jev.ts";

const options = [
  { id: "verify_stage", question: "What stage?", gap: "Funding is unclear." },
  { id: "no_additional_research", question: "No more research", gap: "Enough evidence." },
];

test("retains probabilities and defers to the operator when the distribution is close", () => {
  expect(validatedChoice({ model: "jev", choice: "verify_stage", probabilities: { verify_stage: 0.53, no_additional_research: 0.47 } }, options)).toMatchObject({
    choice: "verify_stage", unresolved: true, options,
  });
});

test("rejects choices outside the supplied set and invalid distributions", () => {
  expect(() => validatedChoice({ model: "jev", choice: "invented", probabilities: { verify_stage: 0.9, no_additional_research: 0.1 } }, options)).toThrow();
  expect(() => validatedChoice({ model: "jev", choice: "verify_stage", probabilities: { verify_stage: 0.9, no_additional_research: 0.2 } }, options)).toThrow();
});
