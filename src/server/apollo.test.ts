import { expect, test, vi } from "vitest";
import { findApolloContacts } from "./apollo.ts";

test("searches Apollo without enrichment and keeps matches at the current company", async () => {
  const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ people: [
    { id: "1", first_name: "Sam", last_name_obfuscated: "R***y", title: "Founder", organization: { name: "Test Robotics, Inc." }, email: "private@example.com" },
    { id: "2", first_name: "Lee", title: "CEO", organization: { name: "Different Company" } },
  ] }));

  await expect(findApolloContacts("test-key", "test-robotics.example", "Test Robotics", request)).resolves.toEqual([
    { id: "1", name: "Sam R***y", title: "Founder" },
  ]);
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("https://api.apollo.io/api/v1/mixed_people/api_search");
  expect(JSON.parse(String(init?.body))).toEqual({
    q_organization_domains_list: ["test-robotics.example"], person_seniorities: ["owner", "founder", "c_suite"], per_page: 12,
  });
});
