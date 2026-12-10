import { expect, test, vi } from "vitest";
import { routeRequest, type RouteOptions } from "./routes.ts";
import { productionRequest } from "./runtime.ts";
import { GET as dispatch } from "../../api/dispatch.ts";

test("serves the hosted sample without a workspace database or provider credentials", async () => {
  vi.stubEnv("SUPABASE_URL", "");
  try {
    const ask = (path: string, init?: RequestInit) => productionRequest(new Request(`https://crm.example${path}`, init));
    expect(await (await ask("/api/demo/companies/1")).json()).toMatchObject({ name: "Fieldnote Robotics" });
    const brief = await ask("/api/demo/companies/1/brief");
    expect(brief.headers.get("content-disposition")).toContain("sample-company-1-brief.md");
    expect(await brief.text()).toContain("Synthetic sample");
    expect((await dispatch(new Request("https://crm.example/api/dispatch?crmRoute=demo/companies/1/brief"))).status).toBe(200);
    expect((await ask("/api/demo/companies/999/brief")).status).toBe(404);
    expect((await ask("/api/demo/companies/1", { method: "PATCH" })).status).toBe(405);
    expect((await ask("/api/companies/1")).status).toBe(503);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("keeps public demo reads separate from private routes and requires origin and CSRF for mutations", async () => {
  const options: RouteOptions = {
    repositories: vi.fn(async () => { throw new Error("Unexpected workspace access"); }),
    sessionSecret: "test-secret".repeat(4),
    password: "test-password",
    operator: "Test reviewer",
    origin: "https://crm.example",
    secure: true,
  };
  const ask = (path: string, init?: RequestInit) => routeRequest(new Request(`https://crm.example${path}`, init), options);
  expect((await ask("/api/companies/1")).status).toBe(401);
  expect((await ask("/api/demo/companies/999")).status).toBe(404);
  expect((await ask("/api/demo/companies/1", { method: "PATCH" })).status).toBe(405);
  expect(await (await ask("/api/demo/companies/1")).json()).toMatchObject({ name: "Fieldnote Robotics" });
  const login = await ask("/api/auth/login", {
    method: "POST", headers: { origin: options.origin }, body: JSON.stringify({ password: options.password }),
  });
  const { csrf } = await login.json();
  const setCookie = login.headers.get("set-cookie")!;
  expect(setCookie).toContain("HttpOnly; SameSite=Strict");
  expect(setCookie).toContain("Secure");
  const cookie = setCookie.split(";")[0];
  expect((await ask("/api/auth/logout", { method: "POST", headers: { cookie, origin: options.origin } })).status).toBe(403);
  expect((await ask("/api/auth/logout", { method: "POST", headers: { cookie, origin: options.origin, "x-csrf-token": csrf } })).status).toBe(200);
  expect(options.repositories).not.toHaveBeenCalled();
});
