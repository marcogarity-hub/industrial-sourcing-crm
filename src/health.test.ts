import { expect, test } from "vitest";
import { GET } from "../api/health";

test("health exposes only an OK status", async () => {
  expect(await GET().json()).toEqual({ status: "ok" });
});
