import { useState, type FormEvent } from "react";
import { type Workspace } from "../models";
import { type Send } from "../client";

export function SourcingPage({ workspace, demo, send, reload }: { workspace: Workspace; demo: boolean; send: Send; reload: () => Promise<void> }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function onImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("shortlist");
    if (!(file instanceof File) || !file.size) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const result = await send<{ added: number; updated: number; already_imported: number; held: number }>(
        "/api/sourcing/import", "POST", await file.text(),
      );
      form.reset();
      setMessage(`${result.added} added · ${result.updated} updated · ${result.already_imported} already imported · ${result.held} held`);
      await reload();
    } catch (failure) { setError(String((failure as Error).message)); }
    finally { setBusy(false); }
  }

  async function launch(companyIds: number[]) {
    setBusy(true);
    setError("");
    setMessage("");
    let started = 0;
    try {
      for (const companyId of companyIds) {
        await send(`/api/companies/${companyId}/research`, "POST");
        started++;
      }
      setMessage(`Review runs saved for ${started} companies. Open a company to see results or retry an attempt.`);
    } catch (failure) {
      setError(`Saved ${started} of ${companyIds.length} review runs. ${(failure as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function resolve(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const target = new FormData(event.currentTarget).get("target");
    setError("");
    setMessage("");
    try {
      await send(`/api/pending/${id}/resolve`, "POST", { target: target ? Number(target) : null });
      await reload();
      setMessage("Lead resolved.");
    } catch (failure) { setError((failure as Error).message); }
  }

  return <>
    <h1>{demo ? "Sample sourcing run" : "Sourcing"}</h1>
    {demo ? <section className="panel">
      <h2>Shortlist import</h2>
      <p>This synthetic run shows the evidence and companies saved after importing a PS5 shortlist. Leads with open questions go to the held-leads queue.</p>
      <a href="/demo">See companies in the sample pipeline</a>
    </section> : <section className="panel"><h2>Import shortlist</h2>
      <form className="filters" onSubmit={onImport}>
        <label>Shortlist JSON<input type="file" name="shortlist" accept=".json,application/json" required /></label>
        <button disabled={busy}>{busy ? "Importing…" : "Import"}</button>
      </form>
      {message && <p role="status">{message}</p>}{error && <p className="error" role="alert">{error}</p>}
    </section>}
    <section className="panel"><h2>Run coverage</h2>
      {workspace.runs.length === 0 && <p>No runs imported.</p>}
      {workspace.runs.map((run) => <details key={run.run_id} open={demo || undefined}>
        <summary>{run.run_id} · {run.capture_date} · {run.target_region}</summary>
        {!demo && !!run.company_ids?.length && <button disabled={busy} type="button" className="secondary"
          onClick={() => void launch(run.company_ids!)}>Start research for shortlist</button>}
        <p>{Object.entries(run.counts_json).map(([name, value]) => `${value} ${name}`).join(" · ")}</p>
        <ul>{[...run.coverage_json, ...run.validated_provider_coverage_json].map((item, index) =>
          <li key={index}>{item.source} · {item.status}
            {"count" in item && item.count != null ? ` · ${item.count} results` : ""}
            {"checks" in item && item.checks != null ? ` · ${item.checks} checks` : ""}
            {item.reason ? ` · ${item.reason}` : ""}</li>)}</ul>
      </details>)}
    </section>
    <section className="panel"><h2>Held leads</h2>
      {workspace.pending.length === 0 && <p>No leads awaiting review.</p>}
      {workspace.pending.map((lead) => <article className="lead" key={lead.id}>
        <h3>{lead.name}</h3><p>{lead.reason}</p>{!demo && <form className="filters" onSubmit={(event) => void resolve(event, lead.id)}>
          <label>Resolution<select name="target"><option value="">Create distinct company</option>
            {workspace.companies.map((company) => <option key={company.id} value={company.id}>Link to {company.name} ({company.domain ?? "no domain"})</option>)}</select>
          </label><button className="secondary">Resolve lead</button>
        </form>}
      </article>)}
    </section>
  </>;
}
