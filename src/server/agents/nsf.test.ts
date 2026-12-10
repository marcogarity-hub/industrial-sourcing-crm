import { expect, test, vi } from "vitest";
import { collectNsfEvidence } from "./nsf.ts";

test("only uses awards with a matching recipient and labels proposed work", async () => {
  const request = vi.fn(async () => Response.json({ response: { award: [
    { id: "111", awardeeName: "Alder Robotics, Inc.", title: "Machine tending", abstractText: "Design a gripper." },
    { id: "112", awardeeName: "Alder Robotics Research Center", abstractText: "Unrelated." },
  ] } }));
  const result = await collectNsfEvidence({ name: "Alder Robotics", domain: "alder-robotics.com" }, request);
  expect(result).toMatchObject({ status: "complete", sources: [{
    id: "nsf-111", title: "Machine tending", facts: [
      { field: "award_recipient", value: "Alder Robotics, Inc." },
      { field: "proposed_work", value: "Design a gripper." },
    ],
  }] });
  expect(result.sources).toHaveLength(1);
});

test("skips synthetic companies and reports lookup outages separately from no matches", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ response: { award: [] } }));
  expect(await collectNsfEvidence({ name: "Alder", domain: "alder.example" }, fetcher)).toEqual({ status: "skipped", sources: [] });
  expect(fetcher).not.toHaveBeenCalled();
  const company = { name: "Alder", domain: null };
  expect(await collectNsfEvidence(company, fetcher)).toEqual({ status: "unavailable", sources: [] });
  expect(await collectNsfEvidence(company, fetcher)).toEqual({ status: "complete", sources: [] });
});
