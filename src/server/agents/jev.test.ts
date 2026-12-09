import { expect, test } from "vitest";
import { validatedChoice } from "./jev.ts";

const options = [
  { id: "verify_stage", question: "What stage?", gap: "Funding is unclear." },
  { id: "no_additional_research", question: "No more research", gap: "Enough evidence." },
];

test("retains probabilities and defers to the operator when the distribution is close", () => {
  expect(validatedChoice({ model: "jev", choice: "verify_stage", probabilities: { verify_stage: 0.53, no_additional_research: 0.47 }, worthwhileProbability: 0.9 }, options)).toMatchObject({
    choice: "verify_stage", unresolved: true, options,
  });
});

test("accepts a high-confidence investigation recommendation", () => {
  expect(validatedChoice({ model: "jev", choice: "verify_stage", probabilities: { verify_stage: 0.9, no_additional_research: 0.1 }, worthwhileProbability: 0.9 }, options)).toMatchObject({
    choice: "verify_stage", unresolved: false, worthwhileProbability: 0.9,
  });
});

test("maps low research-worthiness to no additional research", () => {
  expect(validatedChoice({ model: "jev", choice: "verify_stage", probabilities: { verify_stage: 0.9, no_additional_research: 0.1 }, worthwhileProbability: 0.1 }, options)).toMatchObject({
    choice: "no_additional_research", unresolved: false,
  });
});

test("keeps Jev unresolved in the uncertainty band or when its answers conflict", () => {
  expect(validatedChoice({ model: "jev", choice: "verify_stage", probabilities: { verify_stage: 0.9, no_additional_research: 0.1 }, worthwhileProbability: 0.5 }, options).unresolved).toBe(true);
  expect(validatedChoice({ model: "jev", choice: "verify_stage", probabilities: { verify_stage: 0.9, no_additional_research: 0.1 }, worthwhileProbability: 0.7 }, options).unresolved).toBe(true);
  expect(validatedChoice({ model: "jev", choice: "no_additional_research", probabilities: { verify_stage: 0.1, no_additional_research: 0.9 }, worthwhileProbability: 0.9 }, options).unresolved).toBe(true);
});

test("rejects choices outside the supplied set and invalid distributions", () => {
  expect(() => validatedChoice({ model: "jev", choice: "invented", probabilities: { verify_stage: 0.9, no_additional_research: 0.1 }, worthwhileProbability: 0.9 }, options)).toThrow();
  expect(() => validatedChoice({ model: "jev", choice: "verify_stage", probabilities: { verify_stage: 0.9, no_additional_research: 0.2 }, worthwhileProbability: 0.9 }, options)).toThrow();
});
