import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  use: { baseURL: "http://127.0.0.1:4173", browserName: "chromium", acceptDownloads: true },
  webServer: {
    command: "npm run preview -- --port 4173 --strictPort",
    url: "http://127.0.0.1:4173/api/health",
    env: {
      CRM_LOCAL_MOCK: "1", CRM_LOCAL_DB: "memory://", CRM_PASSWORD: "round-two-test-password",
      OLLAMA_MODEL: "", TYPESAFE_API_KEY: "",
    },
    reuseExistingServer: false,
  },
});
