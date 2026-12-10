import { type Evidence } from "../models";
import { factText, fieldLabel, overviewSections, overviewSources, snapshotFacts } from "../dossier";
import { CitationLinks } from "./CitationLinks";
import { SourceList } from "./SourceList";

function FactList({ facts, currentDate, showSources = false }: {
  facts: { name: string; fact: Evidence["facts_json"][string]; snapshot: Evidence }[];
  currentDate?: string;
  showSources?: boolean;
}) {
  return <dl>{facts.map(({ name, fact, snapshot }) => <div key={name}>
    <dt>{fieldLabel(name)}</dt>
    <dd>{factText(name, fact.value)}
      {showSources && <CitationLinks links={snapshot.source_links_json} refs={fact.source_ids} />}
      {fact.value != null && !fact.source_ids?.length && <small>No source cited</small>}
      {currentDate && snapshot.capture_date !== currentDate && <small>Captured {snapshot.capture_date}</small>}
    </dd>
  </div>)}</dl>;
}

export function CompanyOverview({ evidence }: { evidence: Evidence[] }) {
  const sections = overviewSections(evidence);
  const sources = overviewSources(sections);

  return <section className="panel company-overview">
    <h2>Company overview</h2>
    {sections.length === 0 && <p>No company facts have been imported yet.</p>}
    {sections.map(({ title, facts }) => <section className="overview-topic" key={title}>
      <h3>{title}</h3>
      <FactList facts={facts} currentDate={evidence[0]?.capture_date} />
    </section>)}
    {sources.length > 0 && <details className="overview-history">
      <summary>Company overview sources</summary>
      {sources.map(({ title, sources: links }) => <div key={title}>
        <h3>{title}</h3><SourceList sources={links} />
      </div>)}
    </details>}
    {evidence.length > 0 && <details className="overview-history">
      <summary>Source history and imported scores</summary>
      {evidence.map((snapshot, index) => <details key={snapshot.id} open={index === 0}>
        <summary>{snapshot.capture_date} · {snapshot.source_links_json.length} cited {snapshot.source_links_json.length === 1 ? "source" : "sources"}</summary>
        <p className="evidence-run">Import {snapshot.run_id}{snapshot.target_region && ` · ${snapshot.target_region}`}</p>
        {index > 0 && <FactList facts={snapshotFacts(snapshot).filter(({ name }) => name !== "contact_channels")} showSources />}
        <h3>Imported rubric · {snapshot.rubric_version}</h3>
        <ul>{Object.entries(snapshot.criteria_json).map(([key, criterion]) => <li key={key}>
          <strong>{fieldLabel(key)} · {typeof criterion.points === "number" ? `${criterion.points} / 2` : "Unknown"}</strong>
          {criterion.reason && <span> {criterion.reason}</span>}
          <CitationLinks links={snapshot.source_links_json} refs={criterion.source_ids} />
          {criterion.verification_question && <small>{criterion.verification_question}</small>}
        </li>)}</ul>
      </details>)}
    </details>}
  </section>;
}
