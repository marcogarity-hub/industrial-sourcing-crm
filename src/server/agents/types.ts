import { z } from "zod";

export const researchVersion = "sourcing-research-v1";
export const gradingVersion = "sourcing-grading-v1";
export const questionVersion = "sourcing-follow-up-v2";

const message = z.string().trim().min(1).max(3000);
const sourceIds = z.array(message).max(25);
export const researchOutput = z.strictObject({
  date: z.iso.date(),
  model: message,
  claims: z.array(z.strictObject({
    text: message, sourceIds: sourceIds.min(1), uncertainty: message,
  })).max(30),
  openQuestions: z.array(message).max(20),
});
export const gradingOutput = z.strictObject({
  model: message,
  criteria: z.array(z.strictObject({
    id: message, score: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal("unknown")]),
    rationale: message, sourceIds, verificationQuestion: message.nullable(),
  })).max(20),
});
export const jevOutput = z.strictObject({
  model: message, choice: message, probabilities: z.record(z.string(), z.number().min(0).max(1)),
  worthwhileProbability: z.number().min(0).max(1),
});

export type ResearchOutput = z.infer<typeof researchOutput>;
export type GradingOutput = z.infer<typeof gradingOutput>;
export type JevOutput = z.infer<typeof jevOutput>;
export type ApprovedSource = { id: string; url: string; date: string; facts: { field: string; value: unknown }[] };
export type ResearchInput = {
  name: string; domain: string | null; date: string; scope: string; sources: ApprovedSource[];
};
export type Rubric = { id: string; description: string }[];
export type GradingInput = { sources: ApprovedSource[]; rubric: Rubric; rubricVersion: string; targetRegion: string };
export type FollowUp = { id: string; question: string; gap: string };
export type JevInput = { research: ResearchOutput; grading: GradingOutput; sources: ApprovedSource[]; options: FollowUp[] };
export type JevResult = JevOutput & { questionVersion: string; options: FollowUp[]; timestamp: string; unresolved: boolean };
export interface ResearchProvider { research(input: ResearchInput): Promise<ResearchOutput> }
export interface GradingProvider { grade(input: GradingInput): Promise<GradingOutput> }
export interface JevProvider { chooseNext(input: JevInput): Promise<JevOutput> }
export type Providers = { research: ResearchProvider; grading: GradingProvider; jev: JevProvider };
