// People: a name and passkeys, and nothing else. After fabric-starter-kit's kernel/accounts.ts (Apache-2.0).
import { outcome, random, Refused, sha256 } from "./core.js";
import { WithParts } from "./parts.js";

const MONTH = 30 * 86_400_000,
  WEEK = 7 * 86_400_000;

export class Accounts extends WithParts {
  static has = WithParts.parts();
  constructor(ctx, env) {
    super(ctx, env);
    this.makeTables(`
      CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, person TEXT, until INTEGER);
      CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, person TEXT, title TEXT, at INTEGER);
      -- "harness" was the agent, when a new app could choose one.
      CREATE TABLE IF NOT EXISTS made (id TEXT PRIMARY KEY, harness TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS admins (person TEXT PRIMARY KEY, by TEXT, at INTEGER);
      CREATE INDEX IF NOT EXISTS apps_person ON apps (person);
      CREATE INDEX IF NOT EXISTS made_at ON made (at);`);
  }
  one(text, ...values) {
    return this.sql.exec(text, ...values).toArray()[0];
  }
  async start(person) {
    const secret = random();
    this.sql.exec("DELETE FROM sessions WHERE until < ?", Date.now());
    this.sql.exec("INSERT INTO sessions VALUES (?, ?, ?)", await sha256(secret), person, Date.now() + MONTH);
    return { secret, user: await this.person(person) };
  }
  async person(id) {
    const row = this.one("SELECT id, name, id IN (SELECT person FROM admins) AS admin FROM people WHERE id = ?", id);
    return row ? { ...row, admin: Boolean(row.admin) } : null;
  }
  async who(secret) {
    if (!secret) return null;
    const row = this.one("SELECT person FROM sessions WHERE hash = ? AND until > ?", await sha256(secret), Date.now());
    return row ? this.person(row.person) : null;
  }
  async signOut(secret) {
    if (secret) this.sql.exec("DELETE FROM sessions WHERE hash = ?", await sha256(secret));
  }
  /** Signs out every other browser of this person, and keeps the one with `keep` (if given). */
  async signOutOthers(person, keep) {
    const hash = keep ? await sha256(keep) : "";
    this.sql.exec("DELETE FROM sessions WHERE person = ? AND hash != ?", person, hash);
  }

  // --- Admins ---

  async admin(secret) {
    const user = await this.who(secret);
    if (!user) throw new Refused(401, "Sign in first");
    if (!user.admin) throw new Refused(403, "Only an admin can do that");
    return user;
  }
  mustBeAdmin(secret) {
    return outcome(() => this.admin(secret));
  }
  /** Every new app starts as a draft. One that nobody saved is gone after a week, from here too. */
  async madeApp(id) {
    this.sql.exec("DELETE FROM made WHERE at < ? AND id NOT IN (SELECT id FROM apps)", Date.now() - WEEK);
    this.sql.exec("INSERT OR REPLACE INTO made (id, at) VALUES (?, ?)", id, Date.now());
  }
  async addApp(person, id, title) {
    this.sql.exec("INSERT OR REPLACE INTO apps VALUES (?, ?, ?, ?)", id, person, title, Date.now());
  }
  async mayAdd(person) {
    return this.one("SELECT count(*) AS n FROM apps WHERE person = ?", person).n < 100;
  }
  async appsOf(person) {
    return this.sql.exec("SELECT id, title, at FROM apps WHERE person = ? ORDER BY at DESC", person).toArray();
  }
}
