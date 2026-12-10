import { type AttemptStage, type Evidence } from "../../models.ts";
import { type CrmRepositories, RepositoryError, type WorkflowRecord } from "../repositories.ts";
import { citationUrl } from "../validation.ts";
import { followUpOptions, validatedChoice } from "./jev.ts";
import {
  type ApprovedSource, type Providers, type ResearchInput, type GradingInput, type JevInput, type Rubric,
  researchOutput, gradingOutput, researchVersion, gradingVersion, questionVersion,
} from "./types.ts";

const industrialRubric: Rubric = [
  { id: "sector", description: "Industrial sector fit" },
  { id: "stage", description: "Early-stage company fit" },
  { id: "region", description: "Presence in the target region" },
  { id: "size", description: "Company size appropriate for its stage" },
  { id: "team", description: "Relevant professional team experience" },
  { id: "progress", description: "MVP or commercialization progress" },
];

function approvedSources(evidence: Evidence[]): ApprovedSource[] {
  return evidence.flatMap((item) => item.source_links_json.map((link) => ({
    id: `${item.id}:${link.id}`,
    url: citationUrl.parse(link.url),
    date: item.capture_date,
    facts: Object.entries(item.facts_json).flatMap(([field, value]) =>
      field !== "contact_channels" && value.source_ids?.includes(link.id) && value.value !== null ? [{ field, value: value.value }] : []),
  })));
}

function rubricFor(evidence: Evidence[]): Rubric {
  const latest = evidence[0];
  if (!latest || latest.rubric_version === "industrial-v1") return industrialRubric;
  const keys = Object.keys(latest.criteria_json);
  return keys.length ? keys.map((id) => ({ id, description: id.replaceAll("_", " ") })) : industrialRubric;
}

function validateCitations(ids: string[], sources: ApprovedSource[], needsFacts = false) {
  if (new Set(ids).size !== ids.length || ids.some((id) => !sources.some((source) => source.id === id && (!needsFacts || source.facts.length)))) {
    throw new Error("Provider returned an unapproved or unsupported citation.");
  }
}

async function requireWorkflow(id: string, repositories: CrmRepositories) {
  const workflow = await repositories.agentRuns.get(id);
  if (!workflow) throw new RepositoryError("Workflow not found.", "P0002");
  return workflow;
}

export async function runCompanyWorkflow(companyId: number, repositories: CrmRepositories, providers: Providers) {
  const company = await repositories.companies.get(companyId);
  if (!company) throw new RepositoryError("Company not found.", "P0002");
  const workflow = await repositories.agentRuns.start(companyId, {
    company: { name: company.name, domain: company.domain }, evidence: company.evidence,
  });
  return retryWorkflow(workflow.id, repositories, providers);
}

export async function retryWorkflow(id: string, repositories: CrmRepositories, providers: Providers): Promise<WorkflowRecord> {
  const workflow = await requireWorkflow(id, repositories);
  const { company, evidence } = workflow.evidence_snapshot;
  const sources = approvedSources(evidence);
  const date = workflow.created_at.slice(0, 10);
  const researchInput: ResearchInput = {
    ...company, date, scope: "Document current known company identity, product, deployment, and remaining sourcing questions.", sources,
  };
  const gradingInput: GradingInput = {
    sources: sources.filter((source) => source.facts.length > 0),
    rubric: rubricFor(evidence), rubricVersion: evidence[0]?.rubric_version ?? "industrial-v1",
    targetRegion: evidence[0]?.target_region ?? "United States",
  };

  async function attempt<Output>(
    stage: AttemptStage, input: unknown, version: string, execute: () => Promise<Output>,
    isUnresolved: (value: Output) => boolean = () => false,
  ): Promise<Output | null> {
    const existing = await repositories.agentRuns.begin(id, stage, input, version);
    if (existing.status === "succeeded") return existing.result as Output;
    let output: Output;
    try {
      output = await execute();
    } catch {
      await repositories.agentRuns.finish(existing.id, stage === "jev" ? "unresolved" : "failed", null,
        `${stage === "jev" ? "Jev" : stage} could not return validated output. Check the provider configuration and retry.`);
      return null;
    }
    await repositories.agentRuns.finish(existing.id, isUnresolved(output) ? "unresolved" : "succeeded", output, null);
    return output;
  }

  const research = await attempt("research", researchInput, researchVersion, async () => {
    const result = researchOutput.parse(await providers.research.research(researchInput));
    if (result.date !== date) throw new Error("Research report date does not match the run.");
    for (const claim of result.claims) validateCitations(claim.sourceIds, sources, true);
    return result;
  });
  if (!research) return requireWorkflow(id, repositories);

  const grading = await attempt("grading", gradingInput, gradingVersion, async () => {
    const result = gradingOutput.parse(await providers.grading.grade(gradingInput));
    const ids = new Set(result.criteria.map(({ id: criterion }) => criterion));
    if (result.criteria.length !== gradingInput.rubric.length || gradingInput.rubric.some((criterion) => !ids.has(criterion.id))) {
      throw new Error("Grader must return all rubric criteria exactly once.");
    }
    for (const criterion of result.criteria) {
      validateCitations(criterion.sourceIds, gradingInput.sources, true);
      if (criterion.score === "unknown" ? !criterion.verificationQuestion : !criterion.sourceIds.length) {
        throw new Error("Numeric grades require evidence and unknowns require a verification question.");
      }
    }
    return result;
  });
  if (!grading) return requireWorkflow(id, repositories);

  const citations = new Set([...research.claims, ...grading.criteria].flatMap((item) => item.sourceIds));
  const citedSources = sources.filter(({ id: sourceId }) => citations.has(sourceId));
  const jev: JevInput = {
    research, grading, sources: citedSources,
    options: followUpOptions(grading, gradingInput.rubric, citedSources),
  };
  await attempt("jev", jev, questionVersion, async () => validatedChoice(await providers.jev.chooseNext(jev), jev.options),
    (result) => result.unresolved);
  return requireWorkflow(id, repositories);
}
