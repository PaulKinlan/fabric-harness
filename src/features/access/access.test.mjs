// Full access-request flow: passkey -> email & name verification -> admin approval / decline / revoke,
// plus gating on new apps, draft claims, paired agent make_app, and the site's paid model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, person as visitor, useBrowser } from "../../../tests/browser.mjs";
import { agentAt, pair, person } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";
import { wavHead } from "../../core/shared/sound.js";

const CODE = "a-setup-code-for-access-tests";
useBrowser({ NEW_APPS_WHO: "approved", MAIL_FROM: "answers@example.com", ADMIN_CODE: CODE, SITE_MODEL: "on", SITE_MODEL_EACH: "100" });

const mailsTo = (address) => [...at.log().matchAll(/MAIL (\{.*\})/g)].map(([, mail]) => JSON.parse(mail)).filter(({ to }) => to === address);
const until = async (find) => {
  for (let i = 0; i < 100; i++) {
    const found = await find();
    if (found) return found;
    await new Promise((next) => setTimeout(next, 100));
  }
  assert.fail("Timed out waiting for condition");
};
const question = { messages: [{ role: "user", content: "hello" }] };

test("passkey, email verification, admin approval, decline, revoke, and billing gates", { timeout: 120_000 }, async () => {
  // 1. Anonymous requests are blocked with 401 and signIn URL.
  for (const [path, body] of [
    ["/_fabric/start", {}],
    ["/_fabric/fork", {}],
    ["/_fabric/copy", { from: "https://elsewhere.example" }],
  ]) {
    const res = await ask(`${at.site}${path}`, { body });
    assert.equal(res.status, 401, path);
    assert.ok(res.json.signIn?.includes("/sign-in"), path);
  }

  // 2. Admin becomes admin and creates an app; anonymous callers cannot use the site's paid model.
  const admin = await person("Ada");
  await admin.page.goto(`${at.site}/admin`);
  await admin.page.getByRole("link", { name: "Sign in" }).click();
  await admin.signUp();
  await admin.page.getByLabel("Setup code").fill(CODE);
  await admin.page.getByRole("button", { name: "Become an admin" }).click();
  await admin.page.getByRole("heading", { name: "Today" }).waitFor();

  const adminApp = (await admin.call("/_fabric/start", { title: "Admin App" })).body;
  assert.ok(adminApp.id, JSON.stringify(adminApp));
  const anonModel = await ask(`${new URL(adminApp.url).origin}/_fabric/api/model`, { body: question });
  assert.equal(anonModel.status, 403);
  assert.match(anonModel.json.error, /approved accounts/);
  for (const origin of [at.site, new URL(adminApp.url).origin]) {
    const heard = await ask(`${origin}/_fabric/api/hear`, { body: { audio: "aGk=" } });
    assert.equal(heard.status, 403);
    assert.match(heard.json.error, /approved accounts/);
  }

  // 3. New visitor creates a passkey and is sent straight to /_fabric/access.
  const bob = await person("Bob");
  await bob.page.goto(`${at.site}/sign-in`);
  await bob.signUp();
  await bob.page.waitForURL(`${at.site}/_fabric/access`);
  await bob.page.getByRole("heading", { name: "Request access" }).waitFor();

  // Unapproved account cannot make apps, fork, or use a paired agent to make apps.
  const startBlocked = await bob.call("/_fabric/start", {});
  assert.equal(startBlocked.status, 403);
  assert.equal(startBlocked.body.requestAccess, `${at.site}/_fabric/access`);
  const forkBlocked = await bob.call("/_fabric/fork", {});
  assert.equal(forkBlocked.status, 403);
  assert.equal(forkBlocked.body.requestAccess, `${at.site}/_fabric/access`);
  const bobAgent = agentAt(at.site, await pair(bob, null, "BobAgent"));
  assert.match(await bobAgent("make_app", { title: "Nope" }, true), /doesn't have access yet/);

  // Unapproved account cannot use the site's model on an existing app either.
  const bobEnter = (await bob.call("/api/enter", { app: adminApp.id })).body;
  const bobAppCookie = (await ask(bobEnter.url)).headers["set-cookie"][0].split(";")[0];
  const bobModel = await ask(`${new URL(adminApp.url).origin}/_fabric/api/model`, { body: question, cookie: bobAppCookie });
  assert.equal(bobModel.status, 403);
  const bobState = await ask(`${new URL(adminApp.url).origin}/_fabric/api/state`, { cookie: bobAppCookie });
  assert.equal(bobState.json.siteModel, false);

  // Also check homepage "Request access" link and dashboard notice while unapproved.
  await bob.page.goto(`${at.site}/_fabric/dashboard`);
  await bob.page.locator("#access").waitFor();
  assert.match(await bob.page.locator("#access-note").textContent(), /Verify your email/);

  // 4. Invalid email is rejected server-side.
  const badEmail = await bob.call("/_fabric/access/request", { name: "Bob Smith", email: "not-an-email" });
  assert.equal(badEmail.status, 400);

  // 5. Bob submits his full name (with spam-bait text) and email address on /_fabric/access.
  await bob.page.goto(`${at.site}/_fabric/access`);
  await bob.page.getByLabel("Your name").fill("Bob Smith <b>SPAM-BAIT</b>");
  await bob.page.getByLabel("Email address").fill("Bob.Smith@example.com");
  await bob.page.getByRole("button", { name: "Send verification email" }).click();
  await bob.page.getByText("Verification email sent to bob.smith@example.com.").waitFor();

  const [verifyMail] = await until(() => mailsTo("bob.smith@example.com").length && mailsTo("bob.smith@example.com"));
  // Verification email must NOT echo user-supplied name (prevents spam relay).
  assert.doesNotMatch(verifyMail.subject + verifyMail.text, /SPAM-BAIT|Bob Smith/i);
  const verifyLink = /http\S+\/_fabric\/access\/verify\?key=\S+/.exec(verifyMail.text)[0];
  const key = new URL(verifyLink).searchParams.get("key");

  // 6. Opening the verification link via GET does NOT verify (safe against mail scanners).
  assert.equal((await ask(verifyLink)).status, 200);
  const beforeClick = (await bob.call("/_fabric/access/status")).body;
  assert.equal(beforeClick.request.verified, false);
  assert.equal((await admin.call("/api/admin-access")).body.waiting.length, 0);

  // 7. Clicking "Verify my email" in a separate signed-out browser context works (cross-device friendly).
  const phone = await visitor();
  const phoneErrors = [];
  phone.page.on("pageerror", (error) => phoneErrors.push(error.message));
  await phone.page.goto(verifyLink);
  await phone.page.getByText("bob.smith@example.com").waitFor();
  await phone.page.getByRole("button", { name: "Verify my email" }).click();
  await phone.page.getByText(/is verified/).waitFor();
  // One-time token cannot be reused.
  assert.equal((await ask(`${at.site}/_fabric/access/verify`, { body: { key } })).status, 404);
  assert.deepEqual(phoneErrors, []);

  // 8. Admin sees badge count 1 on Access and approves Bob at /admin/access.
  await admin.page.goto(`${at.site}/admin`);
  const bar = admin.page.getByRole("navigation", { name: "Site" });
  await bar.locator(".under").getByRole("link", { name: /Access/ }).getByText("1", { exact: true }).waitFor();
  await bar.locator(".under").getByRole("link", { name: /Access/ }).click();
  await admin.page.waitForURL(`${at.site}/admin/access`);
  await admin.page.locator("#waiting").getByText("bob.smith@example.com").waitFor();
  await admin.page.locator("#waiting").getByText("Bob Smith <b>SPAM-BAIT</b>").waitFor();

  await admin.page.locator("#waiting").getByRole("button", { name: /Grant access/ }).click();
  await admin.page.getByText(/now has access\./).waitFor();
  await bar.locator(".count").first().waitFor({ state: "detached" });

  // Approval notification email sent.
  await until(() => mailsTo("bob.smith@example.com").length === 2);
  assert.match(mailsTo("bob.smith@example.com")[1].subject, /You have access/);

  // 9. Bob can now make an app, use the site's model, and use paired agent make_app.
  const bobApp = (await bob.call("/_fabric/start", { title: "Bob App" })).body;
  assert.ok(bobApp.id, JSON.stringify(bobApp));
  const bobAppEntered = (await ask(bobApp.enter)).headers["set-cookie"][0].split(";")[0];
  const bobModelOk = await ask(`${new URL(bobApp.url).origin}/_fabric/api/model`, { body: question, cookie: bobAppEntered });
  assert.equal(bobModelOk.status, 200, bobModelOk.text);
  assert.deepEqual((await ask(`${new URL(bobApp.url).origin}/_fabric/api/hear`, { body: { audio: Buffer.concat([wavHead(32_000), Buffer.alloc(32_000)]).toString("base64") }, cookie: bobAppEntered })).json, { said: [{ at: 1.2, text: "Make it blue." }] });
  const madeByAgent = await bobAgent("make_app", { title: "Agent App" });
  assert.equal(madeByAgent.title, "Agent App");

  // 10. Admin revokes Bob's access via confirmation dialog; Bob is blocked again immediately.
  await admin.page.locator("#approved").getByRole("button", { name: /Revoke for Bob/ }).click();
  await admin.page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
  await admin.page.getByText(/Revoked access for Bob/).waitFor();
  assert.equal((await bob.call("/_fabric/start", {})).status, 403);
  assert.equal((await ask(`${new URL(bobApp.url).origin}/_fabric/api/model`, { body: question, cookie: bobAppEntered })).status, 403);

  // 11. Second user (Eve) requests access and is declined.
  const eve = await person("Eve");
  await eve.page.goto(`${at.site}/sign-in`);
  await eve.signUp();
  await eve.page.waitForURL(`${at.site}/_fabric/access`);
  assert.equal((await eve.call("/_fabric/access/request", { name: "Eve", email: "eve@example.com" })).status, 200);
  const [eveMail] = await until(() => mailsTo("eve@example.com").length && mailsTo("eve@example.com"));
  const eveKey = new URL(/http\S+\/_fabric\/access\/verify\?key=\S+/.exec(eveMail.text)[0]).searchParams.get("key");
  assert.equal((await ask(`${at.site}/_fabric/access/verify`, { body: { key: eveKey } })).status, 200);

  await admin.page.reload();
  await admin.page.locator("#waiting").getByText("eve@example.com").waitFor();
  await admin.page.locator("#waiting").getByRole("button", { name: /Decline for Eve/ }).click();
  await admin.page.getByRole("dialog").getByRole("button", { name: "Decline" }).click();
  await admin.page.getByText(/Declined Eve/).waitFor();
  assert.equal((await eve.call("/_fabric/start", {})).status, 403);

  // Verify audit trail captured approve, revoke, and decline.
  const trail = (await admin.call("/api/admin")).body.audit;
  for (const action of ["access.approve", "access.revoke", "access.decline"]) assert.ok(trail.some((one) => one.action === action), action);

  // Rate limit: 4th verification email request for Bob today is refused with 429 (used 1 so far, 2 more allowed, 4th blocked).
  assert.equal((await bob.call("/_fabric/access/request", { name: "Bob", email: "bob2@example.com" })).status, 200);
  assert.equal((await bob.call("/_fabric/access/request", { name: "Bob", email: "bob3@example.com" })).status, 200);
  assert.equal((await bob.call("/_fabric/access/request", { name: "Bob", email: "bob4@example.com" })).status, 429);

  assert.deepEqual([...admin.problems, ...bob.problems, ...eve.problems], []);
});
