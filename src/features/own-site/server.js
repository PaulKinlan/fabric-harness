// A site with one app, at whatever address it has: a clone of an app's repository that someone deployed (docs/own-infrastructure.md).
import { newId, outcome, Refused, sha256, unwrap } from "../../core/core.js";
import { createRepo, withRepo } from "../../core/git.js";
import { projectCommit, projectPack } from "../../core/project.js";
import { templates } from "../../core/templates.js";
import { personOf, redirect } from "../../core/visit.js";

const NOBODY = "nobody"; // Owns an app until someone comes with the setup code. Nobody can sign in as this.

/** Makes the app from the files that were deployed, or a blank one when there are none. After a new deploy, takes in its commits. */
async function open(app) {
  const about = app.read("about");
  if (about && app.read("deployed") === projectCommit) return;
  const pack = await projectPack(app.env);
  if (!about) {
    const id = app.read("id") ?? newId();
    app.write("id", id); // So that a try that fails halfway doesn't leave a repository behind.
    await createRepo(app.env, id);
    const { oid, files, blank } = await withRepo(app.env, id, async (repo) => {
      await repo.takePack(pack);
      await repo.startFrom(projectCommit);
      const files = await repo.files(projectCommit),
        blank = !files["app/index.js"],
        oid = blank ? await repo.commit(files, templates.cordis, "A blank page") : projectCommit;
      if (!(await repo.push({ force: true }))) throw new Refused(503, "The app's repository couldn't be written. Try again");
      return { oid, blank, files: blank ? templates.cordis : files };
    });
    app.ctx.storage.transactionSync(() => {
      app.write("about", { id, owner: NOBODY, harness: files["agent/plugins/loop.js"] ? "cordis" : "pi", title: "My app", from: null, made: Date.now(), draft: false });
      app.write("deployed", projectCommit);
      if (blank) app.write("blank", oid);
      app.step({ oid, message: blank ? "A blank page" : "The first deploy", by: NOBODY });
    });
    return void (await app.settle(oid, files));
  }
  await withRepo(app.env, about.id, async (repo) => {
    const head = await repo.head();
    if (head && !(await repo.has(projectCommit))) {
      await repo.takePack(pack);
      // What was changed on the site stays, unless the deploy has it too.
      if (await repo.comesAfter(projectCommit, head)) {
        await repo.startFrom(projectCommit);
        if (!(await repo.push())) throw new Refused(503, "The app's repository couldn't be written. Try again");
        app.step({ oid: projectCommit, message: "Deployed a new version", by: about.owner });
        await app.settle(projectCommit, await repo.files(projectCommit));
      } else console.warn("The app has changes that this deploy doesn't have, so its repository stays as it is");
    }
  });
  app.write("deployed", projectCommit);
}

// A code works for one owner. A new one lets someone in again who has lost their passkey.
async function setupHash(app, code) {
  const right = String(app.env.SETUP_CODE ?? "").trim();
  if (right.length < 12) throw new Refused(503, "This site has no setup code yet. Add a secret named SETUP_CODE to its Worker, with 12 characters or more");
  const hash = await sha256(right);
  if ((await sha256(String(code ?? "").trim())) !== hash || app.read("setup") === hash) throw new Refused(403, "That setup code is wrong, or was used already");
  return hash;
}
async function countTry(env) {
  if ((await env.METER.getByName("apps").take([["setup", 100]])).full) throw new Refused(429, "Too many tries with a setup code today");
}
async function takeOver(app, person, code) {
  await countTry(app.env);
  const about = app.need(),
    hash = await setupHash(app, code);
  app.ctx.storage.transactionSync(() => {
    app.write("setup", hash);
    app.write("about", { ...about, owner: person.id });
    for (const table of ["data", "log"]) app.sql.exec(`UPDATE ${table} SET scope = ? WHERE scope = ?`, `user:${person.id}`, `user:${NOBODY}`);
    app.sql.exec("UPDATE steps SET by = ? WHERE by = ?", person.id, NOBODY);
  });
}

const methods = {
  /** Makes sure that the site's one app is there. */
  open() {
    return outcome(async () => {
      if (!this.opened) await this.inTurn(() => open(this));
      this.opened = true;
      return { owned: this.need().owner !== NOBODY, blank: this.read("blank") === this.read("head") };
    });
  },
  takeOver(person, code) {
    return outcome(() => takeOver(this, person, code));
  },
  /** Refuses a wrong setup code. */
  async checkSetup(code) {
    await countTry(this.env);
    await setupHash(this, code);
  },
};

export default {
  async before(visit) {
    if (visit.env.HOME) return;
    const { owned, blank } = unwrap(await visit.app.open());
    visit.owned = owned;
    if (visit.path === "/" && !owned && blank) return redirect("/_fabric/sign-in?setup");
  },
  one: {
    async "POST /_fabric/account/setup"(visit) {
      const user = await visit.account();
      if (!user) throw new Refused(401, "Sign in first");
      unwrap(await visit.app.takeOver(personOf(user), (await visit.body(1000)).code));
      return {};
    },
  },
  objects: { App: { methods } },
  state: ({ env, url, owned }) => !env.HOME && { one: true, owned, copyAt: env.COPIES_AT ? `${env.COPIES_AT}/_fabric/copy?from=${encodeURIComponent(url.origin)}` : null },
};
