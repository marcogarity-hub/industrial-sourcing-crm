import { choice, noul, TypeSafeClient } from "@typesafe-ai/sdk";
import { jevOutput, questionVersion, type FollowUp, type GradingInput, type GradingOutput, type JevProvider, type JevResult } from "./types.ts";

export function followUpOptions(grading: GradingOutput, rubric: GradingInput["rubric"]): FollowUp[] {
  const gaps = grading.criteria.flatMap((criterion) => {
    if (criterion.score === 2) return [];
    const description = rubric.find(({ id }) => id === criterion.id)!.description;
    return [{
      id: `verify_${criterion.id.replace(/[^a-z0-9_]/gi, "_")}`,
      question: criterion.verificationQuestion ?? `What independent evidence would clarify ${description.toLowerCase()}?`,
      gap: criterion.rationale,
    }];
  });
  if (!gaps.length) gaps.push({
    id: "verify_current_status",
    question: "Has the company changed materially since the most recent source date?",
    gap: "The rubric criteria are supported. A source may have become outdated.",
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
  const inUncertaintyBand = result.worthwhileProbability > 0.3 && result.worthwhileProbability < 0.7;
  const conflicts = result.worthwhileProbability >= 0.7 && result.choice === noMoreResearch?.id;
  const suggestedChoice = result.worthwhileProbability <= 0.3 && noMoreResearch ? noMoreResearch.id : result.choice;
  const suggestionProbability = result.probabilities[suggestedChoice];
  const suggestionRanked = [...probabilities].sort((a, b) => b - a);
  return {
    ...result, choice: suggestedChoice,
    options,
    questionVersion,
    timestamp: new Date().toISOString(),
    unresolved: inUncertaintyBand || conflicts || (result.worthwhileProbability >= 0.7 &&
      (suggestionProbability < 0.5 || suggestionProbability - (suggestionRanked[1] ?? 0) < 0.15)),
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
