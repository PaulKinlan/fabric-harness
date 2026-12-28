// What a visitor does on the first page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, make, person, script, useBrowser, useOwn } from "../../../tests/browser.mjs";

useBrowser();

test("a visitor asks the first page's agent for a change, and gets a copy that the agent changes", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one;
  await page.goto(at.site);
  await page.getByRole("link", { name: "Sign in" }).waitFor();
  await one.shot("home-1");
  await page.getByRole("button", { name: "Change this page" }).click();
  await one.shot("home-2-agent");
  await one.say(script({ name: "edit_file", path: "app/page.html", old: "What do you want to make?", new: "What shall we make?" }, "Changed the question."));
  await useOwn(page);
  await page.getByLabel("What shall we make?").waitFor();
  await page.getByText("Changed the question.", { exact: true }).waitFor();
  await one.shot("home-3-copy");
  const copy = new URL(page.url()).origin;
  assert.notEqual(copy, at.site);
  // The copy does what the first page does.
  await page.getByLabel("What shall we make?").fill(script(make, "Made."));
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  assert.ok(![copy, at.site].includes(new URL(page.url()).origin));
  await page.goto(at.site);
  await page.getByLabel("What do you want to make?").waitFor();
  assert.deepEqual(one.problems, []);
});
test("on a phone, the first page has room for its agent", async () => {
  const one = await person();
  await one.page.setViewportSize({ width: 390, height: 800 });
  await one.page.goto(at.site);
  const button = one.page.getByRole("button", { name: "Change this page" }),
    link = await one.page.getByRole("link", { name: "Sign in" }).boundingBox();
  assert.ok(link.x + link.width < (await button.boundingBox()).x);
  await one.shot("phone-home-1");
  await button.click();
  await one.shot("phone-home-2");
});
