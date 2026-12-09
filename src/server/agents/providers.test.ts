import { expect, test, vi } from "vitest";
import { localProviders } from "./providers.ts";

test("local mode simulates research and grading while using Jev when a TypeSafe key is configured", async () => {
  const jev = { chooseNext: vi.fn() };
  const providers = localProviders({ TYPESAFE_API_KEY: "typesafe-test-key", TYPESAFE_MODEL: "jev-test-model" }, () => jev);

  await expect(providers.research.research({
    name: "Test Co", domain: null, date: "2026-12-08", scope: "Test", sources: [],
  })).resolves.toMatchObject({ model: "mock-research" });
  await expect(providers.grading.grade({
    sources: [], rubric: [{ id: "sector", description: "Sector" }], rubricVersion: "v1", targetRegion: "US",
  })).resolves.toMatchObject({ model: "mock-grading" });
  expect(providers.jev).toBe(jev);
});

test("local mode falls back to a simulated Jev when no TypeSafe key is configured", async () => {
  const createJev = vi.fn();
  const providers = localProviders({}, createJev);
  expect(createJev).not.toHaveBeenCalled();
  await expect(providers.jev.chooseNext({
    research: { date: "2026-12-08", model: "mock", claims: [], openQuestions: [] },
    grading: { model: "mock", criteria: [] }, sources: [],
    options: [
      { id: "verify_status", question: "Check current status", gap: "May be stale" },
      { id: "no_additional_research", question: "No more research", gap: "Evidence sufficient" },
    ],
  })).resolves.toMatchObject({ model: "mock-jev" });
});

test("local mode uses Ollama for research and grading without an OpenAI API key", async () => {
  const jev = { chooseNext: vi.fn() };
  const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    const content = body.messages[0].content.includes("Independently grade")
      ? { criteria: [{ id: "sector", score: "unknown", rationale: "Insufficient evidence.", sourceIds: [], verificationQuestion: "What does the company build?" }] }
      : { date: "2026-12-08", claims: [], openQuestions: [] };
    return Response.json({ model: "qwen3:1.7b", message: { content: JSON.stringify(content) } });
  });
  const providers = localProviders({ OLLAMA_MODEL: "qwen3:1.7b", TYPESAFE_API_KEY: "typesafe-test-key" }, () => jev, fetcher);

  const researchInput = {
    name: "Test Co", domain: null, date: "2026-12-08", scope: "Test", sources: [],
  };
  const gradingInput = {
    sources: [], rubric: [{ id: "sector", description: "Sector" }], rubricVersion: "v1", targetRegion: "US",
  };
  await expect(providers.research.research(researchInput)).resolves.toMatchObject({ model: "qwen3:1.7b" });
  await expect(providers.grading.grade(gradingInput)).resolves.toMatchObject({ model: "qwen3:1.7b", criteria: [{ score: "unknown" }] });

  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe("http://127.0.0.1:11434/api/chat");
  expect(new Headers(init?.headers).has("authorization")).toBe(false);
  expect(JSON.parse(String(init?.body))).toMatchObject({
    stream: false, think: false, options: { num_predict: 1800, temperature: 0 },
    format: { required: ["date", "claims", "openQuestions"] },
  });
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({
    options: { num_predict: 1200, temperature: 0 }, format: { required: ["criteria"] },
  });
  const researchRequest = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  const gradingRequest = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
  expect(researchRequest.messages[0].content).toContain("Write a dated research brief");
  expect(gradingRequest.messages[0].content).toContain("Independently grade");
  expect(researchRequest.messages[1].content).toBe(JSON.stringify(researchInput));
  expect(gradingRequest.messages[1].content).toBe(JSON.stringify(gradingInput));
  expect(gradingRequest.messages[1].content).not.toContain("research");
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(providers.jev).toBe(jev);
});
