import { localProviders } from "./src/server/agents/providers.ts";
import { Readable } from "node:stream";
import { defineConfig } from "vitest/config";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { productionRequest } from "./src/server/runtime.ts";
import { routeRequest } from "./src/server/routes.ts";
import { openLocalPostgres } from "./src/server/local-postgres.ts";

let local: ReturnType<typeof openLocalPostgres> | undefined;
const localAgentProviders = localProviders(process.env);

async function api(request: IncomingMessage, response: ServerResponse, next: () => void) {
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
  if (!url.pathname.startsWith("/api/")) return next();

  try {
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const body = hasBody ? { body: Readable.toWeb(request) as ReadableStream, duplex: "half" } : {};
    const input = new Request(url, { method: request.method, headers: new Headers(request.headers as Record<string, string>), ...body });
    let result: Response;
    if (url.pathname === "/api/health") {
      result = Response.json({ status: "ok" });
    } else if (process.env.CRM_LOCAL_MOCK === "1") {
      result = await routeRequest(input, {
        repositories: async () => (await (local ??= openLocalPostgres(process.env.CRM_LOCAL_DB || ".crm-dev"))).repositories,
        sessionSecret: process.env.CRM_SESSION_SECRET || "local-development-session-secret",
        password: process.env.CRM_PASSWORD || "local-crm-password",
        operator: "Local operator",
        origin: url.origin,
        secure: false,
        providers: localAgentProviders,
        apolloApiKey: process.env.APOLLO_API_KEY?.trim(),
      });
    } else {
      result = await productionRequest(input);
    }
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch {
    response.writeHead(503, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "Local CRM is unavailable." }));
  }
}

export default defineConfig({
  plugins: [{
    name: "crm-local-api",
    configureServer(server) { server.middlewares.use(api); },
    configurePreviewServer(server) { server.middlewares.use(api); },
  }],
  test: { exclude: ["tests/e2e/**", "**/node_modules/**", "**/dist/**"] },
});
