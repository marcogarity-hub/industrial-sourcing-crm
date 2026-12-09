import { expect, test } from "vitest";
import { readConfig } from "./config";

test("server config requires storage credentials and a strong session secret", () => {
  expect(() => readConfig({})).toThrow("SUPABASE_URL");
  expect(() => readConfig({ SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test", CRM_SESSION_SECRET: "short" })).toThrow("CRM_SESSION_SECRET");
  expect(readConfig({ SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test", CRM_SESSION_SECRET: "s".repeat(32) }).supabaseUrl).toBe("https://test.supabase.co");
});
