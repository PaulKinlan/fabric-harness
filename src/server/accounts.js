// People: a name and passkeys, and nothing else. After fabric-starter-kit's kernel/accounts.ts (Apache-2.0).
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { DurableObject } from "cloudflare:workers";
import { outcome, random, Refused, sha256, toBytes, toText } from "./core.js";

const MONTH = 30 * 86_400_000,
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
      CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, person TEXT, title TEXT, at INTEGER);`);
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
    return this.one("SELECT id, name FROM people WHERE id = ?", id) ?? null;
  }
  async who(secret) {
    if (!secret) return null;
    const row = this.one("SELECT person FROM sessions WHERE hash = ? AND until > ?", await sha256(secret), Date.now());
    return row ? this.person(row.person) : null;
  }
  async signOut(secret) {
    if (secret) this.sql.exec("DELETE FROM sessions WHERE hash = ?", await sha256(secret));
  }

  signIn(step, body, { origin, host }) {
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
        return this.start(passkey.person);
      }
      throw new Refused(404, "Not found");
    });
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

/** Counts, for a day, what one visitor or everyone together has done. */
export class Meter extends DurableObject {
  async today() {
    const day = new Date().toISOString().slice(0, 10),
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
}
