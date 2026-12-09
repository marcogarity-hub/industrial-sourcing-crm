export function readConfig(env: NodeJS.ProcessEnv) {
  const supabaseUrl = env.SUPABASE_URL?.trim();
  if (!supabaseUrl || !URL.canParse(supabaseUrl) || !["https:", "http:"].includes(new URL(supabaseUrl).protocol)) {
    throw new Error("SUPABASE_URL must be an HTTP or HTTPS URL.");
  }

  const supabaseServiceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseServiceRoleKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");

  const sessionSecret = env.CRM_SESSION_SECRET?.trim();
  if (!sessionSecret || sessionSecret.length < 32) throw new Error("CRM_SESSION_SECRET requires at least 32 characters.");

  return {
    supabaseUrl,
    supabaseServiceRoleKey,
    sessionSecret,
    typesafeApiKey: env.TYPESAFE_API_KEY?.trim() || undefined,
    researchApiKey: (env.RESEARCH_AGENT_API_KEY || env.RESEARCH_API_KEY)?.trim() || undefined,
    gradingApiKey: (env.GRADER_AGENT_API_KEY || env.GRADING_API_KEY)?.trim() || undefined,
  };
}

export type AppConfig = ReturnType<typeof readConfig>;
