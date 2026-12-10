import { useEffect, useState } from "react";
import { type Send } from "../client";
import { additionalApolloContacts, distinctSources, sourcedContactChannels, sourcedLeadership } from "../dossier";
import { type ApolloContact, type CompanyDetail } from "../models";
import { SourceList } from "./SourceList";

export function CompanySidebar({ company, demo, send }: { company: CompanyDetail; demo: boolean; send: Send }) {
  const [iconFailed, setIconFailed] = useState(false);
  const [contacts, setContacts] = useState<ApolloContact[]>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const { domain, name } = company;
  const website = domain && /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(domain) ? `https://${domain}/` : null;
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();

  const leadership = sourcedLeadership(company.evidence);
  const channels = sourcedContactChannels(company.evidence);
  const contactSources = distinctSources([...leadership, ...channels].flatMap(({ sources }) => sources));
  const companyChannels = channels.filter(({ person }) => !person);
  const otherContacts = additionalApolloContacts(contacts ?? [], leadership);
  useEffect(() => {
    if (demo || !website) return;
    let active = true;
    void send<ApolloContact[]>(`/api/companies/${company.id}/contacts`, "POST").then(
      (result) => { if (active) setContacts(result); },
      (failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : "Apollo search failed."); },
    );
    return () => { active = false; };
  }, [company.id, demo, retry, send, website]);

  return <section className="panel company-sidebar" aria-label="Company and contacts">
    <div className="company-sidebar-identity">
      <span className="company-sidebar-logo" aria-hidden="true">
        {website && !demo && !iconFailed ? <img alt="" width="36" height="36" referrerPolicy="no-referrer"
          src={`https://www.google.com/s2/favicons?${new URLSearchParams({ domain: new URL(website).hostname, sz: "64" })}`}
          onError={() => setIconFailed(true)} /> : initials}
      </span>
      <div>
        <h2>{name}</h2>
        {website && !demo ? <a href={website} target="_blank" rel="noreferrer">{domain}</a> : <small>{domain ?? "Website unverified"}</small>}
      </div>
    </div>
    {!demo && <div className="company-sidebar-contacts">
      <h3>Company contacts</h3>
      {leadership.length > 0 && <ul aria-label="Company leadership">{leadership.map(({ name: contactName, title }) => <li key={contactName}>
        <strong>{contactName}</strong><small>{title}</small>
        {channels.filter(({ person }) => person === contactName).map(({ label, url }) => <small key={url}>
          <a href={url} target={url.startsWith("https:") ? "_blank" : undefined} rel="noreferrer">{label}</a>
        </small>)}
      </li>)}</ul>}
      {companyChannels.map(({ label, url }) => <small key={url}><a href={url} target="_blank" rel="noreferrer">{label}</a></small>)}
      {!website && <small>A website domain is needed to search Apollo.</small>}
      {website && !contacts && !error && <small role="status">Loading Apollo contacts…</small>}
      {error && <><p className="error" role="alert">{error}</p>
        <button type="button" className="secondary" onClick={() => { setError(""); setRetry(retry + 1); }}>Retry Apollo search</button></>}
      {contacts && <small role="status">{contacts.length ? `${contacts.length} ${contacts.length === 1 ? "match" : "matches"} from Apollo` : "No matching leaders found on Apollo."}</small>}
      {otherContacts.length > 0 && <>
        <ul aria-label="Apollo contacts">{otherContacts.map(({ id, name: contactName, title }) => <li key={id}>
          <strong>{contactName}</strong><small>{title}</small>
        </li>)}</ul>
        <small>Apollo may mask surnames in search results.</small>
      </>}
      {contactSources.length > 0 && <details className="overview-history">
        <summary>Contact sources</summary>
        <SourceList sources={contactSources} />
      </details>}
    </div>}
  </section>;
}
