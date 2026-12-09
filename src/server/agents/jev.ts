import { choice, noul, TypeSafeClient } from "@typesafe-ai/sdk";
import { followUpThresholds } from "../../models.ts";
import { jevOutput, questionVersion, type ApprovedSource, type FollowUp, type GradingInput, type GradingOutput, type JevProvider, type JevResult } from "./types.ts";

export function followUpOptions(grading: GradingOutput, rubric: GradingInput["rubric"], citedSources: ApprovedSource[]): FollowUp[] {
  const gaps = grading.criteria.flatMap((criterion) => {
    if (criterion.score === 2) return [];
    const description = rubric.find(({ id }) => id === criterion.id)!.description;
    return [{
      id: `verify_${criterion.id.replace(/[^a-z0-9_]/gi, "_")}`,
      question: criterion.verificationQuestion ?? `What independent evidence would clarify ${description.toLowerCase()}?`,
      gap: criterion.rationale,
    }];
  });
  const latestDate = citedSources.map(({ date }) => date).sort().at(-1);
  if (latestDate || !gaps.length) gaps.push({
    id: "verify_current_status",
    question: latestDate ? `Has the company changed materially since ${latestDate}?` : "What evidence confirms the company's current status?",
    gap: latestDate ? `The newest cited evidence was captured on ${latestDate}.` : "The review has no dated citations.",
  });
  return [...gaps, {
    id: "no_additional_research",
    question: "No additional research",
    gap: "The existing evidence is sufficient for the operator's current decision.",
  }];
}

export function validatedChoice(output: unknown, options: FollowUp[]): JevResult {
  const result = jevOutput.parse(output);
  const probabilities = options.map(({ id }) => result.probabilities[id]);
  const ranked = [...probabilities].sort((a, b) => b - a);
  const selected = result.probabilities[result.choice];
  const sum = probabilities.reduce((total, value) => total + value, 0);
  if (!options.some(({ id }) => id === result.choice) || Object.keys(result.probabilities).length !== options.length ||
      probabilities.some((value) => value === undefined) || Math.abs(sum - 1) > 0.02 || selected !== ranked[0]) {
    throw new Error("Jev returned choices or probabilities that do not match the supplied options.");
  }
  const noMoreResearch = options.find(({ id }) => id === "no_additional_research");
  const investigate = result.worthwhileProbability > followUpThresholds.investigateAbove;
  const stop = result.worthwhileProbability <= followUpThresholds.stop && noMoreResearch;
  const unresolved = !stop && (!investigate || result.choice === noMoreResearch?.id ||
    selected < followUpThresholds.choiceConfidence || selected - (ranked[1] ?? 0) < followUpThresholds.choiceMargin);
  return {
    ...result, choice: stop ? stop.id : result.choice,
    options,
    questionVersion,
    timestamp: new Date().toISOString(),
    unresolved,
  };
}

export function typeSafeProvider(apiKey: string, model?: string): JevProvider {
  const client = new TypeSafeClient({ apiKey, defaultModel: model, timeout: 20_000, logLevel: "error" });
  return {
    async chooseNext(input) {
      const response = await client.systemOne({
        state: JSON.stringify(input),
        questions: {
          researchWorthwhile: noul(
            "Would further investigation of at least one supplied evidence gap materially improve the operator's next sourcing decision?",
          ),
          followUp: choice(
            "Which one supplied follow-up would most improve the operator's next sourcing decision?",
            Object.fromEntries(input.options.map(({ id, question, gap }) => [id, `${question} Evidence gap: ${gap}`])),
          ),
        },
      });
      const { choice: answer, probabilities } = response.answers.followUp;
      return { model: response.model, choice: answer, probabilities: { ...probabilities }, worthwhileProbability: response.answers.researchWorthwhile.noul };
    },
  };
}
