// Making an app when only accounts can: the person signs in on the way, and what they asked for goes with them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, person, useBrowser } from "../../../tests/browser.mjs";

useBrowser({ NEW_APPS_WHO: "account" });

const site = () => new URL(at.site).origin,
  // A refused fetch is how signing in starts, and the browser says so on the console.
  unexpected = (one) => one.problems.filter((text) => !/^Failed to load resource/.test(text));

test("a visitor signs in to make an app, and the first page makes it with what was typed", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one;
  await one.passkeys();
  await page.goto(at.site);
  await page.getByLabel("What do you want to make?").fill("A list of the books I lent out");
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByLabel("New here? Your name").fill("Nia");
  await page.getByRole("button", { name: "Make a passkey" }).click();
  // Back on the first page, now signed in, it makes the app by itself, with the wish.
  await page.waitForURL((url) => url.origin !== site(), { timeout: 30_000 });
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByText("A list of the books I lent out").waitFor();
  assert.deepEqual(unexpected(one), []);
});

test("a file that is too large for the session goes along too", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one;
  await one.passkeys();
  await page.goto(at.site);
  const large = [1, 2, 3, 4, 5].map((n) => ({ name: `part-${n}.bin`, mimeType: "application/zip", buffer: Buffer.alloc(1_400_000, n) }));
  await page.locator("#start").getByLabel("Files to add").setInputFiles(large);
  await page.getByRole("button", { name: "Remove part-5.bin" }).waitFor();
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByLabel("New here? Your name").fill("Pim");
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.waitForURL((url) => url.origin !== site(), { timeout: 30_000 });
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.locator(".mine").getByText("part-5.bin").waitFor();
  assert.deepEqual(unexpected(one), []);
});

test("files that the browser can't keep are asked for again, and the words stay", { timeout: 60_000 }, async () => {
  const { page, passkeys } = await person();
  await passkeys();
  await page.addInitScript(() => (IDBFactory.prototype.open = () => { throw new DOMException("No", "SecurityError"); }));
  await page.goto(at.site);
  await page.locator("#start").getByLabel("Files to add").setInputFiles({ name: "trip.csv", mimeType: "text/csv", buffer: Buffer.from("tent,2\n") });
  await page.getByLabel("What do you want to make?").fill("A packing list");
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByLabel("New here? Your name").fill("Rae");
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.getByText("Your files couldn't be kept while you signed in").waitFor();
  assert.equal(new URL(page.url()).origin, site());
  assert.equal(await page.getByLabel("What do you want to make?").inputValue(), "A packing list");
});

test("a copy of the first page sends its visitor to sign in, and the wish goes along", { timeout: 60_000 }, async () => {
  const two = await person(),
    { page } = two;
  await two.passkeys();
  await page.goto(`${at.site}/sign-in`);
  await page.getByLabel("New here? Your name").fill("Ola");
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.waitForURL(`${at.site}/`);
  const made = await page.evaluate(async () => (await fetch("/_fabric/fork", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json());
  await page.goto(made.enter);
  const copy = new URL(page.url()).origin;
  assert.notEqual(copy, site());
  await page.getByLabel("What do you want to make?").fill("Something for my cat");
  await page.getByRole("button", { name: "Make it" }).click();
  // The account is on the main site, so it goes there, signed in already, and makes the app with the wish.
  await page.waitForURL((url) => ![copy, site()].includes(url.origin), { timeout: 30_000 });
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByText("Something for my cat").waitFor();
  assert.deepEqual(unexpected(two), []);
});

test("the copy page sends a visitor to sign in", { timeout: 60_000 }, async () => {
  const three = await person(),
    { page } = three;
  await page.goto(`${at.site}/_fabric/copy?from=https://elsewhere.example`);
  await page.getByRole("button", { name: "Make my own copy" }).click();
  await page.waitForURL((url) => url.pathname === "/sign-in" && url.searchParams.get("back") === "/_fabric/copy?from=https%3A%2F%2Felsewhere.example");
  await page.getByLabel("New here? Your name").waitFor();
  assert.deepEqual(unexpected(three), []);
});
