import { readFile, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const password = "round-two-test-password";
const fixture = JSON.parse(readFileSync("crm/demo.json", "utf8"));
fixture.run_id = "browser-private-fixture";
fixture.companies[0].name = "Private Sample Company";

test("review survives a fresh browser context and remains isolated from demo", async ({ page, browser }) => {
  await page.goto("/");
  await page.getByLabel("Workspace password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Import shortlist" }).click();
  await page.getByLabel("Shortlist JSON").setInputFiles({
    name: "shortlist.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("6 added");
  await page.getByRole("link", { name: "Pipeline", exact: true }).click();
  await page.getByRole("link", { name: "Private Sample Company" }).click();
  const companyPath = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Start research" }).click();
  await expect(page.getByRole("heading", { name: "Independent grades" })).toBeVisible();
  await expect(page.getByText("mock-grading", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Accept follow-up" }).click();
  await expect(page.getByText("Reviewer accepted")).toBeVisible();
  await page.getByLabel("Follow-up question").fill("Confirm the buyer's pilot timeline");
  await page.getByRole("button", { name: "Save follow-up" }).click();
  await expect(page.getByText("Reviewer edited")).toBeVisible();
  await expect(page.getByLabel("Next action")).toHaveValue("Confirm the buyer's pilot timeline");

  const downloaded = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download brief" }).click();
  const file = await downloaded;
  const brief = await promisify(readFile)((await file.path())!, "utf8");
  expect(brief).toContain("## Independent grading");
  expect(brief).toContain("Confirm the buyer's pilot timeline");

  const visitorContext = await browser.newContext();
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto("/demo");
    await expect(visitor.getByRole("link", { name: "Fieldnote Robotics" })).toBeVisible();
    await expect(visitor.getByText("Private Sample Company")).toHaveCount(0);
    await visitor.getByRole("link", { name: "Fieldnote Robotics" }).click();
    await expect(visitor.getByRole("heading", { name: "Jev follow-up" })).toBeVisible();
    await expect(visitor.getByRole("button", { name: "Accept follow-up" })).toHaveCount(0);

    await visitor.goto(companyPath);
    await visitor.getByLabel("Workspace password").fill(password);
    await visitor.getByRole("button", { name: "Sign in" }).click();
    await expect(visitor.getByRole("heading", { name: "Private Sample Company" })).toBeVisible();
    await expect(visitor.getByLabel("Next action")).toHaveValue("Confirm the buyer's pilot timeline");
  } finally {
    await visitorContext.close();
  }
});
