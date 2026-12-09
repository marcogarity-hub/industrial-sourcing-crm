import { configuredProviders } from "./agents/providers.ts";
import { readConfig } from "../config.ts";
import { createRepositories } from "./repositories.ts";
import { routeRequest } from "./routes.ts";
import { createServerClient } from "./supabase.ts";

export function productionRequest(request: Request) {
  try {
    const config = readConfig(process.env);
    const origin = process.env.CRM_APP_ORIGIN ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
    const password = process.env.CRM_PASSWORD;
    if (!origin || !URL.canParse(origin) || !password || password.length < 12) throw new Error();
    return routeRequest(request, {
      repositories: async () => createRepositories(createServerClient(config)),
      sessionSecret: config.sessionSecret,
      password,
      operator: process.env.CRM_OPERATOR || "operator",
      origin,
      secure: new URL(origin).protocol === "https:",
      providers: configuredProviders(config, process.env),
    });
  } catch {
    return Response.json({ error: "Workspace configuration is incomplete." }, { status: 503 });
  }
}
