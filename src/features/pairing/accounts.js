// The pairings, in the Accounts object. `asked_to_pair` has those under way, and `paired` those that work. Only hashes of tokens and codes are kept.
import { outcome, random, Refused, sha256 } from "../../core/core.js";
import { UNNAMED } from "../../core/app.js";
import { ID } from "../../core/visit.js";
import { HOMEPAGE, reaches } from "./where.js";

const MINUTE = 60_000,
  TRIES = 5;

const hex = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
// Without control and invisible characters, which could make one name look like another.
const nameOf = (name) => {
  const text = String(name ?? "")
    .replace(/[\p{C}\p{Z}\s]+/gu, " ")
    .trim()
    .slice(0, 40);
  if (!text) throw new Refused(400, 'Say who you are, as { "name": "..." }');
  return text;
};

const isApp = (id, env) => (env.HOME ? ID.test(id) : id === "own");

const tables = `
  CREATE TABLE IF NOT EXISTS asked_to_pair (id TEXT PRIMARY KEY, name TEXT, app TEXT, person TEXT, hash TEXT, tries INTEGER DEFAULT 0, until INTEGER);
  CREATE TABLE IF NOT EXISTS paired (id TEXT PRIMARY KEY, person TEXT, app TEXT, name TEXT, hash TEXT UNIQUE, at INTEGER, used INTEGER);
  CREATE INDEX IF NOT EXISTS paired_person ON paired (person);
  CREATE TABLE IF NOT EXISTS paired_also (agent TEXT, app TEXT, PRIMARY KEY (agent, app));`;

const methods = {
  async signedIn(secret) {
    const user = await this.who(secret);
    if (!user) throw new Refused(401, "Sign in first");
    return user;
  },
  // An app that this person owns, or null for all of them.
  // The app itself knows its owner, also on a site with one app.
  async ownApp(person, app) {
    if (!app) {
      if (!this.env.HOME) throw new Refused(400, "This site has one app. Pair with that");
      return null;
    }
    if (app === HOMEPAGE && this.env.HOME) {
      if (!(await this.person(person))?.admin) throw new Refused(403, "Only admins can change the homepage");
      return { id: HOMEPAGE, title: "The homepage" };
    }
    const { ok } = isApp(app, this.env) ? await this.env.APPS.getByName(app).state(person) : {};
    if (!ok?.owner) throw new Refused(403, "That app isn't saved in your account");
    return { id: app, title: ok.title };
  },
  /** An agent asks to be paired. */
  pairAsk(name, app) {
    return outcome(async () => {
      const id = crypto.randomUUID(),
        agent = nameOf(name),
        until = Date.now() + 30 * MINUTE;
      this.sql.exec("DELETE FROM asked_to_pair WHERE until < ?", Date.now());
      this.sql.exec("INSERT INTO asked_to_pair (id, name, app, until) VALUES (?, ?, ?, ?)", id, agent, app, until);
      return { id, agent, until };
    });
  },
  // `left` is how many milliseconds something still works. A time would depend on the clock of the person's computer.
  /** What the page shows: who asks, if someone does, and which app it is about. */
  pairAsking(secret, id, app) {
    return outcome(async () => {
      const user = await this.signedIn(secret),
        row = id && this.one("SELECT name, app, person, until FROM asked_to_pair WHERE id = ? AND until > ?", id, Date.now());
      if (id && (!row || row.person)) throw new Refused(404, "This link has been used, or is too old. Ask your agent for a new one");
      const about = (row ? row.app : app) || (this.env.HOME ? null : "own");
      return {
        user: { name: user.name },
        agent: row?.name ?? null,
        left: row ? row.until - Date.now() : null,
        app: about && (await this.ownApp(user.id, about).catch(() => ({ id: about, title: null }))),
        one: !this.env.HOME,
        have: id ? [] : this.agentsOf(user.id).map((one) => ({ id: one.id, name: one.name, app: one.app, can: Boolean(about) && reaches(one, about) })),
      };
    });
  },
  /** Lets an agent that is paired already change one more app, or the homepage. It keeps its token. */
  pairAlso(secret, id, app) {
    return outcome(async () => {
      const user = await this.signedIn(secret);
      if (!app) throw new Refused(400, "Say which app");
      const about = await this.ownApp(user.id, app),
        agent = this.agentsOf(user.id).find((one) => one.id === id);
      if (!agent) throw new Refused(404, "That agent isn't paired with your account");
      if (!reaches(agent, app)) this.sql.exec("INSERT OR IGNORE INTO paired_also VALUES (?, ?)", id, app);
      return { agent: agent.name, app: about };
    });
  },
  /** Gives the code that the person passes back to the agent. */
  pairApprove(secret, id, app) {
    return outcome(async () => {
      const user = await this.signedIn(secret),
        code = `CONF-${hex(4)}`,
        hash = await sha256(code);
      await this.ownApp(user.id, app);
      const row = this.one(
        "UPDATE asked_to_pair SET person = ?, app = ?, hash = ?, until = ? WHERE id = ? AND person IS NULL AND until > ? RETURNING name",
        ...[user.id, app, hash, Date.now() + 10 * MINUTE, id, Date.now()],
      );
      if (!row) throw new Refused(404, "This link has been used, or is too old. Ask your agent for a new one");
      return { code, agent: row.name, left: 10 * MINUTE };
    });
  },
  pairConfirm(id, code) {
    return outcome(async () => {
      const hash = await sha256(code.trim().toUpperCase());
      // The try is counted before the code is looked at, so that tries at the same time all count.
      const row = this.one("UPDATE asked_to_pair SET tries = tries + (person IS NOT NULL) WHERE id = ? AND until > ? RETURNING *", id, Date.now());
      if (!row) throw new Refused(404, "Nobody is pairing with that agentId. Register again");
      if (!row.person) throw new Refused(409, "The person hasn't approved this yet");
      if (row.hash !== hash) {
        if (row.tries >= TRIES) this.sql.exec("DELETE FROM asked_to_pair WHERE id = ?", id);
        throw new Refused(403, row.tries >= TRIES ? "That was the last try. Register again" : "That isn't the code");
      }
      this.sql.exec("DELETE FROM asked_to_pair WHERE id = ?", id);
      return this.pair(row, row.name);
    });
  },
  /** A code that the person gives to an agent first. Whoever has it is paired at once, so it works once and for ten minutes. */
  pairCode(secret, app, here, title) {
    return outcome(async () => {
      const user = await this.signedIn(secret),
        id = `code:${crypto.randomUUID()}`,
        code = `PAIR-${hex(10)}`,
        until = Date.now() + 10 * MINUTE,
        hash = await sha256(code);
      const about = await this.ownApp(user.id, app);
      this.sql.exec("DELETE FROM asked_to_pair WHERE until < ?", Date.now());
      this.sql.exec("INSERT INTO asked_to_pair (id, app, person, hash, until) VALUES (?, ?, ?, ?, ?)", id, about?.id ?? null, user.id, hash, until);
      // An app that has no name yet takes one from what was asked of the agent, as it does when the agent in the page starts on it.
      // It is the app that sent the person here, which may be paired with all of their apps.
      if (here && title) {
        const mine = await this.ownApp(user.id, here).catch(() => null);
        if (mine?.title === UNNAMED) await this.env.APPS.getByName(mine.id).nameIt(title).catch(() => {}); // A name is never worth a pairing.
      }
      return { id, code, left: 10 * MINUTE, app: about };
    });
  },
  pairClaim(code, name) {
    return outcome(async () => {
      const agent = nameOf(name),
        hash = await sha256(code.trim().toUpperCase());
      const row = this.one("DELETE FROM asked_to_pair WHERE hash = ? AND id LIKE 'code:%' AND until > ? RETURNING id, person, app", hash, Date.now());
      if (!row) throw new Refused(403, "That code has been used, or is too old. Ask the person for a new one");
      return this.pair(row, agent);
    });
  },
  /** The pairing keeps the id that it was asked for with, so the page can see that it is there now. */
  async pair({ id, person, app }, name) {
    const token = `selvedge_agent_${random()}`,
      hash = await sha256(token),
      user = await this.person(person);
    if (!user) throw new Refused(403, "That account is gone");
    if (this.one("SELECT count(*) AS n FROM paired WHERE person = ?", person).n >= 50) throw new Refused(409, "This account has 50 agents. Disconnect one first");
    this.sql.exec("INSERT INTO paired VALUES (?, ?, ?, ?, ?, ?, NULL)", id, person, app, name, hash, Date.now());
    return { token, agent: name, app, person: { id: user.id, name: user.name } };
  },
  /** Who a token acts for, or null. Asked for each request, so that Disconnect works at once. */
  async pairedAs(token) {
    if (!token.startsWith("selvedge_agent_")) return null;
    const row = this.one(
      "UPDATE paired SET used = ? WHERE hash = ? AND person IN (SELECT id FROM people) RETURNING id, app, name, person, (SELECT name FROM people WHERE id = person) AS called, person IN (SELECT person FROM admins) AS admin",
      ...[Date.now(), await sha256(token)],
    );
    return row ? { id: row.id, agent: row.name, app: row.app, person: { id: row.person, name: row.called }, admin: Boolean(row.admin), also: this.alsoOf(row.id) } : null;
  },
  pairedOf(secret) {
    return outcome(async () => {
      const { id } = await this.signedIn(secret);
      return this.agentsOf(id);
    });
  },
  alsoOf(agent) {
    return this.sql.exec("SELECT app FROM paired_also WHERE agent = ?", agent).toArray().map((one) => one.app);
  },
  agentsOf(person) {
    return this.sql.exec("SELECT id, name, app, at, used FROM paired WHERE person = ? ORDER BY at DESC", person).toArray().map((one) => ({ ...one, also: this.alsoOf(one.id) }));
  },
  /** The agents that can change this app of `person`. Those paired with all apps don't get the homepage. For other features, which check who asks. */
  pairedWith(person, app) {
    return this.agentsOf(person).filter((one) => reaches(one, app));
  },
  disconnect(person, id) {
    const gone = Boolean(this.one("DELETE FROM paired WHERE id = ? AND person = ? RETURNING id", id, person));
    if (gone) this.sql.exec("DELETE FROM paired_also WHERE agent = ?", id);
    return gone;
  },
  unpair(secret, id) {
    return outcome(async () => {
      const user = await this.signedIn(secret);
      if (!this.disconnect(user.id, id)) throw new Refused(404, "That agent isn't paired with your account");
      return {};
    });
  },
  /** For when an app is deleted. */
  async unpairApp(person, app) {
    this.sql.exec("DELETE FROM paired WHERE person = ? AND app = ?", person, app);
    this.sql.exec("DELETE FROM paired_also WHERE app = ? OR agent NOT IN (SELECT id FROM paired)", app);
    this.sql.exec("DELETE FROM asked_to_pair WHERE person = ? AND app = ?", person, app);
  },
};
export const accounts = { tables, methods };
