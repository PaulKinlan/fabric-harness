// Admins: who they are, and what they see and change at /admin.
import { outcome, Refused, sha256, unwrap } from "../../core/core.js";

const WEEK = 7 * 86_400_000;
/** What /admin shows. */
async function overview({ env, accounts, secret }) {
  const user = unwrap(await accounts.mustBeAdmin(secret)),
    meter = env.METER.getByName("all"),
    [everything, usage, settings, newApps, made, alerts, audit, problems] = await Promise.all([
      accounts.everything(),
      meter.usage(),
      meter.settings(),
      meter.newApps(),
      env.METER.getByName("apps").today(),
      meter.alerts(),
      accounts.auditTrail(),
      accounts.problems(),
    ]);
  return {
    user,
    home: env.HOME,
    ...everything,
    usage: { ...usage, today: { ...usage.today, apps: made.counts.everyone ?? 0 } },
    settings,
    newApps,
    alerts,
    audit,
    problems,
    gateway: Number(env.SITE_GATEWAY_DOLLARS) || null,
  };
}
async function setAdmin(visit) {
  unwrap(await visit.accounts.mustBeAdmin(visit.secret));
  const { person, admin } = await visit.body(5000);
  return unwrap(await visit.accounts.setAdmin(visit.secret, String(person), admin === true));
}
async function changeNewApps(visit) {
  const admin = unwrap(await visit.accounts.mustBeAdmin(visit.secret)),
    body = await visit.body(5000),
    next = unwrap(await visit.env.METER.getByName("all").changeNewApps(body));
  await visit.accounts.audit({ actor: admin.id, action: "new-apps.change", detail: JSON.stringify(body) });
  return next;
}

const methods = {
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
      this.audit?.({ actor: user.id, action: "admin.code", detail: "" });
      return {};
    });
  },
  setAdmin(secret, person, admin) {
    return outcome(async () => {
      const by = await this.admin(secret);
      if (!this.one("SELECT 1 FROM people WHERE id = ?", person)) throw new Refused(404, "There is no such account");
      if (admin) this.sql.exec("INSERT OR IGNORE INTO admins VALUES (?, ?, ?)", person, by.id, Date.now());
      else {
        if (!this.one("SELECT 1 FROM admins WHERE person != ?", person)) throw new Refused(409, "The site needs at least one admin. Add another first");
        this.sql.exec("DELETE FROM admins WHERE person = ?", person);
      }
      this.audit?.({ actor: by.id, action: admin ? "admin.grant" : "admin.remove", detail: person });
      return {};
    });
  },
  /** For the admin page: the newest accounts and apps, and how many there are. */
  async everything() {
    const rows = (text, ...values) => this.sql.exec(text, ...values).toArray(),
      drafts = "FROM made WHERE at > ? AND id NOT IN (SELECT id FROM apps)",
      since = Date.now() - WEEK;
    return {
      people: rows(`SELECT id, name, at, id IN (SELECT person FROM admins) AS admin, (SELECT count(*) FROM apps WHERE person = people.id) AS apps
        FROM people ORDER BY admin DESC, at DESC LIMIT 500`).map((row) => ({ ...row, admin: Boolean(row.admin) })),
      apps: rows("SELECT id, title, person, at FROM apps ORDER BY at DESC LIMIT 500"),
      drafts: rows(`SELECT id, at ${drafts} ORDER BY at DESC LIMIT 200`, since),
      count: { people: this.one("SELECT count(*) AS n FROM people").n, apps: this.one("SELECT count(*) AS n FROM apps").n, drafts: this.one(`SELECT count(*) AS n ${drafts}`, since).n },
    };
  },
};

export default {
  site: {
    "GET /admin": (visit) => visit.page("admin/admin"),
    "GET /api/admin": overview,
    "POST /api/admin-code": async (visit) => unwrap(await visit.accounts.useCode(visit.secret, (await visit.body(5000)).code)),
    "POST /api/admin-person": setAdmin,
    "POST /api/admin-new-apps": changeNewApps,
  },
  links: [
    { place: 10, href: "/admin", text: "Admin", show: (user) => user.admin },
    ...[
      { place: 11, href: "/admin", text: "Overview" },
      { place: 13, href: "/admin#people-title", text: "Accounts" },
      { place: 14, href: "/admin#apps-title", text: "Apps" },
      { place: 15, href: "/admin#problems-title", text: "Errors" },
    ].map((link) => ({ ...link, under: "/admin", bar: true, show: (user) => user.admin })),
  ],
  objects: { Accounts: { tables: "CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY)", methods } },
};
