// Git over https, at /_fabric/git: for each app, and for Selvedge's own repository on the main site.
import { outcome, random, Refused, sha256, unwrap } from "../../core/core.js";
import { headOf, passGit } from "../../core/git.js";
import { bringProject, PROJECT, projectCommit } from "../../core/project.js";
import { checkFiles } from "../../core/shared/merge.js";

const PLACE = "/_fabric/git/",
  writesTo = (path, url) => path === "git-receive-pack" || url.searchParams.get("service") === "git-receive-pack";

/** The password that a git client sent, or null. */
function keyOf(request) {
  const given = /^Basic (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  try {
    return given ? atob(given).split(":").slice(1).join(":") : null;
  } catch {
    return null;
  }
}
const mustHavePassword = (text) => new Response(text, { status: 401, headers: { "www-authenticate": 'Basic realm="Selvedge"' } });

/** Selvedge's own repository. Anyone can clone it, and admins can push. Cloudflare builds the site from it, so a push goes live when the
 * build and its tests pass (docs/self-hosting.md). */
async function project({ request, env, url, path: address, accounts }) {
  const path = address.slice(PLACE.length);
  if (!["info/refs", "git-upload-pack", "git-receive-pack"].includes(path)) throw new Refused(404, "Not found");
  const isPrivate = await env.METER.getByName("all").privacy();
  if ((isPrivate || writesTo(path, url)) && !(await accounts.mayPush(keyOf(request)))) return mustHavePassword("This needs an admin's git password, from the admin page");
  if (path === "info/refs") await bringProject(env);
  return (await passGit(env, PROJECT, path, request)).response;
}

async function repository({ request, env, url, path: address, app }) {
  const path = address.slice(PLACE.length);
  if (!["info/refs", "git-upload-pack", "git-receive-pack"].includes(path)) throw new Refused(404, "Not found");
  if (Number(request.headers.get("content-length")) > 20_000_000) throw new Refused(413, "That is too large");
  const isPrivate = await env.METER.getByName("all").privacy();
  return app.git(keyOf(request), writesTo(path, url), path, request, isPrivate);
}

const methods = {
  newKey(who) {
    return outcome(async () => {
      if (this.need(who).draft) throw new Refused(409, "Save the app first. It then gets a repository");
      const key = random(24);
      this.write("key", await sha256(key));
      return key;
    });
  },
  // Anyone can clone, as anyone can read an app's source. Only its owner has the password to push. Another feature can take other
  // passwords with on.gitKey({ key }), and says there who has it, which the step then names.
  async git(key, writes, path, request, isPrivate = false) {
    if (!this.read("about")) return new Response("There is no app here", { status: 404 });
    const { id, draft } = this.need();
    if (draft) return new Response("This app is a draft, and has no repository yet", { status: 404 });
    let from;
    if (writes || isPrivate) {
      const own = key && (await sha256(key)) === this.read("key");
      if (key && !own) from = (await Promise.all(this.tell("gitKey", { key }))).find(Boolean);
      if (!own && !from)
        return mustHavePassword("This needs the app's git password");
    }
    if (path !== "git-receive-pack") return (await passGit(this.env, id, path, request)).response;
    return this.inTurn(async () => {
      const { pushed, response } = await passGit(this.env, id, path, request);
      if (pushed) await this.afterPush(from);
      return response;
    });
  },
  async afterPush(from) {
    const { owner } = this.need();
    await this.repo(async (repo) => {
      const head = await repo.head();
      if (!head || head === this.read("head")) return;
      const files = await repo.files(head);
      let problem;
      try {
        checkFiles(files);
      } catch (error) {
        problem = error.message;
      }
      this.step({ oid: head, message: `Pushed with git${from ? ` (${from})` : ""}`, by: owner });
      if (!problem) return void (await this.settle(head, files));
      this.write("head", head);
      this.write("problem", problem);
    });
  },
};

// The passwords for Selvedge's own repository. An admin can have several, such as one for each agent, and only their hashes are kept. They
// don't work while their admin isn't one. project_keys is from when there was one for each admin: it is copied, and a server that goes back
// to that version still finds it.
const PASSWORDS = `CREATE TABLE IF NOT EXISTS project_keys (person TEXT PRIMARY KEY, hash TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS project_passwords (id INTEGER PRIMARY KEY AUTOINCREMENT, person TEXT, name TEXT, hash TEXT UNIQUE, at INTEGER, used INTEGER);
  INSERT OR IGNORE INTO project_passwords (person, name, hash, at) SELECT person, 'First password', hash, at FROM project_keys`,
  MOST = 50;
const inAccounts = {
  newProjectKey(secret, given) {
    return outcome(async () => {
      const { id } = await this.admin(secret),
        name = String(given ?? "").replace(/\s+/g, " ").trim().slice(0, 60),
        key = random(24),
        hash = await sha256(key);
      if (!name) throw new Refused(400, "Say what the password is for");
      const { count, same } = this.one("SELECT COUNT(*) AS count, SUM(name = ? COLLATE NOCASE) AS same FROM project_passwords WHERE person = ?", name, id);
      if (same) throw new Refused(409, `You have a password called ${name} already. Choose another name, or revoke that one first`);
      if (count >= MOST) throw new Refused(409, `You have ${MOST} passwords. Revoke one first`);
      this.sql.exec("INSERT INTO project_passwords (person, name, hash, at) VALUES (?, ?, ?, ?)", id, name, hash, Date.now());
      this.audit?.({ actor: id, action: "project-key.create", detail: name });
      return key;
    });
  },
  dropProjectKey(secret, given) {
    return outcome(async () => {
      const { id } = await this.admin(secret),
        { hash, name } = this.one("SELECT hash, name FROM project_passwords WHERE person = ? AND id = ?", id, Number(given) || 0) ?? {};
      if (!hash) throw new Refused(404, "That password is gone already");
      this.sql.exec("DELETE FROM project_keys WHERE hash = ?", hash);
      this.sql.exec("DELETE FROM project_passwords WHERE hash = ?", hash);
      this.audit?.({ actor: id, action: "project-key.revoke", detail: name });
    });
  },
  projectKeys(secret) {
    return outcome(async () => this.sql.exec("SELECT id, name, at, used FROM project_passwords WHERE person = ? ORDER BY at, id", (await this.admin(secret)).id).toArray());
  },
  async mayPush(key) {
    const found = key && this.one("SELECT project_passwords.id FROM project_passwords JOIN admins USING (person) WHERE hash = ?", await sha256(key));
    if (found) this.sql.exec("UPDATE project_passwords SET used = ? WHERE id = ?", Date.now(), found.id);
    return Boolean(found);
  },
};
/** For the admin page: the version that runs, the newest one in the repository, and the passwords of this admin. */
async function aboutProject({ env, url, accounts, secret }) {
  const keys = unwrap(await accounts.projectKeys(secret));
  await bringProject(env);
  return { url: `${url.origin}/_fabric/git`, running: projectCommit, newest: await headOf(env, PROJECT), keys };
}

export default {
  site: {
    "GET /_fabric/git/*": project,
    "POST /_fabric/git/*": { outside: true, run: project },
    "GET /api/project": aboutProject,
    "POST /api/project-key": async (visit) => ({ key: unwrap(await visit.accounts.newProjectKey(visit.secret, (await visit.body()).name)) }),
    "POST /api/project-key-drop": async (visit) => (unwrap(await visit.accounts.dropProjectKey(visit.secret, (await visit.body()).id)), {}),
  },
  app: {
    "GET /_fabric/git/*": repository,
    "POST /_fabric/git/*": { outside: true, run: repository },
    "POST /_fabric/api/git-key": async (visit) => ({ key: unwrap(await visit.app.newKey(await visit.me())), url: `${visit.url.origin}/_fabric/git` }),
  },
  objects: {
    Accounts: { tables: PASSWORDS, methods: inAccounts },
    App: {
      methods,
      state({ yours }) {
        return yours && { git: Boolean(this.read("key")) };
      },
    },
  },
  about: [
    {
      on: ["app"],
      in: "read",
      place: 10,
      text: ({ url }) => `- \`git clone ${url.origin}/_fabric/git app\` works once the app is saved. The repository is a fork of Selvedge's, or of the app that this one was copied from, so it has their history too.`,
    },
    {
      on: ["site"],
      in: "read",
      place: 10,
      text: ({ url }) => `- \`git clone ${url.origin}/_fabric/git selvedge\` gives the whole project, with the server. An app's repository is a fork of it.`,
    },
    {
      on: ["app"],
      in: "sections",
      place: 30,
      text: ({ url }) => `## Change this app

Its owner can make a git password from the app's menu. Then:

    git push ${url.origin}/_fabric/git main

A push goes live if the app still answers its first page. If it doesn't, the last version that worked stays live.
The owner can also open ${url.origin}/_fabric/edit, which always has a working agent.
`,
    },
  ],
};
