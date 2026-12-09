import seed from "../../crm/demo.json" with { type: "json" };
import { type CompanyDetail, type Workspace } from "../models.ts";
import { type GradingOutput, type JevResult, type ResearchOutput } from "./agents/types.ts";
import { buildImport } from "./validation.ts";

const { run, candidates, leads } = buildImport(seed);

export const demoCompanies: CompanyDetail[] = candidates.map((candidate, index) => {
  const id = index + 1;
  const date = `${run.capture_date}T12:00:00Z`;
  return {
    id,
    name: candidate.name,
    domain: candidate.domain,
    stage: "New",
    owner: "",
    next_action: "",
    relationship_notes: "",
    intro_path: "",
    history: [{ id, from_stage: null, to_stage: "New", changed_at: date }],
    evidence: [{ ...candidate, id, run_id: run.run_id, capture_date: run.capture_date, rubric_version: run.rubric_version }],
    workflows: index === 0 ? [{
      id: "synthetic-demo",
      created_at: date,
      decisions: [],
      attempts: [
        { id: "demo-research", run_id: "synthetic-demo", stage: "research", status: "succeeded", version: "sourcing-research-v1",
          error: null, started_at: date, finished_at: date,
          result: {
            model: "Synthetic sample", date: run.capture_date,
            claims: [{ text: "Fieldnote describes a vision-guided robotics cell for short manufacturing runs.",
              sourceIds: ["1:fieldnote"], uncertainty: "The synthetic product page gives no deployment dates." }],
            openQuestions: ["Who leads product deployment?"],
          } satisfies ResearchOutput },
        { id: "demo-grade", run_id: "synthetic-demo", stage: "grading", status: "succeeded", version: "sourcing-grading-v1",
          error: null, started_at: date, finished_at: date,
          result: { model: "Synthetic sample", criteria: Object.entries(candidate.criteria_json).map(([id, entry]) => ({
            id, score: entry.points as 0 | 1 | 2 | "unknown",
            rationale: entry.reason ?? "Team experience is unverified.",
            sourceIds: (entry.source_ids ?? []).map((source) => `1:${source}`),
            verificationQuestion: entry.verification_question ?? null,
          })) } satisfies GradingOutput },
        { id: "demo-jev", run_id: "synthetic-demo", stage: "jev", status: "succeeded", version: "sourcing-follow-up-v2",
          error: null, started_at: date, finished_at: date,
          result: {
            model: "Synthetic sample", choice: "verify_team_evidence", questionVersion: "sourcing-follow-up-v2", worthwhileProbability: 0.91,
            timestamp: date, unresolved: false, probabilities: { verify_team_evidence: 0.81, no_additional_research: 0.19 },
            options: [{ id: "verify_team_evidence", question: "Who leads product deployment?", gap: "Team experience is unverified." },
              { id: "no_additional_research", question: "No additional research", gap: "Use the existing evidence." }],
          } satisfies JevResult },
      ],
    }] : [],
  };
});

export const demoWorkspace: Workspace = {
  companies: demoCompanies.map(({ evidence: _evidence, history: _history, workflows: _workflows, ...company }) => company),
  runs: [run],
  pending: leads.map(({ name, reason }, index) => ({ id: index + 1, name, reason, run_id: run.run_id, capture_date: run.capture_date })),
};
