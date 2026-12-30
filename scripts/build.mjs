// Puts the browser's files together in dist/. `templates` are what a new app and the homepage start with.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { HOME_FOLDER, UNCOMMITTED } from "../src/core/shared/home.js";

const root = new URL("../", import.meta.url).pathname;
const read = async (folder) => {
  const files = {};
  for (const entry of await readdir(root + folder, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) {
      const path = `${entry.parentPath}/${entry.name}`;
      files[path.slice((root + folder).length + 1)] = await readFile(path, "utf8");
    }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
};

await rm(`${root}dist`, { recursive: true, force: true });
await mkdir(`${root}dist/templates`, { recursive: true });
const fabric = `${root}dist/public/_fabric`;
const blank = await read("templates/blank"),
  agent = Object.entries(blank).filter(([path]) => path.startsWith("agent/"));
await writeFile(`${root}dist/templates/blank.json`, JSON.stringify(blank));
await mkdir(`${fabric}/built-in/agent`, { recursive: true });
await writeFile(`${fabric}/built-in/agent/files.json`, JSON.stringify(Object.fromEntries(agent)));
for (const [path, text] of agent) {
  const to = `${fabric}/built-in/${path}`;
  await mkdir(to.slice(0, to.lastIndexOf("/")), { recursive: true });
  await writeFile(to, text);
}

// The features: every folder in src/features/ that has a server.js. Each file in its page/ is served at /_fabric/page/<feature>/, except
// for the pages themselves, which the server sends with a policy.
const names = (await readdir(`${root}src/features`, { withFileTypes: true })).filter((one) => one.isDirectory() && existsSync(`${root}src/features/${one.name}/server.js`)).map((one) => one.name).sort();
const having = (file) => names.filter((name) => existsSync(`${root}src/features/${name}/${file}`));
const pages = {},
  scripts = [];
for (const [name, folder] of [["core", "src/core/page"], ...having("page").map((name) => [name, `src/features/${name}/page`])])
  for (const [path, text] of Object.entries(await read(folder))) {
    if (path.endsWith(".html")) pages[`${name}/${path.slice(0, -5)}`] = text;
    else if (path.endsWith(".js")) scripts.push({ in: `${root}${folder}/${path}`, out: `${name}/${path.slice(0, -3)}` });
    else {
      await mkdir(`${fabric}/page/${name}`, { recursive: true });
      await writeFile(`${fabric}/page/${name}/${path}`, text);
    }
  }
for (const name of ["own.css", "favicon.svg"]) await cp(`${root}src/core/page/${name}`, `${fabric}/${name}`);

await writeFile(`${root}dist/templates/home.json`, JSON.stringify(await read(HOME_FOLDER.slice(0, -1))));
await writeFile(`${root}dist/pages.json`, JSON.stringify(pages));
await writeFile(`${root}dist/assets.json`, "{}"); // Written for real once the browser's files are built.

// The lists of what the features have. Nobody writes these by hand.
const listOf = (files) => files.map((name, at) => `import f${at} from "../src/features/${name}";\n`).join("");
await writeFile(`${root}dist/features.js`, `${listOf(names.map((name) => `${name}/server.js`))}export const features = { ${names.map((name, at) => `${JSON.stringify(name)}: f${at}`).join(", ")} };\n`);
await writeFile(`${root}dist/objects.js`, `${having("objects.js").map((name) => `export * from "../src/features/${name}/objects.js";\n`).join("")}export {};\n`);
const edges = having("edge.js");
await writeFile(`${root}dist/edge.js`, `${listOf(edges.map((name) => `${name}/edge.js`))}export default [${edges.map((_, at) => `...f${at}`).join(", ")}];\n`);

await writeFile(`${root}dist/project.json`, JSON.stringify({ commit: await packProject(`${root}dist/public/project.pack`) }));
const options = { bundle: true, format: "esm", minify: true, target: "es2023", logLevel: "warning" };
// The files that pages share go first, so that the page's scripts can name the version of the agent's script too.
await Promise.all([
  build({ ...options, entryPoints: [`${root}src/core/edge/agent.js`], outfile: `${fabric}/agent.js`, external: ["/_fabric/*"], loader: { ".css": "text" } }),
  checkFeatures(),
  build({ ...options, entryPoints: [`${root}src/core/edge/compose.js`], outfile: `${fabric}/lib/compose.js`, loader: { ".css": "text" } }),
  build({ ...options, stdin: { contents: 'export * from "cordis";', resolveDir: root }, outfile: `${fabric}/lib/cordis.js` }),
]);
await writeFile(`${root}dist/assets.json`, JSON.stringify(await hashAssets()));
await build({ ...options, entryPoints: scripts, outdir: `${fabric}/page`, external: ["/_fabric/*"], loader: { ".css": "text" } });
// Every browser file gets a version in the addresses that name it, so a browser can keep it for good, and a new deploy is a new address.
const assets = await hashAssets();
await writeFile(`${root}dist/assets.json`, JSON.stringify(assets));
const versioned = (html) => html.replace(/(src|href)="(\/_fabric\/([^"?#]+))"/g, (whole, attr, url, name) => (assets[name] ? `${attr}="${url}?v=${assets[name]}"` : whole));
for (const [name, html] of Object.entries(pages)) pages[name] = versioned(html);
await writeFile(`${root}dist/pages.json`, JSON.stringify(pages));

/** A short hash for each built file under /_fabric, by its path there. */
async function hashAssets() {
  const found = {},
    walk = async (folder, prefix = "") => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const path = `${folder}/${entry.name}`, name = `${prefix}${entry.name}`;
        if (entry.isDirectory()) {
          if (name !== "built-in") await walk(path, `${name}/`);
        } else if (entry.isFile() && !name.endsWith("files.json")) found[name] = createHash("sha256").update(await readFile(path)).digest("hex").slice(0, 16);
      }
    };
  await walk(fabric);
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Puts the features together once here, so that two that have the same address, table or method stop the build and not the site. */
async function checkFeatures() {
  const folder = await mkdtemp(`${tmpdir()}/selvedge-check-`);
  try {
    await build({
      ...options,
      minify: false,
      platform: "node",
      outfile: `${folder}/site.mjs`,
      banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
      entryPoints: [`${root}src/core/worker.js`],
      plugins: [
        {
          name: "workers",
          setup(on) {
            on.onResolve({ filter: /^cloudflare:/ }, ({ path }) => ({ path, namespace: "workers" }));
            on.onLoad({ filter: /.*/, namespace: "workers" }, () => ({ contents: "export class DurableObject {} export class WorkerEntrypoint {} export class RpcTarget {} export const waitUntil = () => {}, env = {};" }));
          },
        },
      ],
    });
    const classes = await import(`${folder}/site.mjs`);
    for (const [name, given] of Object.entries(classes)) if (name !== "default" && typeof given !== "function") throw new Error(`A feature's objects.js exports ${name}. Only classes can be there`);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Selvedge's own repository as one pack file, which the site puts into Artifacts for apps to be forks of. Gives its newest commit.
 * It has what is committed, so a change that isn't yet runs here, but isn't in a new app's repository. The homepage is an exception,
 * because the site shows it from this repository.
 */
async function packProject(to) {
  const git = (args, { env, input } = {}) => execFileSync("git", args, { cwd: root, env: { ...process.env, ...env }, input, maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "pipe"] });
  const text = (...given) => git(...given).toString().trim();
  let own = false;
  try {
    own = text(["rev-parse", "--show-prefix"]) === "";
  } catch {
    // Not a clone.
  }
  // Cloudflare's builds may clone without the history, and the site's repository couldn't take in the next deploy then.
  if (own && process.env.WORKERS_CI && text(["rev-parse", "--is-shallow-repository"]) === "true") git(["fetch", "--unshallow", "-q", "origin"]);
  // The fixed name and date make a commit from here the same each time.
  const who = { NAME: "Selvedge", EMAIL: "agent@selvedge.invalid", DATE: "2026-01-01T00:00:00Z" },
    env = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((role) => Object.entries(who).map(([name, value]) => [`GIT_${role}_${name}`, value])));
  let commit;
  const folder = await mkdtemp(`${tmpdir()}/selvedge-git-`);
  try {
    let tree;
    if (own) {
      const index = { env: { GIT_INDEX_FILE: `${folder}/index` } };
      git(["read-tree", "HEAD"], index);
      git(["add", "-A", "--", HOME_FOLDER], index);
      tree = text(["write-tree"], index);
    }
    if (own && text(["rev-parse", "--is-shallow-repository"]) === "false")
      commit = tree === text(["rev-parse", "HEAD^{tree}"]) ? text(["rev-parse", "HEAD"]) : text(["commit-tree", tree, "-p", "HEAD", "-m", UNCOMMITTED], { env });
    else {
      // A download, or a clone without its history: one commit that holds all of it.
      if (!own) {
        Object.assign(env, { GIT_DIR: folder, GIT_WORK_TREE: root });
        git(["init", "-q"], { env });
        git(["add", "-A"], { env });
        tree = text(["write-tree"], { env });
      }
      commit = text(["commit-tree", tree, "-m", "Selvedge"], { env });
    }
    await writeFile(to, git(["pack-objects", "--revs", "--stdout", "-q"], { env, input: `${commit}\n` }));
    return commit;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
