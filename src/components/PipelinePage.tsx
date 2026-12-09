import { useState } from "react";
import { stages, type Company } from "../models";

export function PipelinePage({ companies, demo }: { companies: Company[]; demo: boolean }) {
  const [stage, setStage] = useState("");
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("");
  const visible = companies.filter((company) => (!stage || company.stage === stage) &&
    (!owner || company.owner === owner) &&
    `${company.name} ${company.domain ?? ""}`.toLowerCase().includes(search.toLowerCase().trim()));
  const owners = [...new Set(companies.map((company) => company.owner).filter(Boolean))].sort();
  return <>
    <div className="page-heading"><div><h1>{demo ? "Sample sourcing pipeline" : "Company pipeline"}</h1>
      {demo && <p>Explore a read-only workspace with synthetic companies and sources.</p>}</div>
      {!demo && <a className="button" href="/sourcing">Import shortlist</a>}</div>
    <div className="filters">
      <label>Search companies<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Company or domain" /></label>
      <label>Stage<select value={stage} onChange={(event) => setStage(event.target.value)}>
        <option value="">All stages</option>{stages.map((value) => <option key={value}>{value}</option>)}
      </select></label>
      <label>Owner<select value={owner} onChange={(event) => setOwner(event.target.value)}>
        <option value="">All owners</option>{owners.map((value) => <option key={value}>{value}</option>)}
      </select></label>
    </div>
    <div className="table-container"><table><thead><tr><th>Company</th><th>Stage</th><th>Owner</th><th>Next action</th></tr></thead>
      <tbody>{visible.map((company) => <tr key={company.id}>
        <td><a className="company-link" href={`${demo ? "/demo" : ""}/companies/${company.id}`}>{company.name}</a>
          <small>{company.domain}</small></td>
        <td><span className="stage">{company.stage}</span></td><td>{company.owner || "Unassigned"}</td><td>{company.next_action || "—"}</td>
      </tr>)}</tbody></table>
      {!visible.length && <p className="empty">No companies match these filters.</p>}
    </div>
  </>;
}
