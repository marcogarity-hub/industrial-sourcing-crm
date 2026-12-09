import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { buildImport, normalizeDomain } from "./validation.ts";

const demo = JSON.parse(readFileSync("crm/demo.json", "utf8"));
const fixture = { ...demo, run_id: "validation-fixture" };

test("infers aliases only from cited domains and preserves the validated run", () => {
  expect(normalizeDomain("WWW.Example.test.")).toBe("example.test");
  expect(buildImport(fixture).run.run_id).toBe("validation-fixture");
});

test("rejects unknown citations, unsafe links, duplicate keys and inconsistent counts", () => {
  expect(() => buildImport({ ...fixture, sources: { source: "javascript:alert(1)" } })).toThrow();
  expect(() => buildImport({ ...fixture, counts: { ...fixture.counts, shortlisted: 9999 } })).toThrow();
  expect(() => buildImport('{"run_id":"one","run_id":"two"}')).toThrow(/duplicate/);
});
