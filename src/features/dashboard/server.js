// The dashboard: what someone has here, and what they can change about it. Everything needs a session on the main site, and only touches
// that person's own things.
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import { outcome, Refused, sha256, toText, unwrap } from "../../server/core.js";
import { visitorOf } from "../../server/model.js";

const bytesOf = (text) => new TextEncoder().encode(text);

/** GET gives everything the page shows. The rest are changes, by POST. */
export async function dashboard(env, request, { step, secret, url, body }) {
  const accounts = env.ACCOUNTS.getByName("all"),
    user = await accounts.who(secret);
  if (!user) throw new Refused(401, "Sign in first");
  const site = { origin: url.origin, host: url.hostname };

  if (step === "data") {
    const about = await accounts.aboutPerson(user.id),
      usage = await env.METER.getByName("all").usageOf(user.id, about.apps.map((app) => app.id), await visitorOf(request)),
      used = new Map(usage.apps.map((one) => [one.app, one]));
    return {
      user,
      ...about,
      apps: about.apps.map((app) => ({ ...app, url: `${url.protocol}//${app.id}.${url.host}/`, yours: used.get(app.id)?.yours ?? 0, others: used.get(app.id)?.others ?? 0 })),
      usage: { ...usage.today, on: usage.today.on && Boolean(env.AI) },
      signal: { rpId: url.hostname, userId: toText(bytesOf(user.id)) }, // For the browser to tell the password manager which passkeys are left.
    };
  }
  if (step === "rename" || step === "delete") {
    const id = String(body.app ?? "");
    if (!(await accounts.appsOf(user.id)).some((app) => app.id === id)) throw new Refused(404, "You have no such app");
    const app = env.APPS.getByName(id);
    if (step === "rename") {
      const title = unwrap(await app.rename(user.id, body.title));
      await accounts.retitle(user.id, id, title);
      return { title };
    }
    const gone = await app.remove(user.id);
    if (gone.error && gone.status !== 404) unwrap(gone); // 404: an earlier try got this far.
    await accounts.dropApp(user.id, id);
    return {};
  }
  if (step === "passkey-options") return unwrap(await accounts.passkeyOptions(user.id, site));
  if (step === "passkey-add") return unwrap(await accounts.addPasskey(user.id, body, { ...site, device: deviceOf(request) }));
  if (step === "passkey-remove") {
    unwrap(await accounts.removePasskey(user.id, String(body.id ?? ""), secret));
    // Whoever has the lost device is signed out of this person's apps too.
    await Promise.all((await accounts.appsOf(user.id)).map((app) => env.APPS.getByName(app.id).signOutEverywhere(user.id)));
    return {};
  }
  throw new Refused(404, "Not found");
}

/** Such as "Chrome on Mac", to tell passkeys apart. */
export function deviceOf(request) {
  const agent = request.headers.get("user-agent") ?? "",
    first = (names) => names.find(([, sign]) => sign.test(agent))?.[0];
  const browser = first([["Edge", /Edg/], ["Firefox", /Firefox|FxiOS/], ["Chrome", /Chrome|CriOS/], ["Safari", /Safari/]]),
    system = first([["iPhone", /iPhone/], ["iPad", /iPad/], ["Android", /Android/], ["Windows", /Windows/], ["Chromebook", /CrOS/], ["Mac", /Mac OS X/], ["Linux", /Linux/]]);
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? null);
}

// --- In the Accounts object ---

export const accounts = {
  tables: "CREATE TABLE IF NOT EXISTS passkey_notes (id TEXT PRIMARY KEY, name TEXT, at INTEGER, used INTEGER)",
  methods: {
    async aboutPerson(id) {
      const rows = (text) => this.sql.exec(text, id).toArray();
      return {
        joined: this.one("SELECT at FROM people WHERE id = ?", id).at,
        apps: rows("SELECT apps.id, title, apps.at, harness FROM apps LEFT JOIN made ON made.id = apps.id WHERE person = ? ORDER BY apps.at DESC"),
        // A passkey from before there were notes is the one that the account was made with.
        passkeys: rows(`SELECT passkeys.id, passkey_notes.name, coalesce(passkey_notes.at, people.at) AS at, used
          FROM passkeys JOIN people ON people.id = person LEFT JOIN passkey_notes ON passkey_notes.id = passkeys.id WHERE person = ? ORDER BY at`),
      };
    },
    /** Remembers when a passkey was made, on what device, and when it was last used. */
    notePasskey(id, { name = null, at = null, used = Date.now() }) {
      this.sql.exec(
        "INSERT INTO passkey_notes VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET used = excluded.used",
        ...[id, name, at, used],
      );
    },
    async retitle(person, id, title) {
      this.sql.exec("UPDATE apps SET title = ? WHERE id = ? AND person = ?", title, id, person);
    },
    async dropApp(person, id) {
      this.sql.exec("DELETE FROM made WHERE id IN (SELECT id FROM apps WHERE id = ? AND person = ?)", id, person); // Or the admin page takes it for a draft.
      this.sql.exec("DELETE FROM apps WHERE id = ? AND person = ?", id, person);
    },
    passkeyOptions(person, { host }) {
      return outcome(async () => {
        const { name } = this.one("SELECT name FROM people WHERE id = ?", person),
          has = this.sql.exec("SELECT id FROM passkeys WHERE person = ?", person).toArray();
        if (has.length >= 20) throw new Refused(409, "An account can have up to 20 passkeys");
        const options = await generateRegistrationOptions({
          rpName: "Selvedge",
          rpID: host,
          userName: name,
          userID: bytesOf(person),
          attestationType: "none",
          excludeCredentials: has,
          authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
        });
        return { options, id: this.remember({ challenge: options.challenge, passkeyFor: person }) };
      });
    },
    addPasskey(person, { id, response }, { origin, host, device }) {
      return outcome(async () => {
        const kept = this.recall(id);
        if (kept.passkeyFor !== person) throw new Refused(403, "That was asked for by someone else");
        const { verified, registrationInfo } = await verifyRegistrationResponse({
          response,
          expectedChallenge: kept.challenge,
          expectedOrigin: origin,
          expectedRPID: host,
          requireUserVerification: false,
        }).catch(() => ({}));
        if (!verified || !registrationInfo) throw new Refused(400, "That passkey didn't check out");
        const { credential } = registrationInfo;
        if (this.one("SELECT 1 FROM passkeys WHERE id = ?", credential.id)) throw new Refused(409, "That passkey is in use already");
        this.sql.exec("INSERT INTO passkeys VALUES (?, ?, ?, ?)", credential.id, person, toText(credential.publicKey), credential.counter);
        this.notePasskey(credential.id, { name: device, at: Date.now(), used: null });
        return {};
      });
    },
    /** Also ends the person's other sessions, because the reason may be a lost device. */
    removePasskey(person, id, secret) {
      return outcome(async () => {
        const session = await sha256(secret);
        if (!this.one("SELECT 1 FROM passkeys WHERE id = ? AND person = ?", id, person)) throw new Refused(404, "You have no such passkey");
        if (!this.one("SELECT 1 FROM passkeys WHERE person = ? AND id != ?", person, id)) throw new Refused(409, "This is your only passkey. Add another first");
        this.sql.exec("DELETE FROM passkeys WHERE id = ?", id);
        this.sql.exec("DELETE FROM passkey_notes WHERE id = ?", id);
        this.sql.exec("DELETE FROM sessions WHERE person = ? AND hash != ?", person, session);
        return {};
      });
    },
  },
};

// --- In an App object ---

export const app = {
  methods: {
    rename(who, given) {
      return outcome(async () => {
        const about = this.need(who),
          title = String(given ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
        if (!title) throw new Refused(400, "Give the app a name");
        this.write("about", { ...about, title });
        return title;
      });
    },
    /** Deletes a saved app for good: its repository first, so that a try which fails there can be made again. Copies of it stay. */
    remove(who) {
      return outcome(() => {
        this.need(who);
        return this.inTurn(async () => {
          const { id, draft } = this.need(who);
          if (draft) throw new Refused(409, "Only a saved app can be deleted. A draft goes by itself");
          await this.env.ARTIFACTS.delete(id); // False when it is gone already.
          this.ctx.storage.transactionSync(() => {
            const tables = this.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'").toArray();
            for (const { name } of tables) this.sql.exec(`DELETE FROM "${name}"`);
          });
          return {};
        });
      });
    },
    async signOutEverywhere(person) {
      this.sql.exec("DELETE FROM sessions WHERE json_extract(person, '$.id') = ?", person);
    },
  },
};
