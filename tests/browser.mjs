// For tests in a real browser: a site with a model that follows a script, and people who use it.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { after, before } from "node:test";
import { startRouter, startSite } from "./site.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.env.SHOTS;
/** The site of this test file. */
export let at;
let browser, router;
export function useBrowser(vars = {}) {
  before(
    async () => {
      router = await startRouter();
      at = await startSite({ vars: { ROUTER: router.address, SITE_MODEL: "on", SITE_MODEL_EACH: "10000", SITE_MODEL_ALL: "10000", ...vars } });
      browser = await chromium.launch();
      if (shots) await mkdir(shots, { recursive: true });
    },
    { timeout: 90_000 },
  );
  after(async () => {
    await browser?.close();
    await at?.stop();
    router?.stop();
  });
}

export const script = (...steps) => `Do this.\n\`\`\`script\n${JSON.stringify(steps)}\n\`\`\``;
export const LIST = `const escape = (text) => String(text).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
export default {
  async fetch(request, { store }) {
    const url = new URL(request.url);
    if (request.method === "POST") {
      const form = await request.formData();
      if (form.get("remove")) await store.delete(form.get("remove"));
      else await store.put("item:" + crypto.randomUUID(), form.get("item"));
      return Response.redirect(new URL("/", url), 303);
    }
    const items = await store.list("item:");
    return new Response("<!doctype html><title>Packing</title><h1>Packing list</h1><ul>" + items.map(([key, text]) => "<li>" + escape(text) + "<form method=post><button name=remove value='" + key + "'>Remove " + escape(text) + "</button></form></li>").join("") + "</ul><form method=post><label>Item <input name=item></label><button>Add</button></form><button id=q>Ask</button><button id=u>Undo</button><script>q.onclick = async () => { try { q.textContent = await selvedge.ask('hi') } catch (e) { q.textContent = e.message } }; u.onclick = async () => { await selvedge.undo(); location.reload() }</script>", { headers: { "content-type": "text/html; charset=utf-8" } });
  },
  async share({ store }) { return { items: await store.list("item:") }; },
  async seed({ items = [] }, { store }) { for (const [key, text] of items) await store.put(key, text); },
};`;
export const make = { name: "write_file", path: "app/index.js", content: LIST };

export async function person() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } }),
    page = await context.newPage(),
    problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.setDefaultTimeout(12_000);
  const say = async (text) => {
    await page.getByLabel("Message to the agent").fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).click();
  };
  const menu = async () => {
    await page.getByRole("button", { name: /^Selvedge/ }).click();
    await page.locator("#menu").getByRole("heading").first().waitFor();
  };
  const passkeys = async () => {
    const client = await context.newCDPSession(page);
    await client.send("WebAuthn.enable");
    await client.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  };
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
  return { context, page, problems, say, menu, passkeys, shot };
}
/** A copy doesn't offer the site's account. */
export async function useOwn(page) {
  await page.getByRole("button", { name: "Use my own account" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Start on this site's account" }).count(), 0);
  await page.getByRole("button", { name: "Use my own account" }).click();
}
export async function newApp(one, harness, wish) {
  const { page } = one;
  await page.goto(at.site);
  await page.getByLabel("What should this page be?").fill(wish);
  await page.getByLabel(harness === "pi" ? "pi" : "DeepSeek", { exact: true }).check();
  await one.shot(`${harness}-1-start`);
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
}
