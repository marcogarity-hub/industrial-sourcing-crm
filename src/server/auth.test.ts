import { expect, test } from "vitest";
import { createSession, validateMutation, readSession } from "./auth.ts";

test("rejects forged, expired, cross-origin and missing-token sessions", () => {
  const secret = "private test string".repeat(3);
  const now = 100_000;
  const session = createSession("operator", secret, now);
  const request = new Request("https://crm.example/api/companies", {
    method: "POST",
    headers: { cookie: `crm_session=${session.token}`, origin: "https://crm.example", "x-csrf-token": session.csrf },
  });
  expect(readSession(request, secret, now)?.operator).toBe("operator");
  expect(readSession(request, secret + "forged", now)).toBeNull();
  expect(readSession(request, secret, now + 10 * 60 * 60 * 1000)).toBeNull();
  expect(validateMutation(request, request.url, session.csrf)).toBe(true);
  expect(validateMutation(request, "https://other.example", session.csrf)).toBe(false);
  expect(validateMutation(request, request.url, "wrong")).toBe(false);
});
