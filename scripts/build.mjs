// Puts the browser's files together in dist/. `templates` are what a new app starts with, for each agent.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { HOME_FOLDER, UNCOMMITTED } from "../src/shared/home.js";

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
const common = await read("templates/common");
for (const name of ["cordis", "pi"]) {
  const files = { ...common, ...(await read(`templates/${name}`)) };
  const agent = Object.entries(files).filter(([path]) => path.startsWith("agent/"));
  await mkdir(`${fabric}/built-in/${name}/agent`, { recursive: true });
  await writeFile(`${fabric}/built-in/${name}/agent/files.json`, JSON.stringify(Object.fromEntries(agent)));
  await writeFile(`${root}dist/templates/${name}.json`, JSON.stringify(files));
  for (const [path, text] of agent) {
    const to = `${fabric}/built-in/${name}/${path}`;
    await mkdir(to.slice(0, to.lastIndexOf("/")), { recursive: true });
    await writeFile(to, text);
  }
}
await cp(`${root}src/page`, `${root}dist/public`, { recursive: true });
await writeFile(`${root}dist/templates/home.json`, JSON.stringify(await read(HOME_FOLDER.slice(0, -1))));
for (const name of ["own.css", "edit.js", "sign-in.js", "favicon.svg"]) await cp(`${root}src/page/${name}`, `${fabric}/${name}`);
await writeFile(`${root}dist/project.json`, JSON.stringify({ commit: await packProject(`${root}dist/public/project.pack`) }));
const options = { bundle: true, format: "esm", minify: true, target: "es2023", logLevel: "warning" };
await Promise.all([
  build({ ...options, entryPoints: [`${root}src/browser/agent.js`], outfile: `${fabric}/agent.js`, external: ["/_fabric/*"], loader: { ".css": "text" } }),
  build({ ...options, entryPoints: [`${root}src/browser/home-edge.js`], outfile: `${root}dist/public/home-edge.js`, external: ["/_fabric/*"], loader: { ".css": "text" } }),
  build({ ...options, stdin: { contents: 'export * from "cordis";', resolveDir: root }, outfile: `${fabric}/lib/cordis.js` }),
  build({
    ...options,
    stdin: { contents: 'export { Agent } from "@earendil-works/pi-agent-core"; export { createAssistantMessageEventStream } from "@earendil-works/pi-ai";', resolveDir: root },
    outfile: `${fabric}/lib/pi.js`,
    platform: "browser",
  }),
]);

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
