// People: a name and passkeys, and nothing else. After fabric-starter-kit's kernel/accounts.ts (Apache-2.0).
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { DurableObject } from "cloudflare:workers";
import { accounts as dashboard } from "../features/dashboard/server.js";
import { outcome, random, Refused, sha256, toBytes, toText } from "./core.js";

const MONTH = 30 * 86_400_000,
  WEEK = 7 * 86_400_000,
  MINUTES = 5 * 60_000;

export class Accounts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, person TEXT, key TEXT, counter INTEGER);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, person TEXT, until INTEGER);
      CREATE TABLE IF NOT EXISTS asked (id TEXT PRIMARY KEY, value TEXT, until INTEGER);
      CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, person TEXT, title TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS made (id TEXT PRIMARY KEY, harness TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS admins (person TEXT PRIMARY KEY, by TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY);`);
    this.sql.exec(dashboard.tables);
  }
  one(text, ...values) {
    return this.sql.exec(text, ...values).toArray()[0];
  }
  remember(value) {
    const id = random(),
      now = Date.now();
    this.sql.exec("DELETE FROM asked WHERE until < ?", now);
    this.sql.exec("INSERT INTO asked VALUES (?, ?, ?)", id, JSON.stringify(value), now + MINUTES);
    return id;
  }
  recall(id) {
    const row = this.one("DELETE FROM asked WHERE id = ? RETURNING value, until", String(id));
    if (!row || row.until < Date.now()) throw new Refused(400, "That took too long. Start again");
    return JSON.parse(row.value);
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

  signIn(step, body, { origin, host, device }) {
    return outcome(async () => {
      if (step === "new-options") {
        const name = String(body.name ?? "")
          .trim()
          .slice(0, 40);
        if (!name) throw new Refused(400, "Choose a name");
        const person = crypto.randomUUID();
        const options = await generateRegistrationOptions({
          rpName: "Selvedge",
          rpID: host,
          userName: name,
          userID: new TextEncoder().encode(person),
          attestationType: "none",
          authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
        });
        return { options, id: this.remember({ challenge: options.challenge, name, person }) };
      }
      if (step === "new") {
        const kept = this.recall(body.id);
        const { verified, registrationInfo } = await verifyRegistrationResponse({
          response: body.response,
          expectedChallenge: kept.challenge,
          expectedOrigin: origin,
          expectedRPID: host,
          requireUserVerification: false,
        }).catch(() => ({}));
        if (!verified || !registrationInfo) throw new Refused(400, "That passkey didn't check out");
        const { credential } = registrationInfo;
        this.sql.exec("INSERT INTO people VALUES (?, ?, ?)", kept.person, kept.name, Date.now());
        this.sql.exec("INSERT INTO passkeys VALUES (?, ?, ?, ?)", credential.id, kept.person, toText(credential.publicKey), credential.counter);
        this.notePasskey(credential.id, { name: device, at: Date.now() });
        return this.start(kept.person);
      }
      if (step === "options") {
        const options = await generateAuthenticationOptions({ rpID: host, allowCredentials: [], userVerification: "preferred" });
        return { options, id: this.remember({ challenge: options.challenge }) };
      }
      if (step === "check") {
        const kept = this.recall(body.id),
          passkey = this.one("SELECT * FROM passkeys WHERE id = ?", String(body.response?.id ?? ""));
        if (!passkey) throw new Refused(403, "This site doesn't know that passkey");
        const { verified, authenticationInfo } = await verifyAuthenticationResponse({
          response: body.response,
          expectedChallenge: kept.challenge,
          expectedOrigin: origin,
          expectedRPID: host,
          requireUserVerification: false,
          credential: { id: passkey.id, publicKey: toBytes(passkey.key), counter: passkey.counter },
        }).catch(() => ({}));
        if (!verified) throw new Refused(403, "That passkey didn't check out");
        this.sql.exec("UPDATE passkeys SET counter = ? WHERE id = ?", authenticationInfo.newCounter, passkey.id);
        this.notePasskey(passkey.id, {});
        return this.start(passkey.person);
      }
      throw new Refused(404, "Not found");
    });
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
  /** The first admin comes from ADMIN_CODE, a secret of the Worker, so only someone who runs the site can choose it. A code works once.
   * A new one lets someone back in when every admin has lost their passkey. */
  useCode(secret, code) {
    return outcome(async () => {
      const user = await this.who(secret);
      if (!user) throw new Refused(401, "Sign in first");
      const right = String(this.env.ADMIN_CODE ?? "").trim(),
        hash = await sha256(right),
        given = await sha256(String(code ?? "").trim());
      if (right.length < 20 || given !== hash || this.one("SELECT 1 FROM codes WHERE hash = ?", hash))
        throw new Refused(403, "That code is wrong, was used already, or has fewer than 20 characters");
      this.sql.exec("INSERT INTO codes VALUES (?)", hash);
      this.sql.exec("INSERT OR IGNORE INTO admins VALUES (?, ?, ?)", user.id, "code", Date.now());
      return {};
    });
  }
  setAdmin(secret, person, admin) {
    return outcome(async () => {
      const by = await this.admin(secret);
      if (!this.one("SELECT 1 FROM people WHERE id = ?", person)) throw new Refused(404, "There is no such account");
      if (admin) this.sql.exec("INSERT OR IGNORE INTO admins VALUES (?, ?, ?)", person, by.id, Date.now());
      else {
        if (!this.one("SELECT 1 FROM admins WHERE person != ?", person)) throw new Refused(409, "The site needs at least one admin. Add another first");
        this.sql.exec("DELETE FROM admins WHERE person = ?", person);
      }
      return {};
    });
  }
  /** For the admin page: the newest accounts and apps, and how many there are. */
  async everything() {
    const rows = (text, ...values) => this.sql.exec(text, ...values).toArray(),
      drafts = "FROM made WHERE at > ? AND id NOT IN (SELECT id FROM apps)",
      since = Date.now() - WEEK;
    return {
      people: rows(`SELECT id, name, at, id IN (SELECT person FROM admins) AS admin, (SELECT count(*) FROM apps WHERE person = people.id) AS apps
        FROM people ORDER BY admin DESC, at DESC LIMIT 500`).map((row) => ({ ...row, admin: Boolean(row.admin) })),
      apps: rows("SELECT apps.id, title, person, apps.at, harness FROM apps LEFT JOIN made ON made.id = apps.id ORDER BY apps.at DESC LIMIT 500"),
      drafts: rows(`SELECT id, harness, at ${drafts} ORDER BY at DESC LIMIT 200`, since),
      count: { people: this.one("SELECT count(*) AS n FROM people").n, apps: this.one("SELECT count(*) AS n FROM apps").n, drafts: this.one(`SELECT count(*) AS n ${drafts}`, since).n },
    };
  }

  /** Every new app starts as a draft. One that nobody saved is gone after a week, from here too. */
  async madeApp(id, harness) {
    this.sql.exec("DELETE FROM made WHERE at < ? AND id NOT IN (SELECT id FROM apps)", Date.now() - WEEK);
    this.sql.exec("INSERT OR REPLACE INTO made VALUES (?, ?, ?)", id, harness, Date.now());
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

const dayOf = (time) => new Date(time).toISOString().slice(0, 10);
Object.assign(Accounts.prototype, dashboard.methods);

/** Counts, for a day, what one visitor or everyone together has done. The one called "all" is for the site's model: it also has its
 * settings, and what was spent on each day, by whom and in which app. */
export class Meter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS used (day TEXT, person TEXT, app TEXT, questions INTEGER, dollars REAL, PRIMARY KEY (day, person, app)) WITHOUT ROWID");
    this.sql.exec("CREATE INDEX IF NOT EXISTS used_app ON used (app, day)");
  }
  async today() {
    const day = dayOf(Date.now()),
      kept = await this.ctx.storage.get("day");
    return kept?.day === day ? kept : { day, counts: {} };
  }
  /** `names` is [[name, most, by = 1], ...]. Counts them all, or none when one is full. */
  async take(names) {
    const kept = await this.today();
    for (const [name, most] of names) if ((kept.counts[name] ?? 0) >= most) return { full: name };
    for (const [name, , by = 1] of names) kept.counts[name] = (kept.counts[name] ?? 0) + by;
    await this.ctx.storage.put("day", kept);
    return {};
  }

  /** The Worker's vars, until an admin changes something. */
  async settings() {
    const most = (name) => Math.max(0, Number(this.env[name]) || 0);
    return {
      on: this.env.SITE_MODEL === "on",
      model: this.env.SITE_MODEL_ID,
      price: this.env.SITE_MODEL_PRICE.split(" ").map(Number), // Dollars for a million tokens: read, read again from the cache, and written.
      dollars: most("SITE_DOLLARS"),
      each: most("SITE_MODEL_EACH"),
      all: most("SITE_MODEL_ALL"),
      ...(await this.ctx.storage.get("settings")),
    };
  }
  async change(settings) {
    await this.ctx.storage.put("settings", { ...(await this.ctx.storage.get("settings")), ...settings });
  }
  /** Counts one question to the site's model, unless a limit is reached. */
  async ask(visitor, person, app) {
    const settings = await this.settings();
    if (!settings.on) return { off: true };
    const { full } = await this.take([
      [visitor, settings.each],
      ["everyone", settings.all],
      ["dollars", settings.dollars, 0],
    ]);
    if (full) return { full };
    this.note(person, app, 1, 0);
    return { settings };
  }
  async spent(person, app, dollars) {
    await this.take([["dollars", Infinity, dollars]]);
    this.note(person, app, 0, dollars);
  }
  note(person, app, questions, dollars) {
    const now = Date.now();
    this.sql.exec("DELETE FROM used WHERE day < ?", dayOf(now - 400 * 86_400_000));
    this.sql.exec(
      "INSERT INTO used VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET questions = questions + excluded.questions, dollars = dollars + excluded.dollars",
      ...[dayOf(now), person, app, questions, dollars],
    );
  }
  /** For the dashboard: today's questions of one visitor, and the last 30 days of `apps` by app, from `person` and from anyone else. */
  async usageOf(person, apps, visitor) {
    const { counts } = await this.today(),
      { on, each, all, dollars } = await this.settings(),
      since = dayOf(Date.now() - 29 * 86_400_000);
    return {
      today: { on, each, questions: counts[visitor] ?? 0, usedUp: (counts.everyone ?? 0) >= all || (counts.dollars ?? 0) >= dollars },
      apps: this.sql
        .exec(
          `SELECT app, sum(CASE WHEN person = ? THEN questions ELSE 0 END) AS yours, sum(CASE WHEN person = ? THEN 0 ELSE questions END) AS others
          FROM used WHERE app IN (SELECT value FROM json_each(?)) AND day >= ? GROUP BY app`,
          ...[person, person, JSON.stringify(apps), since],
        )
        .toArray(),
    };
  }
  /** For the admin page: today, and the last 30 days by day, by account and by app. */
  async usage() {
    const { day, counts } = await this.today(),
      { everyone = 0, dollars = 0, ...visitors } = counts,
      since = dayOf(Date.now() - 29 * 86_400_000),
      by = (name) => this.sql.exec(`SELECT ${name} AS name, sum(questions) AS questions, sum(dollars) AS dollars FROM used WHERE day >= ? GROUP BY ${name}`, since).toArray();
    return { today: { day, questions: everyone, dollars, visitors: Object.keys(visitors).length }, days: by("day"), people: by("person"), apps: by("app") };
  }
}
