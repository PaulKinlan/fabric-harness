// Puts this app on your own Cloudflare: npm run deploy -- [--name my-app] [--bring '<move code>']
// The first time, it also makes a setup code, and prints a link that makes you the app's owner.
// Cloudflare's own builds run it too, after the deploy button and after each push to the repository that the button made.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename } from "node:path";
import { parseArgs } from "node:util";

const root = new URL("../", import.meta.url).pathname;
const stop = (text) => {
  console.error(`\n${text}`);
  process.exit(1);
};
const run = (args, options) => spawnSync(process.execPath, [`${root}node_modules/wrangler/bin/wrangler.js`, ...args], { cwd: root, encoding: "utf8", ...options });

if (process.env.WORKERS_CI) {
  // The name and the setup code were given in Cloudflare, and wrangler knows the name there by itself.
  execFileSync(process.execPath, [`${root}scripts/build.mjs`], { cwd: root, stdio: "inherit" });
  process.exit(run(["deploy", "--env="], { stdio: "inherit" }).status ?? 1);
}

let values;
try {
  ({ values } = parseArgs({ options: { name: { type: "string" }, bring: { type: "string" } } }));
} catch (error) {
  stop(`${error.message}\nUse: npm run deploy -- [--name my-app] [--bring '<move code>']`);
}
const name =
  values.name ??
  basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
if (!/^[a-z0-9][a-z0-9-]{0,53}$/.test(name)) stop(`"${name}" can't be the name of a Worker. Choose one with --name, from lower case letters, digits and hyphens`);
if (name === "selvedge") stop("fabric.codes itself is called selvedge. Choose another name with --name");
let move;
if (values.bring) {
  if (!URL.canParse(values.bring) || !new URL(values.bring).hash) stop("That isn't a whole move code. Put it between single quotes");
  move = values.bring;
}
try {
  if (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()) stop("There are changes that aren't committed, and the app's repository on the site wouldn't have them. Commit them first");
} catch {
  // Not a clone. The build handles that.
}

execFileSync(process.execPath, [`${root}scripts/build.mjs`], { cwd: root, stdio: "inherit" });

// A Worker with this name that isn't an app of ours would be replaced.
const kept = run(["secret", "list", "--name", name, "--format", "json"]);
if (kept.error) stop("Wrangler isn't here. Run `npm install` first");
let first = false;
if (kept.status === 0) {
  if (!JSON.parse(kept.stdout.slice(kept.stdout.indexOf("["))).some((one) => one.name === "SETUP_CODE"))
    stop(`Your Cloudflare account has a Worker called ${name} already, and it isn't one of these apps. Choose another name with --name`);
} else if (/does not exist|not found|10007|10090/i.test(kept.stdout + kept.stderr)) first = true;
else stop(`${kept.stderr || kept.stdout}\nIf you aren't signed in, run \`npx wrangler login\` first`);

const folder = await mkdtemp(`${tmpdir()}/selvedge-deploy-`),
  code = first ? randomBytes(18).toString("base64url") : null;
let site;
try {
  const args = ["deploy", "--env=", "--name", name]; // The empty environment is the settings at the top of wrangler.jsonc.
  if (first) {
    await writeFile(`${folder}/secrets.json`, JSON.stringify({ SETUP_CODE: code }), { mode: 0o600 });
    args.push("--secrets-file", `${folder}/secrets.json`);
  }
  const { status } = run(args, { stdio: "inherit", env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: `${folder}/output` } });
  if (status) stop("The deploy failed, and wrangler says why above");
  const done = (await readFile(`${folder}/output`, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find((one) => one.type === "deploy");
  site = done?.targets?.map((target) => (target.startsWith("http") ? target : `https://${target}`)).find((target) => URL.canParse(target) && !target.includes("*"));
} finally {
  await rm(folder, { recursive: true, force: true });
}
if (first) console.log(`\nThe setup code is ${code}`);
if (!site) stop("The app is deployed, but wrangler didn't say at which address. Open /_fabric/sign-in?setup there to make it yours");
site = new URL(site).origin;

// A new address can take a moment to work.
let up = false;
for (let i = 0; i < 40 && !up; i++) {
  up = await fetch(`${site}/_fabric/account/me`, { signal: AbortSignal.timeout(20_000) }).then((answer) => answer.ok, () => false);
  if (!up) await new Promise((next) => setTimeout(next, 3000));
}
const link = `${site}/_fabric/sign-in?setup#code=${code}`;
if (!up) stop(`${site} doesn't answer yet. ${first ? `Try this link in a few minutes, to make the app yours: ${link}` : "Try it in a few minutes"}${move ? "\nThe app's data didn't come along yet. Once you are the owner, choose “Bring an app here” in the menu" : ""}`);
if (move && !first) console.log("\nThis isn't the first deploy, so the move code wasn't used. In the app's menu, its owner can bring an app to a site that is still empty.");
else if (move) {
  const answer = await fetch(`${site}/_fabric/api/bring`, { method: "POST", headers: { "content-type": "application/json", origin: site }, body: JSON.stringify({ code: move, setup: code }) }),
    said = await answer.json().catch(() => ({}));
  if (answer.ok) console.log(`\n“${said.title}” is here, with its history and data.${said.problem ? ` But it doesn't start: ${said.problem}` : ""}`);
  else console.log(`\nThe app's data didn't come along: ${said.error ?? answer.status}`);
}
console.log(first ? `\nOpen this once, to make the app yours with a passkey:\n${link}\n` : `\n${site} has the new version.\n`);
