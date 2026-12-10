import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AppShell } from "./components/AppShell";
import { CompanyPage } from "./components/CompanyPage";
import { PipelinePage } from "./components/PipelinePage";
import { SourcingPage } from "./components/SourcingPage";
import { request, type Send, type Session } from "./client";
import { type CompanyDetail, type Workspace } from "./models";

export function App() {
  const path = window.location.pathname;
  const demo = path === "/demo" || path.startsWith("/demo/");
  const sourcing = path === "/sourcing" || path === "/demo/sourcing";
  const companyId = path.match(/\/companies\/(\d+)$/)?.[1];
  const [session, setSession] = useState<Session | null>();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [company, setCompany] = useState<CompanyDetail>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!demo) void request<Session>("/api/auth/session").then(setSession, () => setSession(null));
  }, [demo]);

  const send: Send = useCallback((url, method, payload) => request(url, method, payload, session?.csrf), [session?.csrf]);
  async function reload() {
    const root = demo ? "/api/demo" : "/api";
    if (companyId) setCompany(await request<CompanyDetail>(`${root}/companies/${companyId}`));
    else setWorkspace(await request<Workspace>(demo ? root : `${root}/companies`));
  }

  useEffect(() => {
    if (demo || session) void reload().catch((failure: Error) => setError(failure.message));
  }, [demo, session, companyId]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try { setSession(await send<Session>("/api/auth/login", "POST", Object.fromEntries(new FormData(event.currentTarget)))); }
    catch (failure) { setError((failure as Error).message); }
  }

  async function logout() {
    try {
      await send("/api/auth/logout", "POST");
      setSession(null);
      setWorkspace(undefined);
      setCompany(undefined);
      setError("");
    } catch (failure) { setError((failure as Error).message); }
  }

  return <AppShell demo={demo} operator={session?.operator} active={sourcing ? "sourcing" : "pipeline"} logout={() => void logout()}>
    {error && <p className="error" role="alert">{error}</p>}
    {!demo && session === null ? <section className="panel sign-in"><h1>Workspace sign in</h1>
      <form className="stack" onSubmit={login}><label>Workspace password<input type="password" name="password" autoComplete="current-password" required /></label>
        <button>Sign in</button></form>
    </section> : company ? <CompanyPage company={company} demo={demo} send={send} reload={reload} /> :
      workspace ? (sourcing ? <SourcingPage workspace={workspace} demo={demo} send={send} reload={reload} /> :
        <PipelinePage companies={workspace.companies} demo={demo} />) :
        !error && <p role="status">Loading workspace…</p>}
  </AppShell>;
}
