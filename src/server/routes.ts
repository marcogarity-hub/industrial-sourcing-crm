import { z } from "zod";
import { createSession, readSession, secureEquals, sessionCookie, validateMutation } from "./auth.ts";
import { demoCompanies, demoWorkspace } from "./demo.ts";
import { type CrmRepositories, RepositoryError } from "./repositories.ts";
import { renderCompanyBrief } from "./brief.ts";
import { buildImport, companyPatch, normalizeDomain } from "./validation.ts";
import { lookupApolloContacts } from "./apollo.ts";
import { type ApolloContact, type CompanyDetail } from "../models.ts";
import { retryWorkflow, runCompanyWorkflow } from "./agents/orchestrator.ts";
import { type JevResult, type Providers } from "./agents/types.ts";

export type RouteOptions = {
  repositories: () => Promise<CrmRepositories>;
  sessionSecret: string;
  password: string;
  operator: string;
  origin: string;
  secure: boolean;
  providers?: Providers;
  apolloApiKey?: string;
};

const loginInput = z.strictObject({ password: z.string().max(10000) });
const resolutionInput = z.strictObject({ target: z.number().int().positive().nullable() });
const dispositionInput = z.strictObject({
  action: z.enum(["accept", "edit", "dismiss"]),
  text: z.string().trim().max(10000).optional(),
});
const uuid = z.uuid();
const maxBodyBytes = 4 * 1024 * 1024;
const positiveId = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

function downloadBrief(company: CompanyDetail, contacts?: ApolloContact[], demo = false) {
  const label = demo ? "> Synthetic sample. Research, grades, and the follow-up are illustrative.\n\n" : "";
  return new Response(label + renderCompanyBrief(company, contacts), {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="${demo ? "sample-" : ""}company-${company.id}-brief.md"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function upload(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Request body is required.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let result = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return result + decoder.decode();
    length += value.length;
    if (length > maxBodyBytes) {
      await reader.cancel();
      throw new Error("This upload exceeds the 4 MiB limit.");
    }
    result += decoder.decode(value, { stream: true });
  }
}

export function routeDemo(request: Request) {
  const [root, action, id, detail, resource, ...extra] = new URL(request.url).pathname.split("/").slice(1);
  if (root !== "api" || action !== "demo") return;
  if (extra.length) return json({ error: "Route not found." }, 404);
  if (request.method !== "GET") return json({ error: "Demo is read-only." }, 405);
  if (!id && !detail && !resource) return json(demoWorkspace);
  const demo = id === "companies" && positiveId(detail ?? "") && demoCompanies.find((company) => company.id === Number(detail));
  if (!demo || (resource && resource !== "brief")) return json({ error: "Demo company not found." }, 404);
  return resource === "brief" ? downloadBrief(demo, undefined, true) : json(demo);
}

export async function routeRequest(request: Request, options: RouteOptions) {
  const demo = routeDemo(request);
  if (demo) return demo;
  const { pathname } = new URL(request.url);
  const [root, action, id, detail, ...extra] = pathname.split("/").slice(1);
  const method = request.method;
  if (root !== "api" || extra.length) return json({ error: "Route not found." }, 404);

  const session = readSession(request, options.sessionSecret);
  if (action === "auth" && id === "session" && method === "GET" && !detail) {
    return session ? json({ operator: session.operator, csrf: session.csrf }) : json({ error: "Sign in to continue." }, 401);
  }

  if (method !== "GET" && !validateMutation(request, options.origin, pathname === "/api/auth/login" ? undefined : session?.csrf)) {
    return json({ error: "Request origin or session token is invalid." }, 403);
  }

  if (pathname === "/api/auth/login" && method === "POST") {
    try {
      const { password } = loginInput.parse(JSON.parse(await upload(request)));
      if (!options.password || !secureEquals(password, options.password)) return json({ error: "Invalid password." }, 401);
      const { token, csrf } = createSession(options.operator, options.sessionSecret);
      return json({ operator: options.operator, csrf }, 200, { "set-cookie": sessionCookie(token, options.secure) });
    } catch {
      return json({ error: "Provide a valid password." }, 400);
    }
  }

  if (!session) return json({ error: "Sign in to continue." }, 401);
  if (pathname === "/api/auth/logout" && method === "POST") {
    return json({ status: "ok" }, 200, { "set-cookie": sessionCookie("", options.secure) });
  }

  try {
    if (action === "sourcing" && id === "import" && !detail && method === "POST") {
      const bundle = buildImport(await upload(request));
      return json(await (await options.repositories()).runs.import(bundle), 201);
    }
    if (action === "companies" && !id && method === "GET") {
      return json(await (await options.repositories()).runs.workspace());
    }
    if (action === "companies" && positiveId(id ?? "")) {
      const repositories = await options.repositories();
      if (method === "GET" && !detail) {
        const company = await repositories.companies.get(Number(id));
        return company ? json(company) : json({ error: "Company not found." }, 404);
      }
      if (method === "GET" && detail === "brief") {
        const company = await repositories.companies.get(Number(id));
        if (!company) return json({ error: "Company not found." }, 404);
        const { apolloApiKey } = options;
        const { domain, name } = company;
        const contacts = apolloApiKey && domain
          ? await Promise.resolve().then(() => lookupApolloContacts(apolloApiKey, normalizeDomain(domain), name)).catch(() => undefined)
          : undefined;
        return downloadBrief(company, contacts);
      }
      if (method === "POST" && detail === "research" && options.providers) {
        const workflow = await runCompanyWorkflow(Number(id), repositories, options.providers);
        return json({ id: workflow.id }, 201);
      }
      if (method === "POST" && detail === "contacts") {
        if (!options.apolloApiKey) return json({ error: "Apollo is not connected. Configure APOLLO_API_KEY on the CRM server." }, 503);
        const company = await repositories.companies.get(Number(id));
        if (!company) return json({ error: "Company not found." }, 404);
        if (!company.domain) return json({ error: "Add company evidence with a website domain before searching Apollo." }, 400);
        return json(await lookupApolloContacts(options.apolloApiKey, normalizeDomain(company.domain), company.name));
      }
      if (method === "PATCH" && detail === "stage") {
        return json(await repositories.companies.edit(Number(id), companyPatch.parse(JSON.parse(await upload(request)))));
      }
    }
    if (action === "pending" && positiveId(id ?? "") && detail === "resolve" && method === "POST") {
      const { target } = resolutionInput.parse(JSON.parse(await upload(request)));
      return json({ companyId: await (await options.repositories()).pending.resolve(Number(id), target) });
    }
    if (action === "agent-runs" && detail === "retry" && method === "POST" && options.providers) {
      const workflow = await retryWorkflow(uuid.parse(id), await options.repositories(), options.providers);
      return json({ id: workflow.id });
    }
    if (action === "next-steps" && !detail && method === "POST") {
      const workflowId = uuid.parse(id);
      const review = dispositionInput.parse(JSON.parse(await upload(request)));
      const repositories = await options.repositories();
      const workflow = await repositories.agentRuns.get(workflowId);
      if (!workflow) return json({ error: "Workflow not found." }, 404);
      const attempt = workflow.attempts.filter(({ stage }) => stage === "jev").at(-1);
      const suggestion = attempt?.result as JevResult | null;
      let text = review.text ?? "";
      if (review.action === "accept") {
        const choice = suggestion?.options.find(({ id: option }) => option === suggestion.choice);
        if (attempt?.status !== "succeeded" || !choice || choice.id === "no_additional_research") {
          return json({ error: "Choose an action or dismiss this suggestion." }, 400);
        }
        text = choice.question;
      }
      if (review.action === "edit" && !text) return json({ error: "Enter a follow-up question." }, 400);
      return json(await repositories.nextSteps.record(workflowId, review.action, review.action === "dismiss" ? "" : text, session.operator));
    }
    return json({ error: "Route not found." }, 404);
  } catch (error) {
    if (error instanceof RepositoryError) {
      if (error.code === "23505") return json({ error: error.message }, 409);
      if (error.code === "22023") return json({ error: error.message }, 400);
      if (error.code === "P0002" || error.code === "23503") return json({ error: "Record not found." }, 404);
      return json({ error: "Storage is currently unavailable." }, 503);
    }
    return json({ error: error instanceof Error ? error.message : "Invalid request." }, 400);
  }
}
