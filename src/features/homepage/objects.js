// The homepage of the main site: an app that the admins own together. Its versions are commits in Selvedge's own repository, in
// HOME_FOLDER, so a clone of Selvedge has them. Only its app/ can change here. The agent is the one that came with the server,
// because it runs at the address where people sign in.
import cordisFiles from "../../../dist/templates/cordis.json";
import homeFiles from "../../../dist/templates/home.json";
import { HOME_FOLDER } from "../../core/shared/home.js";
import { App } from "../../core/app.js";
import { outcome, Refused, unwrap } from "../../core/core.js";
import { withRepo } from "../../core/git.js";
import { bringProject, PROJECT, projectCommit } from "../../core/project.js";
import { runApp } from "../../core/run.js";

const ADMINS = "admins";
const isOwn = (path) => path.startsWith("app/"),
  only = (files, keep) => Object.fromEntries(Object.entries(files).filter(([path]) => keep(path)));
const kit = only(cordisFiles, (path) => !isOwn(path)), // What a copy of the homepage has besides app/.
  deployed = { ...kit, ...homeFiles };
const NOTES = `
## This app is the site's homepage

A change goes live for everyone who opens the site.

- Only \`app/\` can change. The agent here came with the server, so \`agent/\` and this file stay as they are.
- A page can't have scripts in its HTML, because people sign in at this address. Put them in files that the app answers with, as \`app/home.mjs\` is. Styles can be anywhere.
- The addresses \`/sign-in\`, \`/admin\`, \`/api/\` and \`/_fabric/\` are the server's. It also adds the visitor's links, such as their dashboard, and the agent to the page.
- \`selvedge.ask()\` and \`selvedge.undo()\` aren't there for visitors.
- Keep \`POST /_fabric/start\` working in \`app/home.mjs\`. It makes the new apps.
`;

export class Homepage extends App {
  static owner = ADMINS;
  repo(use) {
    return withRepo(
      this.env,
      PROJECT,
      (repo) =>
        use({
          ...repo,
          files: async (oid) => ({ ...kit, "AGENTS.md": kit["AGENTS.md"] + NOTES, ...only(await repo.files(oid), isOwn) }),
          commit: (before, after, message) => repo.commit(only(before, isOwn), only(after, isOwn), message),
        }),
      { folder: HOME_FOLDER },
    );
  }
  checkPlace(path) {
    if (!isOwn(path)) throw new Refused(400, "Only app/ can change on the homepage. The agent can be changed in a copy");
  }

  /** Takes in what was deployed since. What an admin changed stays: bringProject() puts the two together. */
  bring() {
    if (this.read("deployed") === projectCommit) return null;
    return (this.bringing ??= this.inTurn(async () => {
      await bringProject(this.env);
      if (!this.read("about")) this.write("about", { id: "home", owner: ADMINS, harness: "cordis", title: "Selvedge", from: null, made: Date.now(), draft: false });
      await this.repo(async (repo) => {
        const head = await repo.head(),
          was = this.read("head");
        // Only the first one is in the list of steps. Undoing a deploy would take back only the last of its commits.
        if (head !== was) this.step({ oid: head, message: was ? "Deployed" : "The homepage as it was deployed", by: ADMINS, undoes: was ? "deploy" : null });
        await this.settle(head, await repo.files(head));
      });
      this.write("deployed", projectCommit);
    }).finally(() => (this.bringing = null)));
  }
  async ready() {
    try {
      await this.bring();
    } catch (error) {
      console.error("homepage", error);
      throw new Refused(503, "The homepage's repository didn't answer. Try again in a moment");
    }
  }
  // A visitor doesn't wait for the repository.
  bringSoon() {
    if (this.failed > Date.now() - 60_000) return;
    const coming = this.bring();
    if (coming)
      this.ctx.waitUntil(
        coming.catch((error) => {
          this.failed = Date.now();
          console.error("homepage", error);
        }),
      );
  }

  state(who) {
    return outcome(async () => {
      await this.ready();
      return unwrap(await super.state(who));
    });
  }
  begin(who, message) {
    return outcome(async () => {
      await this.ready();
      return unwrap(await super.begin(who, message));
    });
  }
  run(asked, user) {
    this.bringSoon();
    if (this.read("live")) return super.run(asked, user);
    return outcome(() => runApp(this.env, deployed, this.log, asked, user, { who: user?.id ?? null, run: null }));
  }
  source() {
    this.bringSoon();
    return outcome(async () => ({ id: "home", title: "Selvedge", from: null, version: this.read("live") ?? projectCommit, files: this.shared() }));
  }
  /** An older version, for anyone. AGENTS.md is a copy's, as in source(), without the notes for admins. */
  async filesAt(version) {
    const got = await super.filesAt(version);
    return got.ok ? { ...got, ok: { ...got.ok, "AGENTS.md": kit["AGENTS.md"] } } : got;
  }
  /** What a copy starts with. The site pays for no copies, so `from` is set where this is used. */
  copy() {
    this.bringSoon();
    return outcome(async () => ({ files: this.shared(), base: { repo: PROJECT, oid: this.read("live") ?? projectCommit }, harness: "cordis", title: "A copy of Selvedge" }));
  }
  shared() {
    return this.read("live") ? { ...kit, ...only(this.files("live"), isOwn) } : deployed;
  }
}
