// What a paired agent does in an app, in the App object. It never uses the working copy, because there is only one and the built-in agent has it.
import { outcome, random, Refused, within } from "../../core/core.js";
import { runApp } from "../../core/run.js";
import { DataLog, MemoryBackend } from "../../core/shared/datalog.js";
import { mergeFiles } from "../../core/shared/merge.js";
import { applyChanges } from "./changes.js";
import { reaches } from "./where.js";

// Who did it stands in the message, so it is in the app's steps and in git as well.
const signed = (note, agent) =>
  `${
    String(note ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 150) || "Change the app"
  } (${agent})`;

const methods = {
  fitChanges(files, changes) {
    try {
      return applyChanges(files, changes);
    } catch (error) {
      throw new Refused(400, error.message);
    }
  },
  /** The newest version, which can be one that doesn't start. */
  newest(who) {
    return outcome(async () => {
      this.need(who);
      return { version: this.read("head"), live: this.read("live"), problem: this.read("problem"), files: this.files("head") };
    });
  },
  /** Makes one version of `changes`, which are to version `base`. */
  publishChanges(who, agent, { base, changes, note }) {
    return outcome(async () => {
      this.need(who);
      const done = await this.inTurn(() =>
        this.change(async (repo, head) => {
          const { now, was, files } = await this.onVersion(repo, head, base, changes);
          return { was: now, ...mergeFiles(was, now, files), step: { message: signed(note, agent), by: who } };
        }),
      );
      return { version: done.head, live: done.live, problem: done.problem, same: Boolean(done.same) };
    });
  },
  async onVersion(repo, head, base, changes) {
    if (!base) throw new Refused(400, "Say which version you read, as `base`");
    if (base !== head && !(await repo.has(base))) throw new Refused(409, "There is no such version. Read the app again");
    const now = await repo.files(head),
      was = base === head ? now : await repo.files(base),
      files = this.fitChanges(was, changes);
    for (const { path } of changes) this.checkPlace(path);
    this.check(files);
    return { now, was, files };
  },
  /** Asks the app something, with `changes` in it and a copy of its data. Nothing is kept. */
  tryChanges(user, { base, changes, asked }) {
    return outcome(async () => {
      this.need(user.id);
      const files = changes?.length ? await this.repo(async (repo) => (await this.onVersion(repo, await repo.head(), base, changes)).files) : this.files("head");
      const log = new DataLog(new MemoryBackend());
      for (const scope of ["", `user:${user.id}`]) for (const [key, text] of this.log.db.list(scope, "")) log.db.set(scope, key, text);
      try {
        return await within(15_000, runApp(this.env, files, log, asked, user, { who: user.id, run: "try" }));
      } catch (error) {
        throw new Refused(422, `The app failed: ${String(error?.message ?? error).slice(0, 1000)}`);
      }
    });
  },
  readData(who, prefix) {
    return outcome(async () => {
      this.need(who);
      return this.log.list("", String(prefix ?? ""));
    });
  },
  /** All of these writes, or none. They are one step, which Undo takes back. */
  writeData(who, agent, { note, put, remove }) {
    return outcome(async () => {
      this.need(who);
      if (put.length + remove.length > 1000) throw new Refused(400, "Write up to 1,000 records at a time");
      const by = { who, turn: random(9) };
      try {
        this.ctx.storage.transactionSync(() => {
          for (const { key, value } of put) this.log.put("", String(key), value, by);
          for (const key of remove) this.log.delete("", String(key), by);
          if (this.log.db.group("turn", by.turn).length) this.step({ oid: null, turn: by.turn, message: signed(note || "Change data", agent), by: who });
        });
      } catch (error) {
        throw new Refused(400, error.message);
      }
      return { written: this.log.db.group("turn", by.turn).length };
    });
  },
};
const on = {
  /** A paired agent's token is a git password too. Gives the agent's name, for the step. */
  async gitKey({ key }) {
    const { id, owner } = this.need(),
      paired = await this.env.ACCOUNTS.getByName("all").pairedAs(key);
    return paired?.person.id === owner && reaches(paired, this.env.HOME ? id : "own") && paired.agent;
  },
};
export const app = { methods, on };
