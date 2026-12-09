import seed from "../../crm/demo.json";
import { type CompanyDetail, type Workspace } from "../models";
import { buildImport } from "./validation";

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
    workflows: [],
  };
});

export const demoWorkspace: Workspace = {
  companies: demoCompanies.map(({ evidence: _evidence, history: _history, workflows: _workflows, ...company }) => company),
  runs: [run],
  pending: leads.map(({ name, reason }, index) => ({ id: index + 1, name, reason, run_id: run.run_id, capture_date: run.capture_date })),
};
