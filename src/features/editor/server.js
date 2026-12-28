// The edit page of every app, at /_fabric/edit: its files, a code editor, the running app and the agent. The page is the server's own,
// so an app that doesn't work can always be mended there. What is saved there waits in the app's object until its owner publishes it.
// Another feature adds a link to the page's top bar with
//   gives: { editor: [{ place, href, text }] }
import { outcome, random, Refused, unwrap } from "../../core/core.js";
import { whyNot } from "../../core/run.js";
import { changedPaths, mergeFiles } from "../../core/shared/merge.js";
import { ownPolicy } from "../../core/visit.js";

/** What a step is called that someone made here. */
export function nameOf(before, after) {
  const paths = changedPaths(before, after),
    gone = paths.filter((path) => !(path in after)),
    made = paths.filter((path) => !(path in before));
  if (paths.length === 2 && gone.length === 1 && made.length === 1 && before[gone[0]] === after[made[0]]) return `Rename ${gone[0]} to ${made[0]}`;
  if (paths.length === 1) return `${gone.length ? "Delete" : made.length ? "Add" : "Edit"} ${paths[0]}`;
  return `Edit ${paths.length} files: ${paths.join(", ")}`.slice(0, 200);
}
/** mergeFiles(), but a file that changed on both sides is as in `mine`. */
export function mergeOver(base, newest, mine) {
  const { files, conflicts } = mergeFiles(base, newest, mine);
  for (const path of conflicts)
    if (path in mine) files[path] = mine[path];
    else delete files[path];
  return { files, conflicts };
}

// The app's files are kept a few times: "head" and "live" are the core's. "edits" is what is saved here and not published, and
// "edits-base" the version that it was made from. `edits` in meta has { rev, head, clashes, problem }.
const methods = {
  /** What isn't published, on top of the newest version. `at` is another one whenever anything changed. */
  edits() {
    const head = this.read("head"),
      kept = this.read("edits");
    if (!kept) return { at: head, files: this.files("head"), clashes: [], problem: null, unpublished: [] };
    let files = this.files("edits"),
      { clashes, problem } = kept;
    if (kept.head !== head) {
      const newest = this.files("head"),
        merged = mergeOver(this.files("edits-base"), newest, files);
      files = merged.files;
      clashes = [...new Set([...clashes, ...merged.conflicts])].filter((path) => files[path] !== newest[path]);
      if (!this.keepEdits(files, { clashes, problem })) return this.edits();
    }
    return { at: `${head}.${this.read("edits").rev}`, files, clashes, problem, unpublished: changedPaths(this.files("edits-base"), files) };
  },
  /** Gives false when they are the same as the newest version, so that there is nothing to keep. */
  keepEdits(files, { clashes = [], problem = null } = {}) {
    const newest = this.files("head"),
      some = files !== null && changedPaths(newest, files).length > 0;
    this.ctx.storage.transactionSync(() => {
      this.keepFiles("edits", some ? files : {});
      this.keepFiles("edits-base", some ? newest : {});
      if (some) this.write("edits", { rev: random(6), head: this.read("head"), clashes: clashes.filter((path) => files[path] !== newest[path]), problem });
      else this.sql.exec("DELETE FROM meta WHERE name = 'edits'");
    });
    return some;
  },
  /** Finds out whether these would start, and keeps them. Refuses when something else was kept meanwhile. */
  async takeEdits(files, at) {
    const problem = await whyNot(this.env, files, this.log.db.list("", "")),
      now = this.edits();
    if (now.at !== at) throw new Refused(409, "This changed somewhere else meanwhile", { moved: true });
    this.keepEdits(files, { clashes: now.clashes, problem });
  },

  /** What the edit page shows. Its owner gets what they edit, and others the live version, to read. */
  editor(who) {
    return outcome(async () => {
      const { owner, id, title, problem } = unwrap(await this.state(who));
      if (owner) return { id, title, owner, broken: problem, ...this.edits() };
      const { version, files } = unwrap(await this.source());
      return { id, title, owner, broken: null, at: version, files, clashes: [], problem: null, unpublished: [] };
    });
  },
  /** Keeps `changes` to the files as they were `at`, for the owner only. It maps a path to its text, or to null when the file goes. */
  saveEdits(who, { at, changes }) {
    return outcome(async () => {
      this.need(who);
      const now = this.edits(),
        files = { ...now.files };
      if (now.at !== at) throw new Refused(409, "This changed somewhere else meanwhile", { moved: true });
      for (const [path, text] of Object.entries(changes)) {
        this.checkPlace(path);
        if (text === null) delete files[path];
        else files[path] = text;
      }
      this.check(files);
      await this.takeEdits(files, at);
      return unwrap(await this.editor(who));
    });
  },
  discardEdits(who) {
    return outcome(async () => {
      this.need(who);
      this.keepEdits(null);
      return unwrap(await this.editor(who));
    });
  },
  /** Puts what was saved live for everyone, as one step. */
  publish(who, { at }) {
    return outcome(async () => {
      this.need(who);
      const now = this.edits();
      if (now.at !== at) throw new Refused(409, "This changed somewhere else meanwhile", { moved: true });
      if (!now.unpublished.length) throw new Refused(400, "There is nothing to publish");
      const base = this.files("edits-base"),
        problem = await whyNot(this.env, now.files, this.log.db.list("", ""));
      if (problem) throw new Refused(422, `The app doesn't start like this, so nothing was published. ${problem}`);
      await this.inTurn(() =>
        this.change(async (repo, head) => {
          const newest = await repo.files(head),
            merged = mergeOver(base, newest, now.files);
          this.check(merged.files);
          // The owner has seen the clashes that this had, and published it over them.
          const conflicts = merged.conflicts.filter((path) => !now.clashes.includes(path) && newest[path] !== base[path]);
          return { was: newest, files: merged.files, conflicts, step: { turn: null, message: nameOf(newest, merged.files), by: who } };
        }),
      );
      // What was saved in the meantime stays. edits() puts it on top of the new version.
      if (this.read("edits")?.rev === now.at.split(".").pop()) this.keepEdits(null);
      return unwrap(await this.editor(who));
    });
  },

  // --- The agent on the edit page ---

  /** Like begin(), but for what isn't published. The core's begin() and finish() see from its `base` that it isn't theirs. */
  beginEdits(who, message) {
    return outcome(async () => {
      this.need(who);
      unwrap(await this.state(who));
      const { at, files } = this.edits(),
        base = `edits:${at}`;
      // A request that was cut off goes on with what it had.
      if (this.read("turn")?.base !== base) {
        this.keepFiles("work", files);
        this.keepFiles("work-base", files);
      }
      const turn = { id: random(9), message: String(message ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "Change the app", base };
      this.write("turn", turn);
      return { turn: turn.id, files: this.files("work") };
    });
  },
  finishEdits(who) {
    return outcome(async () => {
      this.need(who);
      const { id, message, base } = this.working();
      if (!base.startsWith("edits:")) throw new Refused(409, "Another request started in the app meanwhile. Ask again");
      const work = this.files("work"),
        from = this.files("work-base");
      this.check(work);
      this.sql.exec("DELETE FROM meta WHERE name = 'turn'");
      this.keepFiles("work", {});
      this.keepFiles("work-base", {});
      // Data isn't part of what gets published. It changed already, and this step can undo it.
      if (this.log.db.group("turn", id).length) this.step({ oid: null, turn: id, message, by: who });
      if (!changedPaths(from, work).length) return { same: true, problem: null };
      const now = this.edits(),
        { files, conflicts } = mergeFiles(from, now.files, work);
      if (conflicts.length) throw new Refused(409, `You changed the same lines in ${conflicts.join(", ")} meanwhile, so the agent's changes weren't kept`);
      await this.takeEdits(files, now.at);
      return { same: false, problem: this.read("edits")?.problem ?? null };
    });
  },
};

const text = (value) => {
  if (typeof value !== "string") throw new Refused(400, "Say which version this is `at`");
  return value;
};
/** What the page needs, with the links that other features give. */
const shown = (visit, answer) => ({ ...unwrap(answer), links: visit.site.given("editor").sort((a, b) => a.place - b.place) });

export default {
  app: {
    "GET /_fabric/edit"(visit) {
      const page = visit.page("editor/edit");
      // The running app is in a frame on this page.
      page.headers.set("content-security-policy", ownPolicy(visit.env).replace("frame-src ", "frame-src 'self' "));
      return page;
    },
    "GET /_fabric/api/editor": async (visit) => shown(visit, await visit.app.editor(await visit.me())),
    async "POST /_fabric/api/editor/save"(visit) {
      const { at, changes } = await visit.body();
      if (!changes || typeof changes !== "object" || Object.values(changes).some((one) => one !== null && typeof one !== "string")) throw new Refused(400, "`changes` maps a path to its text, or to null");
      return shown(visit, await visit.app.saveEdits(await visit.me(), { at: text(at), changes }));
    },
    "POST /_fabric/api/editor/discard": async (visit) => shown(visit, await visit.app.discardEdits(await visit.me())),
    "POST /_fabric/api/editor/publish": async (visit) => shown(visit, await visit.app.publish(await visit.me(), { at: text((await visit.body()).at) })),
    "POST /_fabric/api/editor/begin": async (visit) => unwrap(await visit.app.beginEdits(await visit.me(), (await visit.body()).message)),
    "POST /_fabric/api/editor/finish": async (visit) => unwrap(await visit.app.finishEdits(await visit.me())),
  },
  objects: { App: { methods, state({ yours }) {
        return yours ? { unpublished: Boolean(this.read("edits")) } : {};
      } } },
};
