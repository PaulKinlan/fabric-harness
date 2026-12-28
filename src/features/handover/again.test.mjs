// An agent that is paired already is let into more. It has a site of its own, because a setup code makes only one admin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useBrowser } from "../../../tests/browser.mjs";
import { agentAt, owner, pair, rpc } from "../../../tests/people.mjs";

const CODE = "a-setup-code-for-the-tests",
  shots = process.env.SHOTS;
useBrowser({ ADMIN_CODE: CODE });
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const send = async (page, text) => {
  await page.getByLabel("Message to the agent").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
};

test("an agent that was paired before works in another app and on the homepage after one tap, with the token it has", async () => {
  const gil = await owner("Gil"),
    { page, call } = gil,
    first = agentAt(gil.app, await pair(gil, gil.id, "Only here")),
    token = await pair(gil, null, "Claude Code"),
    home = agentAt(at.site, token),
    hal = await owner("Hal");
  assert.equal((await call("/api/admin-code", { code: CODE })).status, 200);
  await home("list_files", { app: "home" }, true);
  await page.goto(at.site);
  await page.getByRole("button", { name: "Change this app" }).click();
  await page.getByText("You have 2 agents, but not here yet").waitFor();
  const [small] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Use one here" }).click()]);
  await small.getByText("can change the homepage for everyone").first().waitFor();
  await shot(small, "also-1-offer");
  await small.getByRole("button", { name: "Use Claude Code for the homepage" }).click();
  await small.getByText("“Claude Code” can change the homepage now.").waitFor();
  assert.match(await small.locator("#text").textContent(), /with the token that you have.*_fabric\/mcp, with "home" as the app.*Then wait for what I ask/);
  assert.ok(await small.getByRole("link", { name: "Open in Claude Code" }).isHidden()); // A new one wouldn't have the token.
  await shot(small, "also-2-done");
  await small.getByRole("button", { name: "Close this window" }).click();
  await page.getByRole("button", { name: /^Claude Code/ }).waitFor();
  assert.ok((await home("list_files", { app: "home" })).files["app/page.html"]);
  assert.deepEqual((await home("list_apps")).map(({ app }) => app), ["home", gil.id]);
  await send(page, "Make the footer blue");
  assert.equal((await home("wait_for_request")).request.app, "home");

  // The one for a single app got nothing by that, and nobody gives an agent what isn't theirs.
  await first("list_files");
  const agents = (await call("/_fabric/agents")).body,
    [one, every] = ["Only here", "Claude Code"].map((name) => agents.find((agent) => agent.name === name));
  assert.deepEqual([one.also, every.also], [[], ["home"]]);
  assert.equal((await call("/_fabric/agents/also", { id: one.id, app: hal.id })).status, 403);
  assert.equal((await call("/_fabric/agents/also", { id: one.id })).status, 400);
  assert.equal((await hal.call("/_fabric/agents/also", { id: one.id, app: hal.id })).status, 404);
  assert.equal((await hal.call("/_fabric/agents/also", { id: one.id, app: "home" })).status, 403);
  await page.goto(`${at.site}/_fabric/dashboard`);
  await page.getByText("Can change all your apps, and the site's homepage").waitFor();
  assert.equal((await call("/_fabric/agents/revoke", { id: every.id })).status, 200);
  assert.equal((await rpc(at.site, token, "tools/list")).status, 401);
  assert.deepEqual(gil.problems, []);
});
