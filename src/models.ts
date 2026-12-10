export type SourceLink = { id: string; url: string };
export type ApolloContact = { id: string; name: string; title: string };

export const questionVersion = "sourcing-follow-up-v3";
export const followUpThresholds = {
  stop: 0.3,
  investigateAbove: 0.7,
  choiceConfidence: 0.5,
  choiceMargin: 0.15,
} as const;

export const stages = ["New", "Researching", "Ready for outreach", "Contacted", "Passed"] as const;
export type Stage = typeof stages[number];
export type Company = {
  id: number;
  name: string;
  domain: string | null;
  stage: Stage;
  owner: string;
  next_action: string;
  relationship_notes: string;
  intro_path: string;
};
export type Evidence = {
  id: number;
  run_id: string;
  capture_date: string;
  target_region?: string;
  rubric_version: string;
  facts_json: Record<string, { value: unknown; source_ids?: string[] | null }>;
  criteria_json: Record<string, { points: number | "unknown"; reason?: string | null; verification_question?: string | null; source_ids?: string[] | null }>;
  total: number | null;
  assessed: number | null;
  source_links_json: SourceLink[];
};
export type SourcingRun = {
  run_id: string;
  capture_date: string;
  target_region: string;
  rubric_version: string;
  themes_json: string[];
  counts_json: Record<string, number>;
  company_ids?: number[];
  coverage_json: { source: string; status: string; count?: number | null; reason?: string | null }[];
  validated_provider_coverage_json: { source: string; status: string; checks?: number | null; reason?: string | null }[];
};
export type Pending = { id: number; name: string; reason: string; run_id: string; capture_date: string };
export type Workspace = { companies: Company[]; runs: SourcingRun[]; pending: Pending[] };
export type AttemptStage = "research" | "grading" | "jev";
export type AttemptStatus = "running" | "succeeded" | "failed" | "unresolved";
export type Attempt = {
  id: string;
  run_id: string;
  stage: AttemptStage;
  status: AttemptStatus;
  result: unknown;
  version: string;
  error: string | null;
  started_at: string;
  finished_at: string | null;
};
export type Disposition = "accept" | "edit" | "dismiss";
export type Decision = { id: string; action: Disposition; text: string; operator: string; created_at: string };
export type PublicWorkflow = { id: string; created_at: string; attempts: Attempt[]; decisions: Decision[] };
export type CompanyDetail = Company & {
  evidence: Evidence[];
  history: { id: number; from_stage: Stage | null; to_stage: Stage; changed_at: string }[];
  workflows: PublicWorkflow[];
};
