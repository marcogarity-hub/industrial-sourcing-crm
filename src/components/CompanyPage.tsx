import { useState, type FormEvent } from "react";
import { type CompanyDetail, stages } from "../models";
import { type Send } from "../client";
import { CitationLinks } from "./CitationLinks";
import { DecisionPanels } from "./DecisionPanels";

function fieldLabel(key: string) {
  return key.replaceAll("_", " ").replace(/^./, (character) => character.toUpperCase());
}

export function CompanyPage({ company, demo, send, reload }: {
  company: CompanyDetail; demo: boolean; send: Send; reload: () => Promise<void>;
}) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await send(`/api/companies/${company.id}/stage`, "PATCH", Object.fromEntries(new FormData(event.currentTarget)));
      setMessage("Company saved.");
      await reload();
    } catch (failure) { setError((failure as Error).message); }
  }

  const latestEvidence = company.evidence[0];
  const criteria = Object.entries(latestEvidence?.criteria_json ?? {});
  const assessed = criteria.filter(([, { points }]) => typeof points === "number").length;
  const sourceCount = new Set(company.evidence.flatMap(({ source_links_json }) =>
    source_links_json.map(({ url }) => url))).size;

  return <>
    <a href={demo ? "/demo" : "/"}>← Company pipeline</a>
    <div className="page-heading"><div><h1>{company.name}</h1><p>{company.domain ?? "Domain unverified"} · {company.stage}{demo && " · Synthetic demo"}</p></div>
      {!demo && <a className="button secondary" href={`/api/companies/${company.id}/brief`}>Download brief</a>}</div>
    <section className="panel dossier-summary" aria-label="Company evidence summary">
      <h2>Evidence at a glance</h2>
      <dl className="dossier-metrics">
        <div><dt>Imported fit score</dt><dd>{latestEvidence?.total == null || !assessed ? "Not scored" : `${latestEvidence.total} / ${assessed * 2} points`}
          {criteria.length > 0 && <small>{assessed} of {criteria.length} criteria scored · {criteria.length * 2} points across the full rubric</small>}</dd></div>
        <div><dt>Sources</dt><dd>{sourceCount}<small>distinct cited page{sourceCount === 1 ? "" : "s"} across imports</small></dd></div>
        <div><dt>Latest evidence</dt><dd>{latestEvidence?.capture_date ?? "No evidence yet"}
          {latestEvidence && <small>{latestEvidence.rubric_version}</small>}</dd></div>
      </dl>
      {criteria.length > 0 && <ul className="dossier-criteria" aria-label="Latest imported criterion scores">
        {criteria.map(([id, { points }]) => <li key={id}>{fieldLabel(id)} <strong>{typeof points === "number" ? `${points} / 2` : "Unknown"}</strong></li>)}
      </ul>}
    </section>
    <div className="columns dossier-layout">
      <div className="dossier-main"><section className="panel dossier-evidence"><h2>Imported evidence</h2>
        {company.evidence.map((item) => <details key={item.id} open>
          <summary>{item.capture_date} · {item.source_links_json.length} cited {item.source_links_json.length === 1 ? "source" : "sources"}</summary>
          <p className="evidence-run">Import {item.run_id}{item.target_region && ` · ${item.target_region}`}</p>
          <dl>{Object.entries(item.facts_json).map(([name, value]) => <div key={name}>
            <dt>{fieldLabel(name)}</dt><dd>{value.value == null ? "Unknown" : typeof value.value === "string" ? value.value : JSON.stringify(value.value)}
              <CitationLinks links={item.source_links_json} refs={value.source_ids} />
              {value.value != null && !value.source_ids?.length && <small>No source cited</small>}</dd>
          </div>)}</dl>
          <h3>Imported rubric · {item.rubric_version}</h3>
          <ul>{Object.entries(item.criteria_json).map(([key, criterion]) => <li key={key}>
            <strong>{fieldLabel(key)} · {typeof criterion.points === "number" ? `${criterion.points} / 2` : "Unknown"}</strong>
            {criterion.reason && <span> {criterion.reason}</span>}
            <CitationLinks links={item.source_links_json} refs={criterion.source_ids} />
            {criterion.verification_question && <small>{criterion.verification_question}</small>}
          </li>)}</ul>
        </details>)}
      </section><DecisionPanels company={company} demo={demo} send={send} reload={reload} /></div>
      <aside>
        {!demo && <section className="panel"><h2>Relationship</h2>
          <form className="stack" key={company.next_action} onSubmit={save}>
            <label>Stage<select name="stage" defaultValue={company.stage}>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
            <label>Owner<input name="owner" defaultValue={company.owner} /></label>
            <label>Next action<input name="next_action" defaultValue={company.next_action} /></label>
            <label>Intro path<input name="intro_path" defaultValue={company.intro_path} /></label>
            <label>Relationship notes<textarea name="relationship_notes" defaultValue={company.relationship_notes} /></label>
            <button>Save company</button>
            {message && <p role="status">{message}</p>}{error && <p className="error" role="alert">{error}</p>}
          </form>
        </section>}
        <section className="panel"><h2>Stage history</h2>
          <ol>{company.history.map((event) => <li key={event.id}>
            {event.from_stage ? `${event.from_stage} → ` : ""}{event.to_stage} <small>{event.changed_at.slice(0, 10)}</small>
          </li>)}</ol>
        </section>
      </aside>
    </div>
  </>;
}
