// Changes to Selvedge itself that nobody has approved yet. Each is a branch of Selvedge's own repository, and nothing else is kept.
import { random, Refused } from "../../core/core.js";
import { withRepo } from "../../core/git.js";
import { bringProject, PROJECT } from "../../core/project.js";
import { checkFiles } from "../../core/shared/merge.js";

const BRANCH = "change/",
  NAME = /^change\/[a-z0-9-]{1,60}$/,
  AUTHOR = { name: "Selvedge", email: "agent@selvedge.invalid" },
  MOST = 400_000; // Characters in one file.
const line = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

async function open(env, use) {
  await bringProject(env);
  return withRepo(env, PROJECT, use);
}
async function tipsOf(repo) {
  const refs = await repo.git("listServerRefs", { prefix: `refs/heads/${BRANCH}` });
  return new Map(refs.map(({ ref, oid }) => [ref.slice("refs/heads/".length), oid]).filter(([name]) => NAME.test(name)));
}
const fetchBranch = (repo, name) => repo.git("fetch", { ref: name, singleBranch: true, tags: false });
/** The newest commit of one change, which is then in the clone. */
async function tipOf(repo, name) {
  const tip = NAME.test(name) && (await tipsOf(repo)).get(name);
  if (!tip) throw new Refused(404, "There is no such change. It may be approved or discarded already");
  await fetchBranch(repo, name);
  return tip;
}

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** A file's text, null when it isn't there, or undefined when it isn't text that can be shown. */
async function textOf(entry) {
  if (!entry) return null;
  const bytes = await entry.content();
  if (bytes.length > MOST) return undefined;
  try {
    const text = decoder.decode(bytes);
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}
async function allText(repo, oid) {
  const files = {};
  await repo.git("walk", {
    trees: [repo.tree(oid)],
    async map(path, [entry]) {
      if ((await entry.type()) !== "blob") return;
      const text = await textOf(entry);
      if (text !== undefined) files[path] = text;
    },
  });
  return files;
}
/** What differs between two commits: [{ path, before, after }]. */
async function differences(repo, one, other) {
  const files = [];
  await repo.git("walk", {
    trees: [repo.tree(one), repo.tree(other)],
    async map(path, [a, b]) {
      if (path === ".") return;
      if ((await a?.oid()) === (await b?.oid()) && (await a?.mode()) === (await b?.mode())) return null;
      const kinds = [await a?.type(), await b?.type()];
      if (!kinds.includes("blob")) return;
      const [before, after] = await Promise.all([a, b].map((entry, at) => (kinds[at] === "blob" ? textOf(entry) : null)));
      files.push(before === undefined || after === undefined || before === after ? { path, unseen: true } : { path, before, after });
    },
  });
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}
/** Every open change: { name, commit, title, at, files }. */
export const listChanges = (env) =>
  open(env, async (repo) => {
    const main = await repo.head(),
      changes = [];
    for (const [name, commit] of await tipsOf(repo)) {
      await fetchBranch(repo, name);
      const parted = await repo.parting(main, commit);
      if (!parted || parted === commit) continue; // It is in main.
      const { commit: about } = await repo.git("readCommit", { oid: commit });
      changes.push({ name, commit, title: about.message.trim(), at: about.author.timestamp * 1000, files: await differences(repo, parted, commit) });
    }
    return changes.sort((a, b) => b.at - a.at);
  });

/** How many wait. It looks at less than listChanges() does. */
export const countChanges = (env) =>
  open(env, async (repo) => {
    const main = await repo.head();
    let count = 0;
    for (const [name, commit] of await tipsOf(repo)) {
      await fetchBranch(repo, name);
      const parted = await repo.parting(main, commit);
      if (parted && parted !== commit) count++;
    }
    return count;
  });

/** All of Selvedge's text files, in the newest version or in a change. */
export const filesOf = (env, name) =>
  open(env, async (repo) => {
    const commit = name ? await tipOf(repo, name) : await repo.head();
    return { commit, files: await allText(repo, commit) };
  });

/** Puts files on a branch: a new one from `base`, or the one of the change `name`. `files` is { path: text, or null to delete it }. */
export async function propose(env, { name, base, title, files }) {
  title = line(title).slice(0, 200);
  if (!title) throw new Refused(400, "The change needs a title");
  const given = Object.entries(files ?? {}),
    texts = Object.fromEntries(given.filter(([, text]) => text !== null));
  if (!given.length) throw new Refused(400, "Nothing was changed");
  try {
    checkFiles({ ...texts, ...Object.fromEntries(given.filter(([, text]) => text === null).map(([path]) => [path, ""])) });
  } catch (error) {
    throw new Refused(400, error.message);
  }
  if (given.some(([path]) => /^\.github\//i.test(path))) throw new Refused(400, "Files in .github/ can only change on GitHub");
  return open(env, async (repo) => {
    const from = name ? await tipOf(repo, name) : String(base);
    if (from !== base) throw new Refused(409, "Someone changed this in the meantime. Open it again");
    if (!name && !(from === (await repo.head()) || (/^[0-9a-f]{40}$/.test(from) && (await repo.has(from)) && (await repo.comesAfter(await repo.head(), from))))) throw new Refused(400, "That isn't a version of Selvedge");
    const all = await allText(repo, from),
      before = {},
      after = {};
    for (const [path, text] of given) {
      if (all[path] !== undefined) before[path] = all[path];
      else if (text === null) throw new Refused(404, `There is no ${path}`);
      if (text !== null) after[path] = text;
    }
    if (given.every(([path]) => before[path] === after[path])) throw new Refused(400, "Nothing is different");
    await repo.startFrom(from);
    const commit = await repo.commit(before, after, title),
      slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, ""),
      to = name ?? `${BRANCH}${slug || "it"}-${random(6).toLowerCase().replace(/[^a-z0-9]/g, "0")}`;
    await push(repo, { remoteRef: `refs/heads/${to}` });
    return { name: to, commit };
  });
}

async function push(repo, given) {
  try {
    if ((await repo.git("push", { ref: "main", ...given })).ok) return;
  } catch (error) {
    if (error.code !== "PushRejectedError" && error.code !== "GitPushError") throw error;
  }
  throw new Refused(409, "The repository changed at the same moment. Try again");
}
const forget = (repo, name) => push(repo, { remoteRef: `refs/heads/${name}`, delete: true });

/** Puts a change on main, which Cloudflare then builds. `commit` is what the admin saw. */
export const approve = (env, { name, commit }) =>
  open(env, async (repo) => {
    if ((await tipOf(repo, name)) !== commit) throw new Refused(409, "This changed since you opened the page. Look at it again");
    const { commit: about } = await repo.git("readCommit", { oid: commit });
    let merged;
    try {
      merged = await repo.git("merge", { ours: "main", theirs: commit, fastForward: false, abortOnConflict: true, message: `${about.message.trim()}\n\nPrepared by the site's agent and approved by an admin.`, author: AUTHOR });
    } catch (error) {
      if (error.code !== "MergeConflictError" && error.code !== "MergeNotSupportedError") throw error;
      throw new Refused(409, "Selvedge changed in the same places since. Discard this, and ask the agent to make the change again");
    }
    await push(repo, { remoteRef: "refs/heads/main" });
    await forget(repo, name).catch((error) => console.warn(`${name} is on main, and its branch is still there`, error)); // It isn't listed any more.
    return { commit: merged.oid };
  });

export const drop = (env, { name, commit }) =>
  open(env, async (repo) => {
    if ((await tipOf(repo, name)) !== commit) throw new Refused(409, "This changed since you opened the page. Look at it again");
    await forget(repo, name);
    return {};
  });
