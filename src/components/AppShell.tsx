import { type ReactNode } from "react";

export function AppShell({ demo, operator, active, logout, children }: {
  demo: boolean; operator?: string; active?: string; logout?: () => void; children: ReactNode;
}) {
  return <>
    <header className="masthead"><div className="header-inner">
      <a className="brand" href={demo ? "/demo" : "/"}><span className="mark" aria-hidden="true">▤</span> Industrial Sourcing</a>
      <nav aria-label="Workspace">
        {(operator || demo) && <><a aria-current={active === "pipeline" ? "page" : undefined} href={demo ? "/demo" : "/"}>Pipeline</a>
          <a aria-current={active === "sourcing" ? "page" : undefined} href={demo ? "/demo/sourcing" : "/sourcing"}>Sourcing</a></>}
        {demo ? <a href="/">Private workspace</a> : <a href="/demo">Public demo</a>}
        {operator && <button className="nav-button" type="button" onClick={logout}>Sign out</button>}
      </nav>
    </div></header>
    <main>{children}</main>
  </>;
}
