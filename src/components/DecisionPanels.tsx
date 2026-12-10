import { useState, type FormEvent } from "react";
import { type Send } from "../client";
import { followUpThresholds, questionVersion, type CompanyDetail, type PublicWorkflow, type SourceLink } from "../models";
import { type GradingOutput, type JevResult, type ResearchOutput } from "../server/agents/types";
import { CitationLinks } from "./CitationLinks";

function WorkflowPanels({ workflow, links: importedLinks, demo, send, reload }: {
  workflow: PublicWorkflow; links: (SourceLink & { date: string })[]; demo: boolean; send: Send; reload: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const research = workflow.attempts.find(({ stage, status }) => stage === "research" && status === "succeeded");
  const grading = workflow.attempts.find(({ stage, status }) => stage === "grading" && status === "succeeded");
  const jev = workflow.attempts.filter(({ stage }) => stage === "jev").at(-1);
  const report = research?.result as ResearchOutput | undefined;
  const links = [...importedLinks, ...(report?.collection?.sources ?? [])];
  const collected = report?.collection;
  const grades = grading?.result as GradingOutput | undefined;
  const selection = jev?.result as JevResult | undefined;
  const selected = selection?.options.find(({ id }) => id === selection.choice);
  const recommendation = selection?.unresolved ? "Follow-up unresolved" : selected?.id === "no_additional_research"
    ? "No further research recommended" : "Recommended next step";
  const latest = workflow.attempts.at(-1);
  const lastDecision = workflow.decisions.at(-1);
  const retryable = latest?.status === "failed" || latest?.status === "unresolved" ||
    latest?.status === "running" || !jev;

  async function perform(path: string, data?: unknown) {
    setBusy(true);
    setError("");
    try { await send(path, "POST", data); await reload(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  function edit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform(`/api/next-steps/${workflow.id}`, { action: "edit", text: new FormData(event.currentTarget).get("text") });
  }

  return <details open><summary>Review run · {workflow.created_at.slice(0, 10)}</summary>
    <section className="decision-section" aria-label="Research report">
      <h3>Research report</h3>
      {report ? <>
        <small>{report.date} · {report.model} · {research?.version}</small>
        {collected?.status === "complete" && <p>{collected.sources.length
          ? `NSF award records matched by recipient name: ${collected.sources.length}`
          : "No matching NSF award records in the search results."}</p>}
        {collected?.status === "unavailable" && <p>NSF lookup was unavailable. Review used imported evidence.</p>}
        <ul>{report.claims.map((claim, index) => <li key={index}>{claim.text}
          <CitationLinks links={links} refs={claim.sourceIds} />
          <small>{claim.uncertainty}</small>
          <small>Evidence captured {Array.from(new Set(links.filter(({ id }) => claim.sourceIds.includes(id)).map(({ date }) => date))).join(", ")}</small>
        </li>)}</ul>
        {report.openQuestions.length > 0 && <><h3>Open questions</h3><ul>
          {report.openQuestions.map((question, index) => <li key={index}>{question}</li>)}
        </ul></>}
        {collected && collected.sources.length > 0 && <details>
          <summary>NSF award sources</summary>
          <ul>{collected.sources.map((source) => <li key={source.id}>
            <a href={source.url} target="_blank" rel="noreferrer">{source.title ?? source.id}</a>
            <small>Captured {source.date}</small>
          </li>)}</ul>
        </details>}
      </> : <p>Research report pending.</p>}
    </section>
    <section className="decision-section" aria-label="Independent grades">
      <h3>Independent grades</h3>
      {grades ? <><small>{grades.model} · {grading?.version}</small>
      <p>{grades.criteria.filter(({ score }) => score === "unknown").length} of {grades.criteria.length} criteria have insufficient evidence.</p><dl>{grades.criteria.map((criterion) => <div key={criterion.id}>
        <dt>{criterion.id.replaceAll("_", " ")} · {criterion.score === "unknown" ? "Unknown" : `${criterion.score} / 2`}</dt>
        <dd>{criterion.rationale} <CitationLinks links={links} refs={criterion.sourceIds} />
          {criterion.verificationQuestion && <small>{criterion.verificationQuestion}</small>}</dd>
      </div>)}</dl></> : <p>Independent grading pending.</p>}
    </section>
    <section className="decision-section" aria-label="Jev follow-up">
      <h3>Jev follow-up</h3>
      {selection ? <>
        <div className="jev-result" data-unresolved={selection.unresolved}>
          <div>
            <p className="jev-decision">{recommendation}</p>
            {selection.unresolved ? <p>Jev didn’t identify a clear next step.</p> : selected?.id !== "no_additional_research" && <p>{selected?.question}</p>}
          </div>
          <p className="jev-worthwhile">
            <strong>{Math.round(selection.worthwhileProbability * 100)}%</strong>
            <span>Chance that further research is worthwhile</span>
          </p>
        </div>
        <small>{selection.model} · {selection.questionVersion} · {selection.timestamp.slice(0, 10)}</small>
        <details className="jev-options">
          <summary>Follow-up options and scores</summary>
          <ul>{selection.options.map((option) => <li key={option.id}>
            {option.question} · {Math.round((selection.probabilities[option.id] ?? 0) * 100)}%
            <small>{option.gap}</small>
          </li>)}</ul>
        </details>
        {selection.questionVersion === questionVersion && <details><summary>How the recommendation is chosen</summary>
          <p>At {followUpThresholds.stop * 100}% or below, the CRM suggests stopping. Above {followUpThresholds.investigateAbove * 100}%, it suggests a follow-up if the option has at least {followUpThresholds.choiceConfidence * 100}% probability and leads the next option by {followUpThresholds.choiceMargin * 100} percentage points or more. Other results remain unresolved.</p>
        </details>}
      </> : <p>{jev?.status === "unresolved" ? "Jev could not resolve the follow-up." : "Jev follow-up pending."}</p>}
      {lastDecision && <p>Reviewer {lastDecision.action === "accept" ? "accepted" : lastDecision.action === "edit" ? "edited" : "dismissed"}
        {lastDecision.text ? ` · ${lastDecision.text}` : ""} <small>{lastDecision.operator} · {lastDecision.created_at.slice(0, 10)}</small></p>}
      {!demo && jev && jev.status !== "running" && <>
        <div className="filters">
          {jev.status === "succeeded" && selected?.id !== "no_additional_research" &&
            <button disabled={busy} onClick={() => void perform(`/api/next-steps/${workflow.id}`, { action: "accept" })}>Accept follow-up</button>}
          <button type="button" className="secondary" disabled={busy}
            onClick={() => void perform(`/api/next-steps/${workflow.id}`, { action: "dismiss" })}>Dismiss</button>
        </div>
        <form className="filters" onSubmit={edit}>
          <label>Follow-up question<input name="text" defaultValue={selected?.id === "no_additional_research" ? "" : selected?.question} required /></label>
          <button className="secondary" disabled={busy}>Save follow-up</button>
        </form>
      </>}
    </section>
    {workflow.attempts.some(({ error }) => error) && <details>
      <summary>Attempt history</summary>
      <ul>{workflow.attempts.map((item) => <li key={item.id}>{item.stage} · {item.status} · {item.started_at}
        {item.error && <small>{item.error}</small>}
      </li>)}</ul>
    </details>}
    {!demo && retryable && <button className="secondary" disabled={busy}
      onClick={() => void perform(`/api/agent-runs/${workflow.id}/retry`)}>Retry review</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </details>;
}

export function DecisionPanels({ company, demo, send, reload }: { company: CompanyDetail; demo: boolean; send: Send; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const links = company.evidence.flatMap((item) => item.source_links_json.map((link) => ({ ...link, id: `${item.id}:${link.id}`, date: item.capture_date })));
  async function start() {
    setBusy(true);
    setError("");
    try { await send(`/api/companies/${company.id}/research`, "POST"); await reload(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel">
    <div className="section-heading"><h2>Independent review</h2>
      {!demo && <button disabled={busy} onClick={() => void start()}>{busy ? "Running review…" : "Start research"}</button>}
    </div>
    {demo && company.workflows.length > 0 && <p>Synthetic sample results for research, grading, and follow-up.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {!company.workflows.length && <p>No independent review runs yet.</p>}
    {company.workflows.map((workflow) => <WorkflowPanels key={workflow.id} workflow={workflow} links={links}
      demo={demo} send={send} reload={reload} />)}
  </section>;
}
