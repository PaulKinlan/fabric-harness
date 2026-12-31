// One app: its versions, its data and its log. Until someone signs in to keep it, an app is a draft: its versions are only here, and it is
// deleted after a week. After that, the repository in Artifacts is the real copy of the code. This object keeps the text of the
// newest version ("head", which the owner edits) and of the last one that started ("live", which everyone else gets).
import { outcome, random, Refused, sha256, within } from "./core.js";
import { SqlBackend } from "./data.js";
import { createRepo, forkRepo, withDraft, withRepo } from "./git.js";
import { WithParts } from "./parts.js";
import { bringProject, PROJECT, projectCommit, projectPack } from "./project.js";
import { explain, load, runApp, Store, whyNot } from "./run.js";
import { DataLog } from "./shared/datalog.js";
import { checkFiles, isAppFile, mergeFiles } from "./shared/merge.js";

export const UNNAMED = "A new app";
const WEEK = 7 * 86_400_000,
  MONTH = 30 * 86_400_000,
  MINUTES = 5 * 60_000;
const line = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "Change the app";

export class App extends WithParts {
  static has = WithParts.parts();
  constructor(ctx, env) {
    super(ctx, env);
    this.makeTables(`
      CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS files (which TEXT, path TEXT, text TEXT, PRIMARY KEY (which, path));
      CREATE TABLE IF NOT EXISTS steps (n INTEGER PRIMARY KEY AUTOINCREMENT, oid TEXT, turn TEXT, message TEXT, at INTEGER, by TEXT, undoes TEXT, undone INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS drafts (n INTEGER PRIMARY KEY AUTOINCREMENT, oid TEXT UNIQUE, parent TEXT, files TEXT, message TEXT);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, person TEXT, until INTEGER, once INTEGER);
      CREATE TABLE IF NOT EXISTS failures (day TEXT, path TEXT, message TEXT, n INTEGER, at INTEGER, PRIMARY KEY (day, path));
      CREATE TABLE IF NOT EXISTS visits (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who));`);
    this.log = new DataLog(new SqlBackend(this.sql));
    this.last = Promise.resolve();
  }
  // Commits and pushes go one at a time.
  inTurn(work) {
    const next = this.last.then(work, work);
    this.last = next.catch(() => {});
    return next;
  }
  read(name) {
    const row = this.sql.exec("SELECT value FROM meta WHERE name = ?", name).toArray()[0];
    return row ? JSON.parse(row.value) : null;
  }
  write(name, value) {
    this.sql.exec("INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value", name, JSON.stringify(value));
  }
  files(which) {
    return Object.fromEntries(this.sql.exec("SELECT path, text FROM files WHERE which = ? ORDER BY path", which).toArray().map((row) => [row.path, row.text]));
  }
  keepFiles(which, files) {
    this.sql.exec("DELETE FROM files WHERE which = ?", which);
    for (const [path, text] of Object.entries(files)) this.sql.exec("INSERT INTO files VALUES (?, ?, ?)", which, path, text);
  }
  need(who) {
    const about = this.read("about");
    if (!about) throw new Refused(404, "There is no app here");
    if (who !== undefined && about.owner !== who) throw new Refused(403, "Only this app's owner can do that");
    return about;
  }
  /** Gives an app that has no name yet one from what was asked. An app that has a name keeps it. */
  nameIt(asked) {
    const about = this.need(),
      named = String(asked ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (about.title !== UNNAMED || !named || named === UNNAMED) return about.title;
    this.write("about", { ...about, title: named });
    return named;
  }
  step({ oid, turn = null, message, by, undoes = null }) {
    this.sql.exec("INSERT INTO steps (oid, turn, message, at, by, undoes) VALUES (?, ?, ?, ?, ?, ?)", oid, turn, message, Date.now(), by, undoes);
  }
  /** Records that the live app failed a request, for its owner to see. Kept for 30 days, and cleared when a new version goes live. */
  noteFailure(path, message) {
    const now = Date.now(),
      day = new Date(now).toISOString().slice(0, 10);
    this.sql.exec("DELETE FROM failures WHERE day < ?", new Date(now - 30 * 86_400_000).toISOString().slice(0, 10));
    this.sql.exec(
      "INSERT INTO failures (day, path, message, n, at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(day, path) DO UPDATE SET n = n + 1, message = excluded.message, at = excluded.at",
      day,
      String(path ?? "/").slice(0, 200),
      String(message ?? "").slice(0, 300),
      now,
    );
    this.sql.exec("DELETE FROM failures WHERE rowid NOT IN (SELECT rowid FROM failures ORDER BY at DESC LIMIT 30)");
  }
  /** Counts one view of the app's pages. Someone signed in is counted by their account; anyone else is just a number. */
  noteVisit(who) {
    const now = Date.now(),
      day = new Date(now).toISOString().slice(0, 10);
    this.sql.exec("DELETE FROM visits WHERE day < ?", new Date(now - 30 * 86_400_000).toISOString().slice(0, 10));
    this.sql.exec("INSERT INTO visits (day, who, n) VALUES (?, ?, 1) ON CONFLICT(day, who) DO UPDATE SET n = n + 1", day, String(who || "anon").slice(0, 64));
  }
  /** How many views of the app's pages today and in the last 7 days. Views by people who aren't signed in aren't kept as who. */
  visits() {
    const now = Date.now(),
      day = new Date(now).toISOString().slice(0, 10),
      since = new Date(now - 6 * 86_400_000).toISOString().slice(0, 10),
      only = (where, ...values) => this.sql.exec(`SELECT coalesce(sum(n), 0) AS n FROM visits WHERE ${where}`, ...values).one().n;
    return { today: only("day = ?", day), week: only("day >= ?", since) };
  }
  /** A fault that a page's script reported, from the edge script (POST /_fabric/api/fault). */
  recordFault(path, message) {
    return outcome(async () => {
      this.need();
      this.noteFailure(String(path ?? "/").slice(0, 200), `Script: ${String(message ?? "").slice(0, 300)}`);
      this.tell("problem", { kind: "script", path, message });
      return {};
    });
  }
  /** All that failed since the live version came, for the owner's agent. */
  failures(who) {
    return outcome(async () => {
      this.need(who);
      return this.sql.exec("SELECT path, message, n AS times, at FROM failures ORDER BY at DESC").toArray().map((one) => ({ ...one, at: new Date(one.at).toISOString() }));
    });
  }
  /** What failed today, or null. The newest path and message, and how many times. */
  failuresToday() {
    const day = new Date().toISOString().slice(0, 10),
      rows = this.sql.exec("SELECT path, message, n, at FROM failures WHERE day = ? ORDER BY at DESC", day).toArray();
    if (!rows.length) return null;
    return { count: rows.reduce((all, one) => all + one.n, 0), path: rows[0].path, message: rows[0].message, at: rows[0].at };
  }

  // A new version is always kept. It goes live only if it starts.
  async settle(oid, files) {
    const data = this.log.db.list("", ""),
      problem = await whyNot(this.env, files, data);
    this.ctx.storage.transactionSync(() => {
      this.write("head", oid);
      this.write("problem", problem);
      this.keepFiles("head", files);
      if (!problem) {
        this.write("live", oid);
        this.keepFiles("live", files);
        this.sql.exec("DELETE FROM failures"); // A new version is live: what the last one failed on is history.
      }
    });
    if (problem) this.tell("problem", { kind: "version", path: "/", message: problem });
    return { head: oid, live: this.read("live"), problem };
  }

  repo(use) {
    const { id, draft } = this.need();
    return draft ? withDraft(this.sql, use) : withRepo(this.env, id, use);
  }

  /** Makes a draft. Gives a ticket, which lets one browser in as its owner. */
  create(id, { title, files, seed, from, base }) {
    return outcome(() =>
      this.inTurn(async () => {
        if (this.read("about")) throw new Refused(409, "There is an app here already");
        this.check(files);
        for (const path of Object.keys(files)) this.checkPlace(path);
        const owner = `draft-${id}`;
        // `base` is the repository and the commit that this app's history goes on from.
        this.write("about", { id, owner, title: line(title), from: from ?? null, base: base ?? { repo: PROJECT, oid: projectCommit }, made: Date.now(), draft: true });
        await this.ctx.storage.setAlarm(Date.now() + WEEK);
        const message = from ? `Fork ${line(title)}` : "A blank page";
        const oid = await this.repo((repo) => repo.commit({}, files, message));
        this.step({ oid, message, by: owner });
        if (seed)
          try {
            await within(10_000, (await load(this.env, files)).seed(seed, new Store(this.log, "", {})));
          } catch (error) {
            console.warn("seed()", error);
          }
        const { problem } = await this.settle(oid, files);
        return { id, problem, ticket: await this.session({ id: owner, name: "You" }, true) };
      }),
    );
  }
  async alarm() {
    const about = this.read("about");
    if (about?.draft && about.made + WEEK <= Date.now()) {
      await this.ctx.storage.deleteAll();
      this.ctx.abort("The draft is over"); // The tables are gone, so this starts again from nothing.
      return;
    }
    if (about?.draft) await this.wakeBy(about.made + WEEK);
    await Promise.all(this.tell("alarm"));
  }
  /** Asks for an alarm at this time or before. An object has only one, so each `on.alarm` looks for itself what is due, and asks again. */
  async wakeBy(time) {
    const set = await this.ctx.storage.getAlarm();
    if (set === null || time < set) await this.ctx.storage.setAlarm(time);
  }
  check(files) {
    try {
      checkFiles(files);
    } catch (error) {
      throw new Refused(400, error.message);
    }
  }

  checkPlace(path) {
    if (!isAppFile(path)) throw new Refused(400, `Put ${path.slice(0, 80)} in app/ or agent/. The app's files are there, and in AGENTS.md`);
  }

  // --- Who is here ---

  // A ticket works once and for a few minutes, in an address. A session is what a browser keeps for it.
  async session(person, once = false) {
    const secret = random();
    this.sql.exec("DELETE FROM sessions WHERE until < ?", Date.now());
    this.sql.exec("INSERT INTO sessions VALUES (?, ?, ?, ?)", await sha256(secret), JSON.stringify(person), Date.now() + (once ? MINUTES : MONTH), once ? 1 : 0);
    return secret;
  }
  enter(ticket) {
    return outcome(async () => {
      this.need();
      const row = this.sql.exec("DELETE FROM sessions WHERE hash = ? AND once = 1 AND until > ? RETURNING person", await sha256(String(ticket)), Date.now()).toArray()[0];
      if (!row) throw new Refused(400, "That link has been used, or is too old");
      return this.session(JSON.parse(row.person));
    });
  }
  async who(secret) {
    if (!secret) return null;
    const row = this.sql.exec("SELECT person FROM sessions WHERE hash = ? AND once = 0 AND until > ?", await sha256(secret), Date.now()).toArray()[0];
    return row ? JSON.parse(row.person) : null;
  }
  async signOut(secret) {
    this.sql.exec("DELETE FROM sessions WHERE hash = ?", await sha256(secret));
  }
  /** Makes the draft this person's, for good. It gets its repository. */
  async save(person) {
    const about = this.need();
    if (!about.draft) throw new Refused(409, "This app is saved already");
    const drafts = this.sql.exec("SELECT oid, files, message FROM drafts ORDER BY n").toArray();
    await this.fork(about);
    const oids = await withRepo(this.env, about.id, async (repo) => {
      const made = new Map(),
        head = await repo.head();
      // Where the draft started, or the newest version when that is gone. This also starts over after a try that failed halfway.
      const from = about.base && (await repo.has(about.base.oid)) ? about.base.oid : head;
      if (from) await repo.startFrom(from);
      let before = from ? await repo.files(from) : {};
      for (const { oid, files, message } of drafts) {
        const after = JSON.parse(files);
        made.set(oid, await repo.commit(before, after, message));
        before = after;
      }
      if (!(await repo.push({ force: true }))) throw new Refused(409, "The repository couldn't be written. Try again");
      return made;
    });
    this.ctx.storage.transactionSync(() => {
      for (const [was, now] of oids) this.sql.exec("UPDATE steps SET oid = ? WHERE oid = ?", now, was);
      for (const name of ["head", "live"]) if (this.read(name)) this.write(name, oids.get(this.read(name)));
      const turn = this.read("turn");
      if (turn) this.write("turn", { ...turn, base: oids.get(turn.base) });
      this.sql.exec("DELETE FROM drafts");
      this.sql.exec("DELETE FROM sessions");
      // What the draft's owner did stays theirs.
      this.sql.exec("UPDATE data SET scope = ? WHERE scope = ?", `user:${person.id}`, `user:${about.owner}`);
      this.sql.exec("UPDATE log SET scope = ? WHERE scope = ?", `user:${person.id}`, `user:${about.owner}`);
      this.sql.exec("UPDATE log SET who = ? WHERE who = ?", person.id, about.owner);
      this.sql.exec("UPDATE steps SET by = ? WHERE by = ?", person.id, about.owner);
      this.write("about", { ...about, owner: person.id, draft: false });
    });
    await this.ctx.storage.deleteAlarm(); // The draft's. Features may still have something to do.
    await this.wakeBy(Date.now());
    return true;
  }
  // The app's repository: a fork of the app it was copied from, or of Selvedge itself.
  async fork({ id, base }) {
    if (base?.url) {
      // From another site. When that is gone by now, the app goes on from Selvedge.
      await createRepo(this.env, id);
      return withRepo(this.env, id, async (repo) => {
        try {
          await within(20_000, repo.takeFrom(base.url), "That site's repository took too long");
          await repo.startFrom(base.oid);
        } catch (error) {
          console.warn("The site this was copied from", error);
          await repo.takePack(await projectPack(this.env));
          await repo.startFrom(projectCommit);
        }
        await repo.push({ force: true });
      });
    }
    if (base && base.repo !== PROJECT && (await forkRepo(this.env, base.repo, id))) return;
    await bringProject(this.env);
    if (!(await forkRepo(this.env, PROJECT, id))) await createRepo(this.env, id);
  }

  state(who) {
    return outcome(async () => {
      const { id, title, draft, from, made, owner } = this.need(),
        yours = owner === who;
      return {
        ...{ id, title, from, owner: yours, draft },
        ...this.stateOf({ yours }),
        ...(yours && { head: this.read("head"), live: this.read("live"), problem: this.read("problem"), failures: this.failuresToday(), visits: this.visits(), ends: draft ? made + WEEK : null }),
      };
    });
  }
  source() {
    return outcome(async () => {
      const { id, title, from } = this.need();
      return { id, title, from, version: this.read("live"), files: this.files("live") };
    });
  }

  // --- The working copy, which only the owner's agent sees ---

  /** Starts one request to the agent. What it changes until finish() is one step. */
  begin(who, message) {
    return outcome(async () => {
      this.need(who);
      const head = this.read("head"),
        kept = this.read("turn");
      if (kept?.base !== head || !kept) this.keepFiles("work", this.files("head"));
      const turn = { id: random(9), message: line(message), base: head };
      this.write("turn", turn);
      return { turn: turn.id, files: this.files("work") };
    });
  }
  working() {
    const turn = this.read("turn");
    if (!turn) throw new Refused(409, "There is no request under way");
    return turn;
  }
  /** The files the owner's agent sees. */
  work(who) {
    return outcome(async () => {
      this.need(who);
      return this.files(this.read("turn") ? "work" : "head");
    });
  }
  edit(who, { path, text }) {
    return outcome(async () => {
      this.need(who);
      this.working();
      const files = this.files("work");
      if (text === null) {
        if (!(path in files)) throw new Refused(404, `There is no ${path}`);
        this.sql.exec("DELETE FROM files WHERE which = 'work' AND path = ?", path);
        return {};
      }
      this.checkPlace(path);
      this.check({ ...files, [path]: text });
      this.sql.exec("INSERT INTO files VALUES ('work', ?, ?) ON CONFLICT DO UPDATE SET text = excluded.text", path, text);
      return {};
    });
  }
  /** Asks the working copy something, with the real data. What it writes belongs to this request, so Undo takes it back too. */
  tryOut(user, asked) {
    return outcome(async () => {
      this.need(user.id);
      const turn = this.working();
      try {
        return await runApp(this.env, this.files("work"), this.log, asked, user, { who: user.id, turn: turn.id });
      } catch (error) {
        const message = explain(error).slice(0, 1000);
        this.tell("problem", { kind: "try", path: asked.url, message });
        throw new Refused(422, `The app failed: ${message}`);
      }
    });
  }
  /** Why the working copy wouldn't go live, or null. Changes nothing: it runs with a copy of the data. */
  checkWork(who) {
    return outcome(async () => {
      this.need(who);
      this.working();
      return { problem: await whyNot(this.env, this.files("work"), this.log.db.list("", "")) };
    });
  }
  finish(who) {
    return outcome(async () => {
      this.need(who);
      const { id, message, base } = this.working(),
        files = this.files("work");
      this.check(files);
      try {
        const done = await this.inTurn(() => this.commit(who, { base, files, message, turn: id }));
        if (!done.same) this.nameIt(message);
        return { head: done.head, live: done.live, problem: done.problem, same: Boolean(done.same) };
      } finally {
        // Also when it is refused: the agent then starts from the newest version.
        this.sql.exec("DELETE FROM meta WHERE name = 'turn'");
        this.sql.exec("DELETE FROM files WHERE which = 'work'");
      }
    });
  }

  /** `edits` is true for an owner who looks at what they haven't published. */
  run(asked, user, { edits = false } = {}) {
    return outcome(async () => {
      this.need();
      const unpublished = edits && this.read("edits") !== null;
      if (!unpublished && !this.read("live")) throw new Refused(503, "This app has no version that starts yet");
      try {
        return await runApp(this.env, this.files(unpublished ? "edits" : "live"), this.log, asked, user, { who: user?.id ?? null, run: random(9) });
      } catch (error) {
        const failed = `The app failed: ${explain(error).slice(0, 600)}`,
          path = (() => {
            try {
              return new URL(asked.url).pathname;
            } catch {
              return "/";
            }
          })();
        this.noteFailure(path, failed);
        this.tell("problem", { kind: "live", path, message: failed });
        throw new Refused(500, failed);
      }
    });
  }

  // Puts `files`, which were changed from version `base`, on top of the newest version.
  commit(who, { base, files, message, turn }) {
    return this.change(async (repo, head) => {
      if (base !== head && !(await repo.has(base))) throw new Refused(409, "The version this started from is gone");
      const now = await repo.files(head),
        was = base === head ? now : await repo.files(base);
      return { was: now, ...mergeFiles(was, now, files), step: { turn, message, by: who } };
    });
  }

  // Works out a change against the newest version, and again if someone pushed in between.
  async change(work) {
    for (let tries = 0; tries < 3; tries++) {
      const done = await this.repo(async (repo) => {
        const head = await repo.head(),
          { was, files, conflicts, step } = await work(repo, head);
        if (conflicts.length)
          throw new Refused(409, `Someone changed the same lines in ${conflicts.join(", ")} since. Nothing was saved over them`, { conflicts });
        if (JSON.stringify(Object.entries(was).sort()) === JSON.stringify(Object.entries(files).sort())) return { same: head, files, step };
        const oid = await repo.commit(was, files, step.message);
        return (await repo.push()) ? { oid, files, step } : null;
      });
      if (!done) continue;
      if (done.same) {
        // Nothing but data changed. That is a step too, so that it can be undone.
        if (done.step.turn && this.log.db.group("turn", done.step.turn).length) this.step({ ...done.step, oid: null });
        if (done.same !== this.read("head")) await this.settle(done.same, done.files);
        return { same: true, files: done.files, head: this.read("head"), live: this.read("live"), problem: this.read("problem") };
      }
      this.step({ ...done.step, oid: done.oid });
      return { ...(await this.settle(done.oid, done.files)), files: done.files };
    }
    throw new Refused(409, "Someone else keeps changing this app. Try again in a moment");
  }

  /** Takes back one step: its code as a new commit, and the data that its turn changed. A step that was undone is put back. */
  undo(who, n) {
    return outcome(() => {
      this.need(who);
      return this.inTurn(async () => {
        const step = this.sql.exec("SELECT * FROM steps WHERE n = ?", n).toArray()[0];
        if (!step) throw new Refused(404, "There is no such step");
        if (step.undoes) throw new Refused(400, "Undo or redo the step itself");
        if (step.n === this.sql.exec("SELECT min(n) AS n FROM steps").one().n) throw new Refused(400, "The first step can't be undone");
        const back = !step.undone;
        const result = !step.oid ? { head: this.read("head"), live: this.read("live"), problem: this.read("problem") } : await this.change(async (repo, head) => {
          const parent = await repo.parentOf(step.oid);
          const now = await repo.files(head),
            after = await repo.files(step.oid),
            before = await repo.files(parent);
          return {
            was: now,
            ...(back ? mergeFiles(after, now, before) : mergeFiles(before, now, after)),
            step: { message: line(`${back ? "Undo" : "Redo"}: ${step.message}`), by: who, undoes: String(n) },
          };
        });
        this.sql.exec("UPDATE steps SET undone = ? WHERE n = ?", back ? 1 : 0, n);
        const data = step.turn ? this.log[back ? "undoGroup" : "redoGroup"]("turn", step.turn, { who }) : { changed: [], kept: [] };
        const { head, live, problem } = result;
        return { head, live, problem, data };
      });
    });
  }
  /** Takes back the last thing this person did in the app. */
  undoLast(who) {
    return outcome(async () => {
      this.need();
      const run = who && this.log.lastRun(who);
      return run ? this.log.undoGroup("run", run, { who }) : { changed: [], kept: [], nothing: true };
    });
  }

  history(who) {
    return outcome(async () => {
      this.need(who);
      return this.steps("1 ORDER BY n DESC LIMIT 100");
    });
  }
  /** Steps with what each changed. `oid` is its commit, or null when it only changed data. `records` is how many records it wrote, as far
   * as the log goes back. `undoneIn` is the last step that undid or redid it, when that made a commit. */
  steps(where, ...values) {
    const rows = this.sql.exec(
      `SELECT n, oid, turn, message, at, undoes, undone, (SELECT min(n) FROM steps) AS first,
        (SELECT count(DISTINCT json_array(scope, key)) FROM log WHERE log.turn = steps.turn AND log.undoes IS NULL) AS records,
        (SELECT max(later.n) FROM steps AS later WHERE later.undoes = CAST(steps.n AS TEXT)) AS then_n FROM steps WHERE ${where}`,
      ...values,
    );
    return rows.toArray().map(({ first, then_n: n, ...step }) => ({
      ...step,
      undoable: step.n !== first && !step.undoes && Boolean(step.oid || step.records),
      undoneIn: n && { n, oid: this.sql.exec("SELECT oid FROM steps WHERE n = ?", n).one().oid },
    }));
  }

  /** The agent's own reads and writes. */
  data(who, { op, key, value, prefix }) {
    return outcome(async () => {
      this.need(who);
      const at = "",
        turn = this.read("turn")?.id ?? null,
        by = { who, turn, run: turn ? null : random(9) };
      try {
        if (op === "get") return this.log.get(at, key) ?? null;
        if (op === "list") return this.log.list(at, prefix ?? "");
        if (op === "put") return this.log.put(at, key, value, by);
        if (op === "delete") return this.log.delete(at, key, by);
      } catch (error) {
        throw new Refused(400, error.message);
      }
      throw new Refused(400, "That can't be done");
    });
  }
}
