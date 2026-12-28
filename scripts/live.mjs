// What Cloudflare runs before it deploys fabric.codes: npm run build:live. When this fails, the version that is live stays.
import { execFileSync, spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { powers } from "./powers.mjs";

const root = new URL("../", import.meta.url).pathname,
  SITE = "https://fabric.codes/_fabric/git"; // Anyone can read it.
const stop = (text) => {
  console.error(`\n${text}`);
  process.exit(1);
};
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const run = (args, env = process.env) => spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", env }).status === 0;

// A change that nobody approved is tested on a branch (docs/self-hosting.md). Nothing in such a build may be able to put it live.
const branch = process.env.WORKERS_CI_BRANCH;
if (branch && branch !== "main") {
  const found = await powers({ env: process.env, root });
  if (found.length) stop(`This build of ${branch} could change the live site: ${found.join(", ")}. Turn off "Builds for Preview branches" in Cloudflare`);
  console.log(`This build of ${branch} can't deploy, and can't push to main. It was given ${process.env.CLOUDFLARE_API_TOKEN ? "a token, and that was asked" : "no token"}`);
}

// The build packs up the whole history, for apps to be forks of.
if (git("rev-parse", "--is-shallow-repository") === "true")
  try {
    git("fetch", "--unshallow", "-q", "origin");
  } catch {
    git("fetch", "--unshallow", "-q", SITE, "main");
  }
if (!run(["scripts/build.mjs"])) stop("The build failed");
const { commit } = JSON.parse(await readFile(`${root}dist/project.json`, "utf8")),
  head = git("rev-parse", "HEAD");
if (commit !== head) stop(`The build is of ${commit}, and not of ${head}`);

// Cloudflare's builds have no browser, so the tests that need one run before a push, with npm test.
const all = [...(await readdir(`${root}tests`)).map((name) => `tests/${name}`), ...(await readdir(`${root}src`, { recursive: true })).map((name) => `src/${name}`)].filter((name) => name.endsWith(".test.mjs")),
  needsBrowser = await Promise.all(all.map(async (name) => /playwright|browser\.mjs/.test(await readFile(root + name, "utf8")))),
  here = all.filter((_, at) => !needsBrowser[at]);
console.log(`Running ${here.length} of ${all.length} test files. The others need a browser: ${all.filter((_, at) => needsBrowser[at]).join(", ")}`);
if (!here.length) stop("There are no tests to run");
// The tests start sites of their own. They get neither Cloudflare's token nor the name of the live Worker.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|WRANGLER_|WORKERS_CI)/.test(name)));
if (!run(["--test", "--test-concurrency=3", ...here], env)) stop("A test failed, so this version doesn't go live");
