import { configuredProviders, mockProviders } from "./agents/providers.ts";
import { readConfig } from "../config.ts";
import { createRepositories } from "./repositories.ts";
import { routeDemo, routeRequest } from "./routes.ts";
import { createServerClient } from "./supabase.ts";

export function productionRequest(request: Request) {
  const demo = routeDemo(request);
  if (demo) return demo;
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
      providers: process.env.CRM_HOSTED_DEMO === "1" ? mockProviders() : configuredProviders(config, process.env),
      apolloApiKey: process.env.CRM_HOSTED_DEMO === "1" ? undefined : process.env.APOLLO_API_KEY?.trim(),
    });
  } catch {
    return Response.json({ error: "Workspace configuration is incomplete." }, { status: 503 });
  }
}
