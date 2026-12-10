import { type SupabaseClient } from "@supabase/supabase-js";
import { type Attempt, type AttemptStage, type AttemptStatus, type Company, type CompanyDetail, type Decision, type Disposition, type Evidence, type Workspace } from "../models.ts";
import { type SourceCollection } from "./agents/types.ts";
import { type CompanyPatch, type ImportBundle, normalizeDomain } from "./validation.ts";

export type ImportResult = { added: number; updated: number; already_imported: number; held: number };
export type EvidenceSnapshot = {
  company: Pick<Company, "name" | "domain">;
  evidence: Evidence[];
  collection?: SourceCollection;
};
export type WorkflowRow = {
  id: string; company_id: number; evidence_snapshot: EvidenceSnapshot; created_at: string;
};
export type WorkflowRecord = WorkflowRow & { attempts: (Attempt & { input: unknown })[] };
export type Rpc = <Result>(name: string, args?: Record<string, unknown>) => Promise<Result>;
export class RepositoryError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

export function createRepositories(client: SupabaseClient) {
  return repositoriesFromRpc(async (name, args) => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw new RepositoryError(error.message, error.code);
    return data;
  });
}

export function repositoriesFromRpc(rpc: Rpc) {
  return {
    runs: {
      workspace: () => rpc<Workspace>("crm_list"),
      legacySnapshot: () => rpc<Record<string, Record<string, unknown>[]>>("crm_legacy_snapshot"),
      import: (bundle: ImportBundle) => rpc<ImportResult>("crm_import", { bundle }),
      migrate: (bundle: unknown) => rpc<Record<string, { inserted: number; matched: number }>>("crm_migrate", { bundle }),
    },
    companies: {
      get: (company: number) => rpc<CompanyDetail | null>("crm_company", { company }),
      edit: (company: number, patch: CompanyPatch) => rpc<Company>("crm_edit_company", { company, patch }),
    },
    pending: {
      async resolve(lead_id: number, target: number | null) {
        const domain = await rpc<{ value: string; source_ids?: string[] } | null>("crm_pending_domain", { lead_id });
        const verified_hostname = domain?.source_ids?.length && domain.value ? normalizeDomain(domain.value) : null;
        return rpc<number>("crm_resolve_pending", { lead_id, target, verified_hostname });
      },
    },
    agentRuns: {
      start: (company: number, snapshot: EvidenceSnapshot) => rpc<WorkflowRow>("crm_create_workflow", { company, snapshot }),
      get: (workflow: string) => rpc<WorkflowRecord | null>("crm_workflow", { workflow }),
      begin: (workflow: string, step: AttemptStage, attempt_input: unknown, prompt_version: string) =>
        rpc<Attempt>("crm_begin_attempt", { workflow, step, attempt_input, prompt_version }),
      finish: (attempt: string, outcome: Exclude<AttemptStatus, "running">, output: unknown, fail_reason: string | null) =>
        rpc<Attempt>("crm_finish_attempt", { attempt, outcome, output, fail_reason }),
    },
    nextSteps: {
      record: (workflow: string, disposition: Disposition, next_action_text: string, operator_name: string) =>
        rpc<Decision>("crm_record_next_step", { workflow, disposition, next_action_text, operator_name }),
    },
  };
}

export type CrmRepositories = ReturnType<typeof createRepositories>;
