import { type ApolloContact, type CompanyDetail, type SourceLink } from "../models.ts";
import { additionalApolloContacts, distinctSources, factText, fieldLabel, overviewSections, overviewSources, snapshotFacts, sourcedContactChannels, sourcedLeadership, sourceLabel } from "../dossier.ts";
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

function sourceList(sources: SourceLink[]) {
  return sources.filter(({ url }) => citationUrl.safeParse(url).success).map(({ id, url }) => {
    const label = sourceLabel(id);
    return `-${links([{ id: label, url }], [label])}`;
  });
}

export function renderCompanyBrief(company: CompanyDetail, apolloContacts?: ApolloContact[]) {
  const lines = [`# ${escapeMarkdown(company.name)}`, "", `- Website domain: ${escapeMarkdown(company.domain)}`,
    `- Pipeline stage: ${escapeMarkdown(company.stage)}`, "", "## Evidence at a glance", ""];
  const latest = company.evidence[0];
  const sourceCount = new Set(company.evidence.flatMap(({ source_links_json }) => source_links_json.map(({ url }) => url))).size;
  if (latest) {
    const criteria = Object.values(latest.criteria_json);
    const assessed = criteria.filter(({ points }) => typeof points === "number").length;
    lines.push(`- Imported fit score: ${assessed && latest.total != null ? `${latest.total} / ${assessed * 2} points` : "Not scored"}`);
    if (criteria.length) lines.push(`- Coverage: ${assessed} of ${criteria.length} criteria scored · ${criteria.length * 2} points across the full rubric`);
    lines.push(`- Latest evidence: ${escapeMarkdown(latest.capture_date)} · ${escapeMarkdown(latest.rubric_version)}`);
  }
  lines.push(`- Distinct cited pages: ${sourceCount}`, "", "## Company overview", "");
  const overview = overviewSections(company.evidence);
  const factLine = ({ name, fact, snapshot }: ReturnType<typeof snapshotFacts>[number], showSources = false) =>
    `- **${escapeMarkdown(fieldLabel(name))}**: ${escapeMarkdown(factText(name, fact.value))}${showSources ? links(snapshot.source_links_json, fact.source_ids) : ""}` +
    (fact.value != null && !fact.source_ids?.length ? " · No source cited" : "");
  if (!overview.length) lines.push("No company facts have been imported yet.", "");
  for (const { title, facts } of overview) {
    lines.push(`### ${title}`, "");
    for (const entry of facts) lines.push(factLine(entry) + (entry.snapshot.capture_date !== latest?.capture_date ? ` · Captured ${entry.snapshot.capture_date}` : ""));
    lines.push("");
  }
  const overviewReferences = overviewSources(overview);
  if (overviewReferences.length) lines.push("### Company overview sources", "");
  for (const { title, sources } of overviewReferences) lines.push(`**${title}**`, "", ...sourceList(sources), "");

  if (company.evidence.length) lines.push("## Source history and imported scores", "");
  for (const [index, snapshot] of company.evidence.entries()) {
    lines.push(`### ${escapeMarkdown(snapshot.capture_date)} · ${escapeMarkdown(snapshot.run_id)}`, "", `Rubric: ${escapeMarkdown(snapshot.rubric_version)}`, "");
    if (index > 0) lines.push(...snapshotFacts(snapshot).filter(({ name }) => name !== "contact_channels").map((fact) => factLine(fact, true)), "");
    for (const [id, criterion] of Object.entries(snapshot.criteria_json)) {
      const points = typeof criterion.points === "number" ? `${criterion.points} / 2` : "Unknown";
      lines.push(`- **${escapeMarkdown(fieldLabel(id))} · ${points}**${criterion.reason ? ` — ${escapeMarkdown(criterion.reason)}` : ""}${links(snapshot.source_links_json, criterion.source_ids)}`);
      if (criterion.verification_question) lines.push(`  - Verify: ${escapeMarkdown(criterion.verification_question)}`);
    }
    lines.push("");
  }

  const leadership = sourcedLeadership(company.evidence);
  const channels = sourcedContactChannels(company.evidence);
  const contactSources = distinctSources([...leadership, ...channels].flatMap(({ sources }) => sources));
  const otherContacts = additionalApolloContacts(apolloContacts ?? [], leadership);
  const channelLink = ({ label, url }: (typeof channels)[number]) =>
    `[${escapeMarkdown(label)}](<${new URL(url).href.replace(/[<>]/g, (character) => encodeURIComponent(character))}>)`;
  if (leadership.length || channels.length || apolloContacts) {
    lines.push("## Company contacts", "");
    for (const person of leadership) {
      lines.push(`- **${escapeMarkdown(person.name)}** · ${escapeMarkdown(person.title)}`);
      for (const channel of channels.filter(({ person: name }) => name === person.name)) lines.push(`  - ${channelLink(channel)}`);
    }
    for (const channel of channels.filter(({ person }) => !person)) lines.push(`- ${channelLink(channel)}`);
    for (const person of otherContacts) lines.push(`- **${escapeMarkdown(person.name)}** · ${escapeMarkdown(person.title)} · Apollo search`);
    if (apolloContacts) lines.push("", `Apollo matches: ${apolloContacts.length}`);
    if (contactSources.length) lines.push("", "### Contact sources", "", ...sourceList(contactSources));
    lines.push("");
  }
  lines.push("## Relationship", "", `- Owner: ${escapeMarkdown(company.owner || "Unassigned")}`,
    `- Next action: ${escapeMarkdown(company.next_action || "None recorded")}`);
  if (company.intro_path) lines.push(`- Intro path: ${escapeMarkdown(company.intro_path)}`);
  if (company.relationship_notes) lines.push(`- Notes: ${escapeMarkdown(company.relationship_notes)}`);
  lines.push("", "## Stage history", "");
  for (const event of company.history) lines.push(`- ${escapeMarkdown(event.changed_at.slice(0, 10))} · ${event.from_stage ? `${escapeMarkdown(event.from_stage)} → ` : ""}${escapeMarkdown(event.to_stage)}`);
  if (!company.workflows.length) return [...lines, "", "## Independent review", "", "No independent review runs yet.", ""].join("\n");

  const sources = company.evidence.flatMap((item) => item.source_links_json.map((source) => ({ ...source, id: `${item.id}:${source.id}` })));
  for (const workflow of company.workflows) appendReview(lines, workflow, sources);
  return lines.join("\n") + "\n";
}

function appendReview(lines: string[], workflow: CompanyDetail["workflows"][number], importedSources: SourceLink[]) {
  lines.push("", `## Independent review · ${escapeMarkdown(workflow.created_at.slice(0, 10))}`, "");
  const reported = workflow?.attempts.find(({ stage, status }) => stage === "research" && status === "succeeded");
  const graded = workflow?.attempts.find(({ stage, status }) => stage === "grading" && status === "succeeded");
  const chosen = workflow?.attempts.filter(({ stage }) => stage === "jev").at(-1);
  const research = reported?.result as ResearchOutput | undefined;
  const sources = [...importedSources, ...(research?.collection?.sources ?? [])];
  const grading = graded?.result as GradingOutput | undefined;
  const jev = chosen?.result as JevResult | null;
  lines.push("### Research report", "");
  if (research) {
    lines.push(`Report date: ${escapeMarkdown(research.date)}. Model: ${escapeMarkdown(research.model)}.`, "");
    for (const claim of research.claims) {
      lines.push(`- ${escapeMarkdown(claim.text)}${links(sources, claim.sourceIds)} — ${escapeMarkdown(claim.uncertainty)}`);
    }
    for (const question of research.openQuestions) lines.push(`- Open question: ${escapeMarkdown(question)}`);
    const collection = research.collection;
    if (collection?.status === "unavailable") lines.push("", "NSF lookup was unavailable. Review used imported evidence.");
    if (collection?.status === "complete") {
      lines.push("", "#### NSF award search", "");
      if (!collection.sources.length) lines.push("No matching NSF award records in the search results.");
      for (const source of collection.sources) {
        const label = source.title ?? sourceLabel(source.id);
        lines.push(`-${links([{ id: label, url: source.url }], [label])} · Captured ${escapeMarkdown(source.date)}`);
      }
    }
  } else lines.push("No completed research report.");
  lines.push("", "### Independent grading", "");
  if (grading) {
    lines.push(`${grading.criteria.filter(({ score }) => score === "unknown").length} of ${grading.criteria.length} criteria have insufficient evidence.`, "");
    for (const item of grading.criteria) {
      const question = item.verificationQuestion ? ` Follow-up: ${escapeMarkdown(item.verificationQuestion)}` : "";
      const score = item.score === "unknown" ? "Unknown" : `${item.score} / 2`;
      lines.push(`- **${escapeMarkdown(fieldLabel(item.id))} · ${score}** — ${escapeMarkdown(item.rationale)}${links(sources, item.sourceIds)}${question}`);
    }
  } else lines.push("No completed independent grade.");
  lines.push("", "### Jev follow-up", "");
  if (jev) {
    const selection = jev.options.find(({ id }) => id === jev.choice);
    lines.push(jev.unresolved ? "**Follow-up unresolved**" : selection?.id === "no_additional_research" ? "**No further research recommended**" : `**Recommended next step** · ${escapeMarkdown(selection?.question)}`, "",
      `**${Math.round(jev.worthwhileProbability * 100)}%** chance that further research is worthwhile`, "",
      `${escapeMarkdown(jev.model)} · ${escapeMarkdown(jev.questionVersion)} · ${escapeMarkdown(jev.timestamp.slice(0, 10))}`, "");
    for (const option of jev.options) {
      lines.push(`- ${escapeMarkdown(option.question)} (${Math.round((jev.probabilities[option.id] ?? 0) * 100)}%) — ${escapeMarkdown(option.gap)}`);
    }
  } else lines.push(chosen?.status === "unresolved" ? "Unresolved." : "No completed follow-up.");
  lines.push("", "### Reviewer disposition", "");
  const review = workflow?.decisions.at(-1);
  lines.push(review ? `${escapeMarkdown(review.action)} by ${escapeMarkdown(review.operator)} on ${escapeMarkdown(review.created_at)}.` : "Awaiting review.");
  if (review?.text) lines.push("", escapeMarkdown(review.text));
}
