// Adds the agent's files as they are now to the list of those that apps have been given (src/features/agent-updates). Run it after a change
// to templates/blank/agent/ or templates/blank/AGENTS.md: `npm run shipped`. With --history, it also takes in every version in git.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url).pathname,
  list = `${root}src/features/agent-updates/shipped.json`,
  hashOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 24),
  shipped = JSON.parse(await readFile(list, "utf8").catch(() => "{}"));
const add = (path, text) => {
  const all = (shipped[path] ??= []);
  if (!all.includes(hashOf(text))) all.push(hashOf(text));
};
const git = (...args) => execFileSync("git", args, { cwd: root, maxBuffer: 1 << 28 }).toString();
if (process.argv.includes("--history"))
  for (const commit of git("log", "--reverse", "--format=%H", "--", "templates").split("\n").filter(Boolean))
    for (const path of git("ls-tree", "-r", "--name-only", commit, "templates/").split("\n"))
      if (/^templates\/(blank|common|cordis)\/(agent\/.+|AGENTS\.md)$/.test(path)) add(path.split("/").slice(2).join("/"), git("show", `${commit}:${path}`)); // The first agents were in two folders.
const blank = `${root}templates/blank/`;
for (const path of ["AGENTS.md", ...(await readdir(`${blank}agent`, { recursive: true })).filter((name) => /\.\w+$/.test(name)).map((name) => `agent/${name}`)]) add(path, await readFile(blank + path, "utf8"));
await writeFile(list, `${JSON.stringify(Object.fromEntries(Object.entries(shipped).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`);
