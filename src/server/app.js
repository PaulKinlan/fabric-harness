// One app: its versions, its data and its log. Until someone signs in to keep it, an app is a draft: its versions are only here, and it is
// deleted after a week. After that, the repository in Artifacts is the real copy of the code. This object keeps the text of the
// newest version ("head", which the owner edits) and of the last one that started ("live", which everyone else gets).
import { DurableObject } from "cloudflare:workers";
import { app as pairing } from "../features/pairing/app.js";
import { DataLog } from "../shared/datalog.js";
import { checkFiles, isAppFile, mergeFiles } from "../shared/merge.js";
import { outcome, random, Refused, sha256, within } from "./core.js";
import { createRepo, forkRepo, passGit, withDraft, withRepo } from "./git.js";
import { arrive, leave, moveCode, NOBODY, open, takeOver } from "./move.js";
import { bringProject, PROJECT, projectCommit, projectPack } from "./project.js";
import { load, runApp, Store, whyNot } from "./run.js";

export const UNNAMED = "A new app";
const KEEP = 20_000, // Entries in the log.
  WEEK = 7 * 86_400_000,
  MONTH = 30 * 86_400_000,
  MINUTES = 5 * 60_000;
const line = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "Change the app";

class SqlBackend {
  constructor(sql) {
    this.sql = sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS data (scope TEXT, key TEXT, value TEXT, PRIMARY KEY (scope, key)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, who TEXT, turn TEXT, run TEXT, scope TEXT, key TEXT,
        before TEXT, after TEXT, active INTEGER, undoes TEXT);
      CREATE INDEX IF NOT EXISTS log_key ON log (scope, key, seq);
      CREATE INDEX IF NOT EXISTS log_turn ON log (turn);
      CREATE INDEX IF NOT EXISTS log_run ON log (run);`);
  }
  rows(text, ...values) {
    return this.sql.exec(text, ...values).toArray();
  }
  get(scope, key) {
    return this.rows("SELECT value FROM data WHERE scope = ? AND key = ?", scope, key)[0]?.value;
  }
  set(scope, key, text) {
    if (text === null) return void this.sql.exec("DELETE FROM data WHERE scope = ? AND key = ?", scope, key);
    if (this.get(scope, key) === undefined && this.rows("SELECT count(*) AS n FROM data")[0].n >= 20_000) throw new Error("An app can keep up to 20,000 records");
    this.sql.exec("INSERT INTO data VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value", scope, key, text);
  }
  list(scope, prefix) {
    return this.rows("SELECT key, value FROM data WHERE scope = ? AND substr(key, 1, ?) = ? ORDER BY key LIMIT 5000", scope, prefix.length, prefix).map((row) => [
      row.key,
      row.value,
    ]);
  }
  append(entry) {
    const { at, who, turn, run, scope, key, before, after, active, undoes } = entry;
    const [{ seq }] = this.rows(
      "INSERT INTO log (at, who, turn, run, scope, key, before, after, active, undoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq",
      ...[at, who, turn, run, scope, key, before, after, active ? 1 : 0, undoes],
    );
    if (seq % 100 === 0) this.sql.exec("DELETE FROM log WHERE seq <= ?", seq - KEEP);
  }
  entries(rows) {
    return rows.map((row) => ({ ...row, active: Boolean(row.active) }));
  }
  group(field, id) {
    return this.entries(this.rows(`SELECT * FROM log WHERE ${field === "turn" ? "turn" : "run"} = ? ORDER BY seq`, id));
  }
  after(scope, key, seq) {
    return this.entries(this.rows("SELECT * FROM log WHERE scope = ? AND key = ? AND seq > ? ORDER BY seq", scope, key, seq));
  }
  setActive(seq, active) {
    this.sql.exec("UPDATE log SET active = ? WHERE seq = ?", active ? 1 : 0, seq);
  }
  lastRun(who) {
    return this.rows("SELECT run FROM log WHERE active = 1 AND run IS NOT NULL AND turn IS NULL AND who IS ? ORDER BY seq DESC LIMIT 1", who)[0]?.run ?? null;
  }
}

export class App extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS files (which TEXT, path TEXT, text TEXT, PRIMARY KEY (which, path));
      CREATE TABLE IF NOT EXISTS steps (n INTEGER PRIMARY KEY AUTOINCREMENT, oid TEXT, turn TEXT, message TEXT, at INTEGER, by TEXT, undoes TEXT, undone INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS drafts (n INTEGER PRIMARY KEY AUTOINCREMENT, oid TEXT UNIQUE, parent TEXT, files TEXT, message TEXT);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, person TEXT, until INTEGER, once INTEGER);`);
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
  step({ oid, turn = null, message, by, undoes = null }) {
    this.sql.exec("INSERT INTO steps (oid, turn, message, at, by, undoes) VALUES (?, ?, ?, ?, ?, ?)", oid, turn, message, Date.now(), by, undoes);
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
      }
    });
    return { head: oid, live: this.read("live"), problem };
  }

  repo(use) {
    const { id, draft } = this.need();
    return draft ? withDraft(this.sql, use) : withRepo(this.env, id, use);
  }

  /** Makes a draft. Gives a ticket, which lets one browser in as its owner. */
  create(id, { harness, title, files, seed, from, base }) {
    return outcome(() =>
      this.inTurn(async () => {
        if (this.read("about")) throw new Refused(409, "There is an app here already");
        this.check(files);
        for (const path of Object.keys(files)) this.checkPlace(path);
        const owner = `draft-${id}`;
        // `base` is the repository and the commit that this app's history goes on from.
        this.write("about", { id, owner, harness, title: line(title), from: from ?? null, base: base ?? { repo: PROJECT, oid: projectCommit }, made: Date.now(), draft: true });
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
    if (!this.read("about")?.draft) return;
    await this.ctx.storage.deleteAll();
    this.ctx.abort("The draft is over"); // The tables are gone, so this starts again from nothing.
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
  /** What the draft's owner takes to the sign-in page, so that nobody else can claim the draft. */
  claimCode(who) {
    return outcome(async () => {
      if (!this.need(who).draft) throw new Refused(409, "This app is saved already");
      const code = random();
      this.write("claim", { hash: await sha256(code), until: Date.now() + 30 * 60_000 });
      return code;
    });
  }
  /** Lets a person who signed in on the main site in here. With a claim code, the draft becomes theirs and gets its repository. */
  welcome(person, code) {
    return outcome(async () => {
      this.need();
      let claimed = false;
      if (code) claimed = await this.inTurn(() => this.claim(person, code));
      return { claimed, title: this.need().title, ticket: await this.session(person, true) };
    });
  }
  async claim(person, code) {
    const about = this.need(),
      claim = this.read("claim");
    if (!about.draft) throw new Refused(409, "This app is saved already");
    if (!claim || claim.until < Date.now() || claim.hash !== (await sha256(code))) throw new Refused(403, "That link is too old. Choose Save in the app again");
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
      this.sql.exec("DELETE FROM meta WHERE name = 'claim'");
      this.sql.exec("DELETE FROM sessions");
      // What the draft's owner did stays theirs.
      this.sql.exec("UPDATE data SET scope = ? WHERE scope = ?", `user:${person.id}`, `user:${about.owner}`);
      this.sql.exec("UPDATE log SET scope = ? WHERE scope = ?", `user:${person.id}`, `user:${about.owner}`);
      this.sql.exec("UPDATE log SET who = ? WHERE who = ?", person.id, about.owner);
      this.sql.exec("UPDATE steps SET by = ? WHERE by = ?", person.id, about.owner);
      this.write("about", { ...about, owner: person.id, draft: false });
    });
    await this.ctx.storage.deleteAlarm();
    return true;
  }
  // The app's repository: a fork of the app it was copied from, or of Selvedge itself.
  async fork({ id, base }) {
    if (base?.url) {
      // From another site. When that is gone by now, the app goes on from Selvedge.
      await createRepo(this.env, id);
      return withRepo(this.env, id, async (repo) => {
        try {
          await repo.takeFrom(base.url);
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
      const { id, harness, title, draft, from, made, owner } = this.need(),
        yours = owner === who;
      return {
        ...{ id, harness, title, from, owner: yours, draft },
        ...(yours && { head: this.read("head"), live: this.read("live"), problem: this.read("problem"), git: Boolean(this.read("key")), ends: draft ? made + WEEK : null }),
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
        throw new Refused(422, `The app failed: ${String(error?.message ?? error).slice(0, 1000)}`);
      }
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
        const about = this.need();
        if (about.title === UNNAMED && !done.same) this.write("about", { ...about, title: message.slice(0, 60) });
        return { head: done.head, live: done.live, problem: done.problem, same: Boolean(done.same) };
      } finally {
        // Also when it is refused: the agent then starts from the newest version.
        this.sql.exec("DELETE FROM meta WHERE name = 'turn'");
        this.sql.exec("DELETE FROM files WHERE which = 'work'");
      }
    });
  }

  run(asked, user) {
    return outcome(async () => {
      this.need();
      if (!this.read("live")) throw new Refused(503, "This app has no version that starts yet");
      try {
        return await runApp(this.env, this.files("live"), this.log, asked, user, { who: user?.id ?? null, run: random(9) });
      } catch (error) {
        throw new Refused(500, `The app failed: ${String(error?.message ?? error).slice(0, 500)}`);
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
      return this.sql.exec("SELECT n, oid, turn, message, at, undoes, undone FROM steps ORDER BY n DESC LIMIT 100").toArray();
    });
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

  /** What a fork starts with: the live code, and only the data that the app's share() gives. */
  copy() {
    return outcome(async () => {
      const about = this.need(),
        files = this.files("live");
      if (!this.read("live")) throw new Refused(409, "This app has no version that starts yet");
      let seed = {};
      try {
        seed = await within(10_000, (await load(this.env, files)).share(new Store(this.log, "", {})));
        if (JSON.stringify(seed).length > 1_000_000) seed = {};
      } catch (error) {
        console.warn("share()", error);
      }
      // A draft has no repository to fork, so its copy starts where it did.
      const base = about.draft ? about.base : { repo: about.id, oid: this.read("live") };
      return { files, seed, base, harness: about.harness, title: about.title };
    });
  }

  // --- A site with one app, and moving ---

  /** Makes sure that the site's one app is there. */
  open() {
    return outcome(async () => {
      if (!this.opened) await this.inTurn(() => open(this));
      this.opened = true;
      return { owned: this.need().owner !== NOBODY, blank: this.read("blank") === this.read("head") };
    });
  }
  takeOver(person, code) {
    return outcome(() => takeOver(this, person, code));
  }
  moveCode(who) {
    return outcome(() => moveCode(this, who));
  }
  leave(asked) {
    return outcome(() => leave(this, asked));
  }
  arrive(given, here) {
    return outcome(() => this.inTurn(() => arrive(this, given, new URL(here))));
  }

  // --- git ---

  newKey(who) {
    return outcome(async () => {
      if (this.need(who).draft) throw new Refused(409, "Save the app first. It then gets a repository");
      const key = random(24);
      this.write("key", await sha256(key));
      return key;
    });
  }
  // Anyone can clone, as anyone can read an app's source. Only its owner has the password to push, or an agent that is paired with them.
  async git(key, writes, path, request, paired = null) {
    const { id, draft, owner } = this.need();
    if (draft) return new Response("This app is a draft, and has no repository yet", { status: 404 });
    if (writes) {
      const kept = this.read("key");
      if (paired ? paired.person.id !== owner : !kept || !key || (await sha256(key)) !== kept)
        return new Response("This needs the app's git password", { status: 401, headers: { "www-authenticate": 'Basic realm="Selvedge"' } });
    }
    if (path !== "git-receive-pack") return (await passGit(this.env, id, path, request)).response;
    return this.inTurn(async () => {
      const { pushed, response } = await passGit(this.env, id, path, request);
      if (pushed) await this.afterPush(paired?.agent);
      return response;
    });
  }
  async afterPush(agent) {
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
      this.step({ oid: head, message: `Pushed with git${agent ? ` (${agent})` : ""}`, by: owner });
      if (!problem) return void (await this.settle(head, files));
      this.write("head", head);
      this.write("problem", problem);
    });
  }
}
Object.assign(App.prototype, pairing.methods);
