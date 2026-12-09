import { createClient } from "@supabase/supabase-js";
import { type AppConfig } from "../config.ts";

export function createServerClient(config: AppConfig) {
  return createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
