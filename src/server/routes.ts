import { z } from "zod";
import { createSession, readSession, secureEquals, sessionCookie, validateMutation } from "./auth";
import { demoCompanies, demoWorkspace } from "./demo";
import { type CrmRepositories, RepositoryError } from "./repositories";
import { buildImport, companyPatch } from "./validation";

export type RouteOptions = {
  repositories: () => Promise<CrmRepositories>;
  sessionSecret: string;
  password: string;
  operator: string;
  origin: string;
  secure: boolean;
};

const loginInput = z.strictObject({ password: z.string().max(10000) });
const resolutionInput = z.strictObject({ target: z.number().int().positive().nullable() });
const maxBodyBytes = 4 * 1024 * 1024;
const positiveId = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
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

export async function routeRequest(request: Request, options: RouteOptions) {
  const { pathname } = new URL(request.url);
  const [root, action, id, detail, ...extra] = pathname.split("/").slice(1);
  const method = request.method;
  if (root !== "api" || extra.length) return json({ error: "Route not found." }, 404);

  if (action === "demo") {
    if (method !== "GET") return json({ error: "Demo is read-only." }, 405);
    if (!id) return json(demoWorkspace);
    const demo = id === "companies" && positiveId(detail ?? "") && demoCompanies.find((company) => company.id === Number(detail));
    return demo ? json(demo) : json({ error: "Demo company not found." }, 404);
  }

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
      if (method === "PATCH" && detail === "stage") {
        return json(await repositories.companies.edit(Number(id), companyPatch.parse(JSON.parse(await upload(request)))));
      }
    }
    if (action === "pending" && positiveId(id ?? "") && detail === "resolve" && method === "POST") {
      const { target } = resolutionInput.parse(JSON.parse(await upload(request)));
      return json({ companyId: await (await options.repositories()).pending.resolve(Number(id), target) });
    }
    return json({ error: "Route not found." }, 404);
  } catch (error) {
    if (error instanceof RepositoryError) {
      if (error.code === "23505") return json({ error: error.message }, 409);
      if (error.code === "P0002" || error.code === "23503") return json({ error: "Record not found." }, 404);
      return json({ error: "Storage is currently unavailable." }, 503);
    }
    return json({ error: error instanceof Error ? error.message : "Invalid request." }, 400);
  }
}
