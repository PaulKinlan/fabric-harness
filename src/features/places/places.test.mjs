// The same places in the menu and in the bar, for a visitor, someone with an app, and an admin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useBrowser } from "../../../tests/browser.mjs";
import { owner } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";
import { startBuilds } from "../changes/stand-in.mjs";

const CODE = "a-setup-code-for-the-tests",
  cloudflare = await startBuilds();
useBrowser({ ADMIN_CODE: CODE, ...cloudflare.env });
test.after(() => cloudflare.stop());

const texts = (links) => links.evaluateAll((all) => all.map((one) => one.textContent.trim()));
let ada; // An admin, once the second test made one.
async function menuOf(page) {
  await page.getByRole("button", { name: /^Selvedge/ }).click();
  const nav = page.locator("#menu nav.places");
  await nav.waitFor();
  return nav;
}

test("a visitor finds the way home, and nothing more", async () => {
  const made = (await ask(`${at.site}/_fabric/start`, { body: {} })).json,
    places = (await ask(`${new URL(made.url).origin}/_fabric/places`)).json;
  assert.deepEqual(places, [{ href: `${at.site}/`, text: "Home" }]);
  assert.deepEqual((await ask(`${at.site}/_fabric/places`)).json, places);
  assert.deepEqual((await ask(`${at.site}/_fabric/places/waiting`)).json, {});
});

test("an admin gets from an app to what waits, and around the site from there", { timeout: 120_000 }, async () => {
  ada = await owner("Ada");
  const { page, call, app, problems } = ada,
    bar = page.getByRole("navigation", { name: "Site" });
  await page.goto(`${app}/`);
  let menu = await menuOf(page);
  assert.deepEqual(await texts(menu.getByRole("link")), ["Home", "Dashboard"]);
  assert.equal((await call("/api/admin-code", { code: CODE })).status, 200);
  const { body } = await call("/api/changes/files");
  assert.equal((await call("/api/changes", { base: body.commit, title: "One more line", files: { "CONTRIBUTING.md": `${body.files["CONTRIBUTING.md"]}\nThe end.\n` } })).status, 200);

  // In the menu of the admin's own app, and one tap from there.
  await page.goto(`${app}/`);
  menu = await menuOf(page);
  await menu.getByText("1", { exact: true }).waitFor();
  assert.deepEqual(await texts(menu.getByRole("link")), ["Home", "Dashboard", "Admin", "Changes to approve 1"]);
  await menu.getByRole("link", { name: "Changes to approve" }).click();
  await page.waitForURL(`${at.site}/admin/changes`);
  await page.getByRole("heading", { name: "One more line" }).waitFor();
  await bar.locator(".under").getByText("1", { exact: true }).waitFor();
  assert.equal(await bar.locator('.under [aria-current="page"]').textContent(), "Changes1");

  // Discarding it takes the number away.
  await page.getByRole("button", { name: "Discard" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard" }).click();
  await bar.locator(".count").first().waitFor({ state: "detached" });

  await bar.getByRole("link", { name: "Accounts" }).click();
  await page.getByRole("heading", { name: "Accounts" }).waitFor();
  // The page scrolls there once it has the list of models too, which can be after the heading shows.
  await page.waitForFunction(() => document.querySelector("#people-title").getBoundingClientRect().top < innerHeight);
  assert.equal(await bar.locator('.under [aria-current="page"]').textContent(), "Accounts");
  await bar.getByRole("link", { name: "Dashboard" }).click();
  await page.getByRole("heading", { name: "Your apps" }).waitFor();
  assert.equal(await bar.locator('[aria-current="page"]').textContent(), "Dashboard");

  // Pages that had no way out, or only one, have the bar too.
  for (const path of [`${at.site}/_fabric/pair`, `${app}/_fabric/history`, `${app}/_fabric/inbox`]) {
    await page.goto(path);
    await bar.getByRole("link", { name: "Admin" }).waitFor();
    assert.deepEqual(await texts(bar.getByRole("link")), ["Home", "Dashboard", "Admin"], path);
  }
  await bar.getByRole("link", { name: "Home" }).click();
  await page.waitForURL(`${at.site}/`);
  menu = await menuOf(page);
  assert.equal(await page.locator("#menu h2").textContent(), "Home");
  assert.deepEqual(problems, []);
});

test("someone else's app doesn't learn that its visitor is an admin", { timeout: 60_000 }, async () => {
  const eve = await owner("Eve"),
    { page } = ada;
  await page.goto(`${at.site}/sign-in?app=${eve.id}`);
  await page.locator("#go").click();
  await page.waitForURL(`${eve.app}/**`);
  const get = (path) => page.evaluate(async (path) => (await fetch(path)).json(), path);
  assert.equal((await get("/_fabric/api/state")).user.name, "Ada");
  assert.deepEqual((await get("/_fabric/places")).map((one) => one.text), ["Home", "Dashboard"]);
  assert.deepEqual((await get("/_fabric/api/state")).places.map((one) => one.text), ["Home", "Dashboard"]);
  assert.deepEqual(await get("/_fabric/places/waiting"), {});
});
