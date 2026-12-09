import { type CompanyDetail, type SourceLink } from "../models.ts";
import { type GradingOutput, type JevResult, type ResearchOutput } from "./agents/types.ts";
import { citationUrl } from "./validation.ts";

function escapeMarkdown(value: unknown) {
  return String(value ?? "Unknown")
    .replace(/[\r\n\u2028\u2029]+/g, " ")
    .replace(/[&<>]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character]!)
    .replace(/[\\`*_{}\[\]()#+.!|~-]/g, "\\$&");
}

function links(sources: SourceLink[], ids?: string[] | null) {
  return (ids ?? []).flatMap((id) => {
    const source = sources.find((item) => item.id === id);
    if (!source || !citationUrl.safeParse(source.url).success) return [];
    const url = new URL(source.url).href.replace(/[<>]/g, (character) => encodeURIComponent(character));
    return ` [${escapeMarkdown(id)}](<${url}>)`;
  }).join("");
}

export function renderCompanyBrief(company: CompanyDetail) {
  const lines = [`# ${escapeMarkdown(company.name)}`, "", "## Company profile", "",
    `- Domain: ${escapeMarkdown(company.domain)}`, `- Stage: ${escapeMarkdown(company.stage)}`, ""];
  const latest = company.evidence[0];
  if (latest) {
    lines.push("## Imported evidence", "", `Captured ${escapeMarkdown(latest.capture_date)}.`, "");
    for (const [field, fact] of Object.entries(latest.facts_json)) {
      const value = fact.source_ids?.length ? (typeof fact.value === "object" && fact.value !== null ? JSON.stringify(fact.value) : fact.value) : "Unknown";
      lines.push(`- ${escapeMarkdown(field)}: ${escapeMarkdown(value)}${links(latest.source_links_json, fact.source_ids)}`);
    }
    lines.push("");
  }
  const workflow = company.workflows[0];
  const sources = company.evidence.flatMap((item) => item.source_links_json.map((source) => ({ ...source, id: `${item.id}:${source.id}` })));
  const reported = workflow?.attempts.find(({ stage, status }) => stage === "research" && status === "succeeded");
  const graded = workflow?.attempts.find(({ stage, status }) => stage === "grading" && status === "succeeded");
  const chosen = workflow?.attempts.filter(({ stage }) => stage === "jev").at(-1);
  const research = reported?.result as ResearchOutput | undefined;
  const grading = graded?.result as GradingOutput | undefined;
  const jev = chosen?.result as JevResult | null;
  lines.push("## Research", "");
  if (research) {
    lines.push(`Report date: ${escapeMarkdown(research.date)}. Model: ${escapeMarkdown(research.model)}.`, "");
    for (const claim of research.claims) {
      lines.push(`- ${escapeMarkdown(claim.text)}${links(sources, claim.sourceIds)} — ${escapeMarkdown(claim.uncertainty)}`);
    }
    for (const question of research.openQuestions) lines.push(`- Open question: ${escapeMarkdown(question)}`);
  } else lines.push("No completed research report.");
  lines.push("", "## Independent grading", "");
  if (grading) {
    for (const item of grading.criteria) {
      const question = item.verificationQuestion ? ` Follow-up: ${escapeMarkdown(item.verificationQuestion)}` : "";
      lines.push(`- ${escapeMarkdown(item.id)}: ${escapeMarkdown(item.score)} — ${escapeMarkdown(item.rationale)}${links(sources, item.sourceIds)}${question}`);
    }
  } else lines.push("No completed independent grade.");
  lines.push("", "## Jev follow-up", "");
  if (jev) {
    const selection = jev.options.find(({ id }) => id === jev.choice);
    lines.push(jev.unresolved ? "Unresolved." : escapeMarkdown(selection?.question), "");
    for (const option of jev.options) {
      lines.push(`- ${escapeMarkdown(option.question)} (${Math.round((jev.probabilities[option.id] ?? 0) * 100)}%) — ${escapeMarkdown(option.gap)}`);
    }
  } else lines.push(chosen?.status === "unresolved" ? "Unresolved." : "No completed follow-up.");
  lines.push("", "## Reviewer disposition", "");
  const review = workflow?.decisions.at(-1);
  lines.push(review ? `${escapeMarkdown(review.action)} by ${escapeMarkdown(review.operator)} on ${escapeMarkdown(review.created_at)}.` : "Awaiting review.");
  if (review?.text) lines.push("", escapeMarkdown(review.text));
  return lines.join("\n") + "\n";
}
