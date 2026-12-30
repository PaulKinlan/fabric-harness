// Private-by-default single-app forks (with no-email fallback) and private multi-app sites.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { ask, startSite } from "../../../tests/site.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const SETUP = "a-setup-code-for-private-one",
  ADMIN = "a-setup-code-for-private-many";

async function browserPerson(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } }),
    page = await context.newPage(),
    problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.setDefaultTimeout(12_000);
  const client = await context.newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const signUp = async (name) => {
    await page.getByLabel("New here? Your name").fill(name);
    await page.getByRole("button", { name: "Make a passkey" }).click();
  };
  const call = async (path, body) => {
    if (!page.url().startsWith(`${base}/`)) await page.goto(`${base}/_fabric/access`);
    return page.evaluate(
      async ([path, body]) => {
        const response = await fetch(path, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json().catch(() => ({})) };
      },
      [path, body],
    );
  };
  return { context, page, problems, signUp, call };
}

test("private single-app fork gates app/source/git, supports no-email requests, and owner can toggle privacy", { timeout: 120_000 }, async () => {
  const own = await startSite({ vars: { HOME: "", PRIVATE: "on", SETUP_CODE: SETUP } }),
    browser = await chromium.launch();
  try {
    // 1. Unowned blank app still redirects / -> /_fabric/sign-in?setup.
    const first = await ask(`${own.site}/`, { headers: { accept: "text/html" } });
    assert.equal(first.status, 302);
    assert.equal(first.headers.location, "/_fabric/sign-in?setup");

    // 2. Owner claims the app with SETUP_CODE and sees "Access & privacy" in menu.
    const owner = await browserPerson(browser, own.site);
    await owner.page.goto(`${own.site}/_fabric/sign-in?setup#code=${SETUP}`);
    await owner.signUp("Owner");
    await owner.page.waitForURL(`${own.site}/`);
    await owner.page.getByRole("button", { name: /^Selvedge/ }).click();
    await owner.page.locator("#menu").getByRole("link", { name: "Access & privacy" }).waitFor();

    // 3. Anonymous visitors are blocked from /, /_fabric/source, /_fabric/copy, and /_fabric/git.
    const anonHtml = await ask(`${own.site}/`, { headers: { accept: "text/html" } });
    assert.equal(anonHtml.status, 302);
    assert.equal(anonHtml.headers.location, "/_fabric/access");
    assert.equal((await ask(`${own.site}/_fabric/source`)).status, 401);
    assert.equal((await ask(`${own.site}/_fabric/copy`)).status, 401);
    assert.equal((await ask(`${own.site}/_fabric/git/info/refs?service=git-upload-pack`)).status, 401);

    // 4. Friend creates a passkey, lands on /_fabric/access, submits request without email sending configured.
    const friend = await browserPerson(browser, own.site);
    await friend.page.goto(`${own.site}/_fabric/access`);
    await friend.page.getByRole("link", { name: "Create a passkey or sign in" }).click();
    await friend.signUp("Sam");
    await friend.page.waitForURL(`${own.site}/_fabric/access`);
    await friend.page.getByLabel("Your name").fill("Sam Friend");
    await friend.page.getByLabel("Email address").fill("sam@example.com");
    await friend.page.getByRole("button", { name: "Request access" }).click();
    await friend.page.getByText("Access request submitted for sam@example.com.").waitFor();
    await friend.page.getByText(/Unverified|isn't configured/).first().waitFor();

    // Still blocked until owner approves.
    assert.equal((await friend.call("/_fabric/source")).status, 403);

    // 5. Owner opens /_fabric/access/admin, sees Sam marked Unverified (no mail), and grants access.
    await owner.page.goto(`${own.site}/_fabric/access/admin`);
    await owner.page.locator("#waiting").getByText("sam@example.com").waitFor();
    await owner.page.locator("#waiting").getByText("Unverified (no mail)").waitFor();
    await owner.page.locator("#waiting").getByRole("button", { name: /Grant access/ }).click();
    await owner.page.getByText(/Sam Friend now has access\./).waitFor();

    // Friend can now read /_fabric/source and open /.
    assert.equal((await friend.call("/_fabric/source")).status, 200);
    await friend.page.goto(`${own.site}/`);
    assert.equal(new URL(friend.page.url()).pathname, "/");

    // 6. Owner revokes Sam -> blocked again immediately.
    await owner.page.locator("#approved").getByRole("button", { name: /Revoke for Sam Friend/ }).click();
    await owner.page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
    await owner.page.getByText(/Revoked access for Sam Friend/).waitFor();
    assert.equal((await friend.call("/_fabric/source")).status, 403);

    // 7. Owner turns privacy off -> anonymous can access /, /_fabric/source, and git clone endpoint.
    await owner.page.getByLabel(/Keep this site private/).uncheck();
    await owner.page.locator("#privacy-save").click();
    await owner.page.getByText("Saved. This site is now public.").waitFor();
    assert.equal((await ask(`${own.site}/`, { headers: { accept: "text/html" } })).status, 200);
    assert.equal((await ask(`${own.site}/_fabric/source`)).status, 200);
    assert.equal((await ask(`${own.site}/_fabric/git/info/refs?service=git-upload-pack`)).status, 200);

    assert.deepEqual([...owner.problems, ...friend.problems], []);
  } finally {
    await browser.close();
    await own.stop();
  }
});

test("private multi-app site gates main site, app subdomains, source, and git until approved", { timeout: 120_000 }, async () => {
  const many = await startSite({ vars: { HOME: "localhost", PRIVATE: "on", NEW_APPS_WHO: "approved", MAIL_FROM: "answers@example.com", ADMIN_CODE: ADMIN } }),
    browser = await chromium.launch();
  const mailsTo = (address) => [...many.log().matchAll(/MAIL (\{.*\})/g)].map(([, mail]) => JSON.parse(mail)).filter(({ to }) => to === address);
  const until = async (find) => {
    for (let i = 0; i < 100; i++) {
      const found = await find();
      if (found) return found;
      await new Promise((next) => setTimeout(next, 100));
    }
    assert.fail("Timed out waiting for mail");
  };
  try {
    // 1. Anonymous blocked from /, /_fabric/source, and /_fabric/git.
    const anonHome = await ask(`${many.site}/`, { headers: { accept: "text/html" } });
    assert.equal(anonHome.status, 302);
    assert.equal(anonHome.headers.location, "/_fabric/access");
    assert.equal((await ask(`${many.site}/_fabric/source`)).status, 401);
    assert.equal((await ask(`${many.site}/_fabric/git/info/refs?service=git-upload-pack`)).status, 401);

    // 2. Admin signs in and saves an app (so it has a git repository).
    const admin = await browserPerson(browser, many.site);
    await admin.page.goto(`${many.site}/admin`);
    await admin.page.getByRole("link", { name: "Sign in" }).click();
    await admin.signUp("Ada");
    await admin.page.getByLabel("Setup code").fill(ADMIN);
    await admin.page.getByRole("button", { name: "Become an admin" }).click();
    await admin.page.getByRole("heading", { name: "Today" }).waitFor();
    const made = (await admin.call("/_fabric/start", { title: "Private App" })).body;
    const appOrigin = new URL(made.url).origin;
    const draftCookie = (await ask(made.enter)).headers["set-cookie"][0].split(";")[0];
    const claimUrl = (await ask(`${appOrigin}/_fabric/api/claim`, { body: {}, cookie: draftCookie })).json.url;
    const claim = new URL(claimUrl).hash.slice("#claim=".length);
    const saved = await admin.call("/api/enter", { app: made.id, claim });
    assert.equal(saved.status, 200);

    // App subdomain also blocks anonymous visitors.
    const anonApp = await ask(`${appOrigin}/`, { headers: { accept: "text/html" } });
    assert.equal(anonApp.status, 302);
    assert.equal(anonApp.headers.location, `${many.site}/sign-in?app=${made.id}`);
    assert.equal((await ask(`${appOrigin}/_fabric/source`)).status, 401);
    assert.equal((await ask(`${appOrigin}/_fabric/git/info/refs?service=git-upload-pack`)).status, 401);

    // 3. Unapproved user signs up, is blocked from entering the app, verifies email.
    const bob = await browserPerson(browser, many.site);
    await bob.page.goto(`${many.site}/sign-in`);
    await bob.signUp("Bob");
    await bob.page.waitForURL(`${many.site}/_fabric/access`);
    assert.equal((await bob.call("/api/enter", { app: made.id })).status, 403);
    assert.equal((await bob.call("/_fabric/access/request", { name: "Bob", email: "bob@example.com" })).status, 200);
    const [mail] = await until(() => mailsTo("bob@example.com").length && mailsTo("bob@example.com"));
    const key = new URL(/http\S+\/_fabric\/access\/verify\?key=\S+/.exec(mail.text)[0]).searchParams.get("key");
    assert.equal((await ask(`${many.site}/_fabric/access/verify`, { body: { key } })).status, 200);

    // 4. Admin approves Bob -> Bob can enter and view the app and homepage.
    await admin.page.goto(`${many.site}/admin/access`);
    await admin.page.locator("#waiting").getByText("bob@example.com").waitFor();
    await admin.page.locator("#waiting").getByRole("button", { name: /Grant access/ }).click();
    await admin.page.getByText(/Bob now has access\./).waitFor();

    const entered = await bob.call("/api/enter", { app: made.id });
    assert.equal(entered.status, 200);
    const appCookie = (await ask(entered.body.url)).headers["set-cookie"][0].split(";")[0];
    assert.equal((await ask(`${appOrigin}/_fabric/source`, { cookie: appCookie })).status, 200);
    assert.equal((await ask(`${appOrigin}/`, { cookie: appCookie, headers: { accept: "text/html" } })).status, 200);

    assert.deepEqual([...admin.problems, ...bob.problems], []);
  } finally {
    await browser.close();
    await many.stop();
  }
});
