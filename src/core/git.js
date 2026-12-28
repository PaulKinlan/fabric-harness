// An app's repository in Cloudflare Artifacts. The binding makes and reads repositories. A commit goes in through git itself, so this
// clones into memory, commits there and pushes.
import git from "isomorphic-git";
import http from "isomorphic-git/http/web";
import { changedPaths, isAppFile } from "./shared/merge.js";
import { within } from "./core.js";
import { MemFS } from "./memfs.js";

const DIR = "/app",
  REF = "main",
  AUTHOR = { name: "Selvedge", email: "agent@selvedge.invalid" };
const password = (token) => token.split("?expires=")[0];

export async function createRepo(env, name) {
  try {
    await env.ARTIFACTS.create(name, { setDefaultBranch: REF });
  } catch (error) {
    if (error.code !== "ALREADY_EXISTS") throw error;
  }
}
/** Makes `name` a fork of `from`, with its whole history. False when `from` isn't there. */
export async function forkRepo(env, from, name) {
  let source;
  try {
    source = await openRepo(env, from);
  } catch (error) {
    if (error.code === "NOT_FOUND") return false;
    throw error;
  }
  try {
    await source.fork(name, { defaultBranchOnly: true });
  } catch (error) {
    if (error.code !== "ALREADY_EXISTS") throw error;
  }
  return true;
}
// A new repository, and above all a fork, can take a moment before it can be opened.
const openRepo = (env, name) =>
  within(
    20_000,
    (async () => {
      for (let wait = 100; ; wait = Math.min(wait * 2, 2000)) {
        try {
          return await env.ARTIFACTS.get(name);
        } catch (error) {
          if (!/_IN_PROGRESS$/.test(error.code)) throw error;
          await new Promise((next) => setTimeout(next, wait));
        }
      }
    })(),
    "The repository isn't ready yet. Try again in a moment",
  );
/** The newest commit, without a clone. */
export async function headOf(env, name) {
  try {
    return (await (await openRepo(env, name)).log({ limit: 1 }))[0]?.hash ?? null;
  } catch (error) {
    if (error.code === "NOT_FOUND") return null;
    throw error;
  }
}

/** Opens the repository `name` in memory. `use` gets { files, head, commit, push }. `files` are the app's own: isAppFile() says which.
 * With a `folder`, the app is in there, and its paths start from it. */
export async function withRepo(env, name, use, { folder: at = "" } = {}) {
  const repo = await openRepo(env, name),
    { remote } = await repo.info(),
    token = await repo.createToken("write", 300);
  const fs = new MemFS(),
    base = { fs, dir: DIR },
    net = { http, url: remote, onAuth: () => ({ username: "x", password: password(token.plaintext) }) };
  try {
    const empty = !(await repo.log({ limit: 1 })).length;
    if (empty) {
      await fs.promises.mkdir(DIR);
      await git.init({ ...base, defaultBranch: REF });
    } else await git.clone({ ...base, ...net, ref: REF, singleBranch: true, noTags: true });
    return await use({
      /** Any other command of isomorphic-git, in this clone and with its remote. */
      git: (command, given) => git[command]({ ...base, ...net, ...given }),
      tree: (oid) => git.TREE({ ref: oid }),
      head: () => git.resolveRef({ ...base, ref: REF }).catch(() => null),
      has: (oid) => git.readCommit({ ...base, oid }).then(() => true, () => false),
      parentOf: async (oid) => (await git.readCommit({ ...base, oid })).commit.parent[0] ?? null,
      files: (oid) => readFiles(base, oid, at),
      /** What differs in the whole repository, also outside the app: [{ path, before, after }]. See changedFiles(). */
      changes: (one, other) => changedFiles(base, one, other),
      /** The first lines of the commits that came with `oid` since `last`, newest first. */
      async commitsSince(last, oid) {
        const had = new Set((await git.log({ ...base, ref: last })).map((one) => one.oid));
        return (await git.log({ ...base, ref: oid })).filter((one) => !had.has(one.oid)).map((one) => one.commit.message.split("\n")[0]);
      },
      messageOf: async (oid) => (await git.readCommit({ ...base, oid })).commit.message.trim(),
      /** Where two versions parted, or null. */
      parting: async (one, other) => (await git.findMergeBase({ ...base, oids: [one, other] }))[0] ?? null,
      /** Whether anything outside `folder` differs between two versions. */
      differsOutside: (one, other) => differsOutside(base, one, other, at),
      /** Goes on from commit `oid`, and leaves what came after it. */
      async startFrom(oid) {
        await git.writeRef({ ...base, ref: `refs/heads/${REF}`, value: oid, force: true });
        await git.checkout({ ...base, ref: REF, force: true });
      },
      /** Takes in the commits of a pack file. */
      async takePack(bytes) {
        const folder = `${DIR}/.git/objects/pack`;
        await fs.promises.mkdir(folder).catch((error) => {
          if (error.code !== "EEXIST") throw error;
        });
        await fs.promises.writeFile(`${folder}/pack-given.pack`, bytes);
        await git.indexPack({ ...base, filepath: ".git/objects/pack/pack-given.pack" });
      },
      /** Takes in the main branch of another site's repository, which anyone can read. */
      takeFrom: (url) => git.fetch({ ...base, http, url, ref: REF, singleBranch: true, tags: false }),
      comesAfter: (oid, ancestor) => git.isDescendent({ ...base, oid, ancestor, depth: -1 }),
      // Changes only the paths that differ, so a picture that someone pushed stays as it is.
      async commit(before, after, message, parent) {
        for (const name of changedPaths(before, after)) {
          const path = at + name;
          if (after[name] === undefined) {
            await fs.promises.unlink(`${DIR}/${path}`);
            await git.remove({ ...base, filepath: path });
            continue;
          }
          let folder = DIR;
          for (const part of path.split("/").slice(0, -1)) {
            folder += `/${part}`;
            await fs.promises.mkdir(folder).catch((error) => {
              if (error.code !== "EEXIST") throw error;
            });
          }
          await fs.promises.writeFile(`${DIR}/${path}`, after[name]);
          await git.add({ ...base, filepath: path });
        }
        return git.commit({ ...base, message, author: AUTHOR, ...(parent && { parent }) });
      },
      /** False when someone else pushed first. */
      async push({ force = false } = {}) {
        try {
          return (await git.push({ ...base, ...net, ref: REF, force })).ok;
        } catch (error) {
          if (error.code === "PushRejectedError" || error.code === "GitPushError") return false;
          throw error;
        }
      },
    });
  } finally {
    await repo.revokeToken(token.id ?? token.plaintext).catch(() => {});
  }
}

/** The same questions for a draft, whose versions are rows in `sql`. */
export async function withDraft(sql, use) {
  const row = (oid) => sql.exec("SELECT * FROM drafts WHERE oid = ?", oid).toArray()[0];
  const head = async () => sql.exec("SELECT oid FROM drafts ORDER BY n DESC LIMIT 1").toArray()[0]?.oid ?? null;
  return use({
    head,
    has: async (oid) => Boolean(row(oid)),
    parentOf: async (oid) => row(oid).parent,
    files: async (oid) => JSON.parse(row(oid).files),
    async commit(_before, after, message) {
      const oid = `draft-${crypto.randomUUID()}`;
      sql.exec("INSERT INTO drafts (oid, parent, files, message) VALUES (?, ?, ?, ?)", oid, await head(), JSON.stringify(after), message);
      return oid;
    },
    push: async () => true,
  });
}

// The app's text files. The rest of the repository is the server, for whoever hosts the app themselves. What isn't text stays in the repository, and the app doesn't see it.
async function readFiles(base, oid, at) {
  const files = {},
    decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  await git.walk({
    ...base,
    trees: [git.TREE({ ref: oid })],
    async map(path, [entry]) {
      if (path === ".") return;
      const name = path.startsWith(at) ? path.slice(at.length) : null,
        ours = name !== null && isAppFile(name);
      if ((await entry.type()) !== "blob") return ours || name === "app" || name === "agent" || at.startsWith(`${path}/`) ? undefined : null; // null: don't look inside.
      if (!ours) return;
      try {
        const text = decoder.decode(await entry.content());
        if (!text.includes("\0")) files[name] = text;
      } catch {
        // Not text.
      }
    },
  });
  return files;
}

const MOST_TEXT = 1_500_000;
/** `before` and `after` are texts, or null where the file isn't there. A file that isn't text has `hidden` in their place, and so has
 * what comes after a lot of text. `one` can be null, for nothing. */
async function changedFiles(base, one, other) {
  const changes = [],
    decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  await git.walk({
    ...base,
    trees: [one ? git.TREE({ ref: one }) : null, git.TREE({ ref: other })].filter(Boolean),
    async map(path, entries) {
      const [a, b] = one ? entries : [null, entries[0]];
      if (path === ".") return;
      if ((await a?.oid()) === (await b?.oid())) return null;
      const blobs = await Promise.all([a, b].map(async (entry) => ((await entry?.type()) === "blob" ? entry : null)));
      if (blobs.some(Boolean)) changes.push({ path, blobs });
    },
  });
  let size = 0;
  const shown = [];
  for (const { path, blobs } of changes.sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const sides = await Promise.all(blobs.map((entry) => entry && entry.content()));
    size += sides.reduce((sum, bytes) => sum + (bytes?.length ?? 0), 0);
    const gone = { isNew: !sides[0], isGone: !sides[1] };
    if (size > MOST_TEXT) {
      shown.push({ path, hidden: "There is too much to show here", ...gone });
      continue;
    }
    try {
      const [before, after] = sides.map((bytes) => (bytes ? decoder.decode(bytes) : null));
      if (before?.includes("\0") || after?.includes("\0")) throw new Error("Not text");
      shown.push({ path, before, after });
    } catch {
      shown.push({ path, hidden: "This file isn't text", ...gone });
    }
  }
  return shown;
}

async function differsOutside(base, one, other, at) {
  let differs = false;
  await git.walk({
    ...base,
    trees: [git.TREE({ ref: one }), git.TREE({ ref: other })],
    async map(path, [a, b]) {
      if (differs || `${path}/` === at) return null;
      if (path !== "." && (await a?.oid()) === (await b?.oid())) return null;
      if (path === "." || at.startsWith(`${path}/`)) return;
      differs = true;
      return null;
    },
  });
  return differs;
}

/** Passes a git client on to the repository, with a token that lasts for this one question. */
export async function passGit(env, name, path, request) {
  const url = new URL(request.url),
    writes = path === "git-receive-pack" || url.searchParams.get("service") === "git-receive-pack";
  const repo = await openRepo(env, name),
    { remote } = await repo.info(),
    token = await repo.createToken(writes ? "write" : "read", 300);
  const headers = new Headers();
  for (const name of ["accept", "content-type", "content-encoding", "git-protocol", "user-agent"])
    if (request.headers.has(name)) headers.set(name, request.headers.get(name));
  headers.set("authorization", `Basic ${btoa(`x:${password(token.plaintext)}`)}`);
  const response = await fetch(`${remote}/${path}${url.search}`, { method: request.method, headers, body: request.body });
  // The whole answer, because a push is only done at its end.
  const body = await response.arrayBuffer(),
    out = new Headers({ "cache-control": "no-store" });
  for (const name of ["content-type"]) if (response.headers.has(name)) out.set(name, response.headers.get(name));
  return { pushed: path === "git-receive-pack" && response.ok, response: new Response(body, { status: response.status, headers: out }) };
}
