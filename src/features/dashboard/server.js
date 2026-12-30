// The dashboard: what someone has here, and what they can change about it. Everything needs a session on the main site, and only touches
// that person's own things.
import { outcome, Refused, toText, unwrap } from "../../core/core.js";
import { dayOf } from "../../core/meter.js";

// --- Addresses ---

const mine = async (visit) => (await visit.account()) ?? Promise.reject(new Refused(401, "Sign in first"));

async function data(visit) {
  const { env, url, accounts } = visit,
    user = await mine(visit),
    about = await accounts.aboutPerson(user.id),
    usage = await env.METER.getByName("all").usageOf(user.id, about.apps.map((app) => app.id)),
    used = new Map(usage.apps.map((one) => [one.app, one])),
    counted = await Promise.all(about.apps.map((app) => env.APPS.getByName(app.id).visits().catch(() => null)));
  return {
    user,
    ...about,
    apps: about.apps.map((app, at) => ({
      ...app,
      url: `${visit.appAt(app.id)}/`,
      yours: used.get(app.id)?.yours ?? 0,
      others: used.get(app.id)?.others ?? 0,
      visits: counted[at] ?? { today: 0, week: 0 },
    })),
    usage: { ...usage.today, on: usage.today.on && Boolean(env.AI) },
    signal: { rpId: url.hostname, userId: toText(new TextEncoder().encode(user.id)) }, // For the browser to tell the password manager which passkeys are left.
  };
}

/** One of the person's own apps, for a change to it. */
const change = (work) => async (visit) => {
  const user = await mine(visit),
    body = await visit.body(5000),
    id = String(body.app ?? "");
  if (!(await visit.accounts.appsOf(user.id)).some((app) => app.id === id)) throw new Refused(404, "You have no such app");
  return work(visit, { user, id, app: visit.env.APPS.getByName(id), body });
};
const rename = change(async ({ accounts }, { user, id, app, body }) => {
  const title = unwrap(await app.rename(user.id, body.title));
  await accounts.retitle(user.id, id, title);
  return { title };
});
const remove = change(async ({ accounts }, { user, id, app }) => {
  const gone = await app.remove(user.id);
  if (gone.error && gone.status !== 404) unwrap(gone); // 404: an earlier try got this far.
  await accounts.dropApp(user.id, id);
  await accounts.audit({ actor: user.id, action: "app.delete", detail: id });
  return {};
});

async function passkeyOptions(visit) {
  return unwrap(await visit.accounts.passkeyOptions((await mine(visit)).id, { host: visit.url.hostname }));
}
async function addPasskey(visit) {
  const user = await mine(visit),
    { origin, hostname: host } = visit.url;
  return unwrap(await visit.accounts.addPasskey(user.id, await visit.body(50_000), { origin, host, device: visit.request.headers.get("user-agent") ?? "" }));
}
async function removePasskey(visit) {
  const { env, accounts, secret } = visit,
    user = await mine(visit);
  unwrap(await accounts.removePasskey(user.id, String((await visit.body(5000)).id ?? ""), secret));
  // Whoever has the lost device is signed out of this person's apps too.
  await Promise.all((await accounts.appsOf(user.id)).map((app) => env.APPS.getByName(app.id).signOutEverywhere(user.id)));
  return {};
}

async function signOutOthers(visit) {
  const { env, accounts, secret } = visit,
    user = await mine(visit);
  unwrap(await accounts.signOutOthers(user.id, secret));
  await Promise.all((await accounts.appsOf(user.id)).map((app) => env.APPS.getByName(app.id).signOutEverywhere(user.id)));
  return {};
}

/** Such as "Chrome on Mac", to tell passkeys apart. */
function deviceOf(agent) {
  const first = (names) => names.find(([, sign]) => sign.test(agent))?.[0];
  const browser = first([["Edge", /Edg/], ["Firefox", /Firefox|FxiOS/], ["Chrome", /Chrome|CriOS/], ["Safari", /Safari/]]),
    system = first([["iPhone", /iPhone/], ["iPad", /iPad/], ["Android", /Android/], ["Windows", /Windows/], ["Chromebook", /CrOS/], ["Mac", /Mac OS X/], ["Linux", /Linux/]]);
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? null);
}

// --- In the objects ---

const inAccounts = {
  async aboutPerson(id) {
    const rows = (text) => this.sql.exec(text, id).toArray();
    return {
      joined: this.one("SELECT at FROM people WHERE id = ?", id).at,
      apps: rows("SELECT id, title, at FROM apps WHERE person = ? ORDER BY at DESC"),
      // A passkey from before there were notes is the one that the account was made with.
      passkeys: rows(`SELECT passkeys.id, passkey_notes.name, coalesce(passkey_notes.at, people.at) AS at, used
        FROM passkeys JOIN people ON people.id = person LEFT JOIN passkey_notes ON passkey_notes.id = passkeys.id WHERE person = ? ORDER BY at`),
    };
  },
  async retitle(person, id, title) {
    this.sql.exec("UPDATE apps SET title = ? WHERE id = ? AND person = ?", title, id, person);
  },
  async dropApp(person, id) {
    this.sql.exec("DELETE FROM made WHERE id IN (SELECT id FROM apps WHERE id = ? AND person = ?)", id, person); // Or the admin page takes it for a draft.
    this.sql.exec("DELETE FROM apps WHERE id = ? AND person = ?", id, person);
    await this.unpairApp?.(person, id); // From pairing, when the site has it.
  },
};

const inApp = {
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
};

const inMeter = {
  /** Today's questions of `person`, and the last 30 days of `apps` by app, from `person` and from anyone else. */
  async usageOf(person, apps) {
    const { counts } = await this.today(),
      { on, each, all, dollars } = await this.settings(),
      since = dayOf(Date.now() - 29 * 86_400_000);
    return {
      today: { on, each, questions: counts[person] ?? 0, usedUp: (counts.everyone ?? 0) >= all || (counts.dollars ?? 0) >= dollars },
      apps: this.sql
        .exec(
          `SELECT app, sum(CASE WHEN person = ? THEN questions ELSE 0 END) AS yours, sum(CASE WHEN person = ? THEN 0 ELSE questions END) AS others
          FROM used WHERE app IN (SELECT value FROM json_each(?)) AND day >= ? GROUP BY app`,
          ...[person, person, JSON.stringify(apps), since],
        )
        .toArray(),
    };
  },
};

export default {
  site: {
    "GET /_fabric/dashboard": (visit) => visit.page("dashboard/dashboard"),
    "GET /_fabric/dashboard/data": data,
    "POST /_fabric/dashboard/rename": rename,
    "POST /_fabric/dashboard/delete": remove,
    "POST /_fabric/dashboard/passkey-options": passkeyOptions,
    "POST /_fabric/dashboard/passkey-add": addPasskey,
    "POST /_fabric/dashboard/passkey-remove": removePasskey,
    "POST /_fabric/dashboard/sign-out-others": signOutOthers,
  },
  links: [{ place: 5, href: "/_fabric/dashboard", text: "Dashboard" }],
  objects: {
    Accounts: {
      // When a passkey was made, on what device, and when it was last used.
      tables: "CREATE TABLE IF NOT EXISTS passkey_notes (id TEXT PRIMARY KEY, name TEXT, at INTEGER, used INTEGER)",
      methods: inAccounts,
      on: {
        passkey({ id, made, device }) {
          const now = Date.now();
          if (made) this.sql.exec("INSERT OR REPLACE INTO passkey_notes VALUES (?, ?, ?, NULL)", id, deviceOf(device), now);
          else this.sql.exec("INSERT INTO passkey_notes VALUES (?, NULL, NULL, ?) ON CONFLICT DO UPDATE SET used = excluded.used", id, now);
        },
        passkeyGone({ id }) {
          this.sql.exec("DELETE FROM passkey_notes WHERE id = ?", id);
        },
      },
    },
    App: { methods: inApp },
    Meter: { methods: inMeter },
  },
};
