// Core access control and private-by-default mode for both multi-app sites and single-app forks:
// create a passkey, submit your name and email (verified by email when EMAIL/MAIL_FROM is configured),
// and wait for an admin (multi-app) or the app owner (single-app) to grant access.
import { outcome, random, Refused, sha256, unwrap } from "../../core/core.js";
import { redirect } from "../../core/visit.js";

const DAY = 86_400_000,
  DECISIONS = { approve: "approved", decline: "declined", revoke: "revoked" };

const mailAt = (address) => {
  const value = String(address ?? "").trim();
  return value.length <= 254 && /^[^\s@<>"(),:;\\[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(value) ? value.toLowerCase() : null;
};
const nameOf = (name) =>
  String(name ?? "")
    .replace(/[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, 80);

const canMail = ({ env }) => Boolean(env.EMAIL && env.MAIL_FROM);
const isApprovedMode = async (env) => (await env.METER.getByName("all").newApps()).who === "approved";
const isPrivateSite = (env) => env.METER.getByName("all").privacy();
const wantsHtml = (visit) => visit.request.method === "GET" && /\btext\/html\b/i.test(visit.request.headers.get("accept") ?? "");
const isPublicAsset = (path) => /^\/_fabric\/(own\.css|favicon\.svg|page\/(sign-in|access|places)\/.+)$/.test(path);

// --- Request handlers ---

async function status(visit) {
  const isPrivate = await isPrivateSite(visit.env),
    one = !visit.env.HOME,
    required = one ? isPrivate : isPrivate || (await isApprovedMode(visit.env)),
    user = await visit.account(),
    base = { required, private: isPrivate, one, signedIn: Boolean(user), canMail: canMail(visit) };
  if (!user) return { ...base, approved: false, request: null };
  return { ...base, user: { id: user.id, name: user.name, admin: user.admin }, ...(await visit.accounts.accessStatus(user.id)) };
}

async function requestAccess(visit) {
  const { env, accounts, url } = visit,
    user = await visit.account();
  if (!user) throw new Refused(401, "Sign in or create a passkey first");
  const body = await visit.body(5000),
    name = nameOf(body.name),
    email = mailAt(body.email);
  if (!name) throw new Refused(400, "Enter your name");
  if (!email) throw new Refused(400, "Enter a valid email address");
  const verifyByEmail = canMail(visit);
  if (verifyByEmail) {
    const mailHash = await sha256(email);
    if (await env.METER.getByName(`mail ${mailHash}`).refusesMail()) throw new Refused(403, "That email address doesn't want mail from this site");
    const { full } = await env.METER.getByName("access-mail").take([
      [`acct:${user.id}`, 3],
      [`mail:${mailHash}`, 3],
      [`ip:${await visit.visitor()}`, 5],
      ["all", 100],
    ]);
    if (full) throw new Refused(429, "Too many verification emails today. Try again tomorrow");
  } else {
    const { full } = await env.METER.getByName("access-mail").take([
      [`acct:${user.id}`, 5],
      [`ip:${await visit.visitor()}`, 10],
      ["all", 100],
    ]);
    if (full) throw new Refused(429, "Too many access requests today. Try again tomorrow");
  }
  const begun = unwrap(await accounts.beginAccessRequest(user.id, name, email, { verifyByEmail }));
  if (begun.alreadyApproved) return { alreadyApproved: true };
  if (!verifyByEmail) return { sent: false, submitted: true, email: begun.email };
  // Contains no user-supplied text (such as name), so this cannot be used as a spam relay.
  try {
    await env.EMAIL.send({
      to: begun.email,
      from: env.MAIL_FROM,
      subject: `Verify your email for ${url.host}`,
      text: `Someone requested access to ${url.origin}/ with this email address.\n\nConfirm your email here:\n${url.origin}/_fabric/access/verify?key=${begun.key}\n\nThis link works once for 24 hours. If this wasn't you, you can ignore this email.\n`,
    });
  } catch (error) {
    console.error("access-mail", error);
    await accounts.cancelAccessCheck(user.id, begun.key);
    throw new Refused(502, "The verification email couldn't be sent. Try again in a moment");
  }
  return { sent: true, email: begun.email };
}

async function adminOverview(visit) {
  const meter = visit.env.METER.getByName("all"),
    overview = unwrap(await visit.accounts.adminAccessOverview(visit.secret, { requireVerified: canMail(visit) })),
    isPrivate = await meter.privacy();
  return {
    ...overview,
    who: visit.env.HOME ? (await meter.newApps()).who : null,
    private: isPrivate,
    one: !visit.env.HOME,
    canMail: canMail(visit),
  };
}

async function adminDecide(visit) {
  const { env, accounts, url, secret } = visit,
    body = await visit.body(5000),
    result = unwrap(await accounts.decideAccess(secret, String(body.person ?? ""), String(body.decision ?? "")));
  let emailed = false;
  if (result.status === "approved" && result.email && result.verified && canMail(visit)) {
    const refuses = await env.METER.getByName(`mail ${await sha256(result.email)}`).refusesMail();
    if (!refuses) {
      try {
        await env.EMAIL.send({
          to: result.email,
          from: env.MAIL_FROM,
          subject: `You have access to ${url.host}`,
          text: `Your access to ${url.origin}/ has been approved.\n\nSign in with your passkey to get started:\n${url.origin}/\n`,
        });
        emailed = true;
      } catch (error) {
        console.error("access-approved-mail", error);
      }
    }
  }
  return { ...result, emailed };
}

async function setPrivacy(visit) {
  const { user } = unwrap(await visit.accounts.mustBeAccessManager(visit.secret)),
    body = await visit.body(2000),
    next = await visit.env.METER.getByName("all").setPrivacy(body.private === true);
  await visit.accounts.audit?.({ actor: user.id, action: "access.privacy", detail: next ? "private" : "public" });
  return { private: next };
}

// --- Private mode gate ---

const ONE_PUBLIC = /^\/_fabric\/(sign-in|access(\/.*)?|account\/(me|new-options|new|options|check|setup)|api\/(sign-out|bring)|mcp|agents\/(register|confirm|claim)|git(\/.*)?)$/;
const SITE_PUBLIC = /^\/(sign-in|admin(\/access)?|api\/(me|new-options|new|options|check|sign-out|admin-code|admin|admin-access|admin-privacy)|_fabric\/(access(\/.*)?|places(\/waiting)?|mcp|agents\/(register|confirm|claim)|git(\/.*)?))$/;
const APP_PUBLIC = /^\/_fabric\/(in|own\.css|favicon\.svg|agent\.js|(lib|page|built-in)\/.+|mcp|agents\/(register|confirm|claim)|git(\/.*)?)$/;

async function before(visit) {
  if (!(await isPrivateSite(visit.env))) return;
  const { env, path } = visit;

  // Single-app site / fork.
  if (!env.HOME) {
    const { owned, blank } = unwrap(await visit.app.open());
    if (isPublicAsset(path) || ONE_PUBLIC.test(path)) return;
    if (path === "/" && !owned && blank) return; // own-site redirects to /_fabric/sign-in?setup.
    const user = await visit.account();
    if (user) {
      const isOwner = Boolean((await visit.app.state(user.id)).ok?.owner);
      if (isOwner || (await visit.accounts.hasAccess(user.id))) return;
    }
    if (wantsHtml(visit) && !path.startsWith("/_fabric/")) return redirect("/_fabric/access");
    if (!user)
      throw new Refused(401, "This site is private. Sign in or request access first", {
        signIn: `${visit.url.origin}/_fabric/sign-in?back=%2F_fabric%2Faccess`,
        requestAccess: `${visit.url.origin}/_fabric/access`,
      });
    throw new Refused(403, "This site is private. Your account hasn't been approved yet", {
      requestAccess: `${visit.url.origin}/_fabric/access`,
    });
  }

  // Multi-app main site.
  if (!visit.app) {
    if (isPublicAsset(path) || path.startsWith("/_fabric/page/admin/") || SITE_PUBLIC.test(path)) return;
    const user = await visit.account();
    if (user && (await visit.accounts.hasAccess(user.id))) return;
    if (wantsHtml(visit) && !path.startsWith("/api/") && !path.startsWith("/_fabric/")) return redirect("/_fabric/access");
    if (!user)
      throw new Refused(401, "This site is private. Sign in or request access first", {
        signIn: `${visit.home}/sign-in?back=%2F_fabric%2Faccess`,
        requestAccess: `${visit.home}/_fabric/access`,
      });
    throw new Refused(403, "This site is private. Your account hasn't been approved yet", {
      requestAccess: `${visit.home}/_fabric/access`,
    });
  }

  // Multi-app app subdomain.
  if (APP_PUBLIC.test(path)) return;
  const who = await visit.who();
  if (who) {
    const personId = who.id === `draft-${visit.id}` ? (await visit.app.asker(who.id)).ok?.account : who.id;
    if (personId && (await visit.accounts.hasAccess(personId))) return;
  }
  if (wantsHtml(visit) && !path.startsWith("/_fabric/")) return redirect(who ? `${visit.home}/_fabric/access` : `${visit.home}/sign-in?app=${visit.id}`);
  if (!who)
    throw new Refused(401, "This site is private. Sign in or request access first", {
      signIn: `${visit.home}/sign-in?app=${visit.id}`,
      requestAccess: `${visit.home}/_fabric/access`,
    });
  throw new Refused(403, "This site is private. Your account hasn't been approved yet", {
    requestAccess: `${visit.home}/_fabric/access`,
  });
}

// --- In the Meter called "all" ---

const inMeter = {
  async privacy() {
    const saved = await this.ctx.storage.get("private");
    return saved !== undefined ? Boolean(saved) : this.env.PRIVATE === "on";
  },
  async setPrivacy(on) {
    await this.ctx.storage.put("private", Boolean(on));
    return Boolean(on);
  },
};

// --- In the Accounts object ---

const tables = `
  CREATE TABLE IF NOT EXISTS access_requests (
    person TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    email_verified_at INTEGER,
    status TEXT NOT NULL DEFAULT 'pending',
    requested_at INTEGER NOT NULL,
    decided_at INTEGER,
    decided_by TEXT
  );
  CREATE TABLE IF NOT EXISTS access_email_checks (
    hash TEXT PRIMARY KEY,
    person TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    until INTEGER NOT NULL
  );`;

const methods = {
  async isOwnAppOwner(person) {
    if (this.env.HOME || !person) return false;
    return Boolean((await this.env.APPS.getByName("own").state(person)).ok?.owner);
  },
  async accessManager(secret) {
    const user = await this.who(secret);
    if (!user) throw new Refused(401, "Sign in first");
    if (this.env.HOME) {
      if (!user.admin) throw new Refused(403, "Only an admin can do that");
      return { user, ownerId: null };
    }
    if (!(await this.isOwnAppOwner(user.id))) throw new Refused(403, "Only this app's owner can do that");
    return { user, ownerId: user.id };
  },
  mustBeAccessManager(secret) {
    return outcome(() => this.accessManager(secret));
  },
  async hasAccess(person) {
    if (!person) return false;
    if (this.one("SELECT 1 FROM admins WHERE person = ?", person)) return true;
    if (await this.isOwnAppOwner(person)) return true;
    return Boolean(this.one("SELECT 1 FROM access_requests WHERE person = ? AND status = 'approved'", person));
  },
  async accessStatus(person) {
    const admin = Boolean(this.one("SELECT 1 FROM admins WHERE person = ?", person)),
      owner = await this.isOwnAppOwner(person),
      row = this.one(
        "SELECT name, email, email_verified_at, status, requested_at, decided_at FROM access_requests WHERE person = ?",
        person,
      );
    return {
      admin,
      owner,
      approved: admin || owner || row?.status === "approved",
      request: row
        ? {
            name: row.name,
            email: row.email,
            verified: Boolean(row.email_verified_at),
            status: row.status,
            requestedAt: row.requested_at,
            verifiedAt: row.email_verified_at,
            decidedAt: row.decided_at,
          }
        : null,
    };
  },
  async waitingAccessCount(requireVerified = true) {
    const where = requireVerified
      ? "email_verified_at IS NOT NULL AND status = 'pending' AND person NOT IN (SELECT person FROM admins)"
      : "status = 'pending' AND person NOT IN (SELECT person FROM admins)";
    return this.one(`SELECT count(*) AS n FROM access_requests WHERE ${where}`).n;
  },
  beginAccessRequest(person, name, email, { verifyByEmail = true } = {}) {
    return outcome(async () => {
      if (!this.one("SELECT 1 FROM people WHERE id = ?", person)) throw new Refused(404, "There is no such account");
      if (this.one("SELECT 1 FROM admins WHERE person = ?", person)) return { alreadyApproved: true };
      if (await this.isOwnAppOwner(person)) return { alreadyApproved: true };
      const existing = this.one("SELECT status FROM access_requests WHERE person = ?", person);
      if (existing?.status === "approved") return { alreadyApproved: true };
      const now = Date.now();
      this.sql.exec("DELETE FROM access_email_checks WHERE until < ? OR person = ?", now, person);
      this.sql.exec(
        `INSERT INTO access_requests (person, name, email, email_verified_at, status, requested_at, decided_at, decided_by)
         VALUES (?, ?, ?, NULL, 'pending', ?, NULL, NULL)
         ON CONFLICT(person) DO UPDATE SET
           name = excluded.name,
           email = excluded.email,
           email_verified_at = NULL,
           status = 'pending',
           requested_at = excluded.requested_at,
           decided_at = NULL,
           decided_by = NULL`,
        person,
        name,
        email,
        now,
      );
      if (!verifyByEmail) return { key: null, email, name };
      const key = random(),
        hash = await sha256(key),
        until = now + DAY;
      this.sql.exec("INSERT INTO access_email_checks (hash, person, name, email, until) VALUES (?, ?, ?, ?, ?)", hash, person, name, email, until);
      return { key, email, name };
    });
  },
  async cancelAccessCheck(person, key) {
    if (!key) return;
    this.sql.exec("DELETE FROM access_email_checks WHERE person = ? AND hash = ?", person, await sha256(String(key)));
  },
  accessCheck(key) {
    return outcome(async () => {
      const value = String(key ?? "");
      if (!value) throw new Refused(404, "This link has been used or is too old. Request a new verification email");
      const row = this.one("SELECT email, name FROM access_email_checks WHERE hash = ? AND until > ?", await sha256(value), Date.now());
      if (!row) throw new Refused(404, "This link has been used or is too old. Request a new verification email");
      return { email: row.email, name: row.name };
    });
  },
  verifyAccessEmail(key) {
    return outcome(async () => {
      const now = Date.now(),
        value = String(key ?? "");
      this.sql.exec("DELETE FROM access_email_checks WHERE until < ?", now);
      if (!value) throw new Refused(404, "This link has been used or is too old. Request a new verification email");
      const row = this.one(
        "DELETE FROM access_email_checks WHERE hash = ? AND until > ? RETURNING person, name, email",
        await sha256(value),
        now,
      );
      if (!row) throw new Refused(404, "This link has been used or is too old. Request a new verification email");
      const existing = this.one("SELECT status FROM access_requests WHERE person = ?", row.person),
        status = existing?.status === "approved" ? "approved" : "pending";
      this.sql.exec(
        `INSERT INTO access_requests (person, name, email, email_verified_at, status, requested_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(person) DO UPDATE SET
           name = excluded.name,
           email = excluded.email,
           email_verified_at = excluded.email_verified_at,
           status = excluded.status`,
        row.person,
        row.name,
        row.email,
        now,
        status,
        now,
      );
      return { email: row.email, name: row.name, status };
    });
  },
  adminAccessOverview(secret, { requireVerified = true } = {}) {
    return outcome(async () => {
      const { user, ownerId } = await this.accessManager(secret),
        rows = this.sql
          .exec(
            `SELECT
               p.id,
               p.name AS account_name,
               p.at AS joined_at,
               p.id IN (SELECT person FROM admins) AS admin,
               (SELECT count(*) FROM apps WHERE person = p.id) AS apps,
               r.name AS request_name,
               r.email,
               r.email_verified_at,
               r.status,
               r.requested_at,
               r.decided_at,
               r.decided_by,
               d.name AS decided_by_name
             FROM people p
             LEFT JOIN access_requests r ON r.person = p.id
             LEFT JOIN people d ON d.id = r.decided_by`,
          )
          .toArray()
          .map((row) => {
            const admin = Boolean(row.admin),
              owner = row.id === ownerId;
            return {
              id: row.id,
              accountName: row.account_name,
              name: row.request_name ?? row.account_name,
              email: row.email ?? "",
              verified: Boolean(row.email_verified_at),
              verifiedAt: row.email_verified_at,
              status: row.status ?? null,
              requestedAt: row.requested_at,
              decidedAt: row.decided_at,
              decidedByName: row.decided_by_name ?? null,
              joinedAt: row.joined_at,
              admin,
              owner,
              manager: admin || owner,
              apps: row.apps,
            };
          });
      const waiting = rows
          .filter((row) => !row.manager && row.status === "pending" && (requireVerified ? row.verified : true))
          .sort((a, b) => (b.verifiedAt ?? b.requestedAt ?? 0) - (a.verifiedAt ?? a.requestedAt ?? 0)),
        approved = rows
          .filter((row) => row.manager || row.status === "approved")
          .sort((a, b) => Number(b.manager) - Number(a.manager) || (b.decidedAt ?? b.joinedAt) - (a.decidedAt ?? a.joinedAt)),
        other = rows
          .filter((row) => !row.manager && row.status !== "approved" && !(row.status === "pending" && (requireVerified ? row.verified : true)))
          .sort((a, b) => (b.requestedAt ?? b.joinedAt) - (a.requestedAt ?? a.joinedAt));
      return { user, waiting, approved, other };
    });
  },
  decideAccess(secret, person, decision) {
    return outcome(async () => {
      const { user: by, ownerId } = await this.accessManager(secret);
      if (!Object.hasOwn(DECISIONS, decision)) throw new Refused(400, "Choose approve, decline, or revoke");
      const account = this.one("SELECT id, name FROM people WHERE id = ?", person);
      if (!account) throw new Refused(404, "There is no such account");
      if (this.one("SELECT 1 FROM admins WHERE person = ?", person) && decision !== "approve") throw new Refused(409, "Remove them as an admin first");
      if (person === ownerId && decision !== "approve") throw new Refused(409, "The app's owner always has access");
      const next = DECISIONS[decision],
        existing = this.one("SELECT name, email, email_verified_at, requested_at FROM access_requests WHERE person = ?", person),
        now = Date.now(),
        email = existing?.email ?? "";
      this.sql.exec(
        `INSERT INTO access_requests (person, name, email, email_verified_at, status, requested_at, decided_at, decided_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(person) DO UPDATE SET
           status = excluded.status,
           decided_at = excluded.decided_at,
           decided_by = excluded.decided_by`,
        person,
        existing?.name ?? account.name,
        email,
        existing?.email_verified_at ?? null,
        next,
        existing?.requested_at ?? now,
        now,
        by.id,
      );
      this.audit?.({ actor: by.id, action: `access.${decision}`, detail: email ? `${person} (${email})` : person });
      return { person, status: next, email, verified: Boolean(existing?.email_verified_at) };
    });
  },
};

const userRoutes = {
  "GET /_fabric/access": (visit) => visit.page("access/access"),
  "GET /_fabric/access/verify": (visit) => visit.page("access/verify"),
  "GET /_fabric/access/status": status,
  "POST /_fabric/access/request": requestAccess,
  "GET /_fabric/access/verify/check": async (visit) => unwrap(await visit.accounts.accessCheck(visit.url.searchParams.get("key") ?? "")),
  "POST /_fabric/access/verify": async (visit) => unwrap(await visit.accounts.verifyAccessEmail((await visit.body(2000)).key ?? "")),
};

export default {
  before,
  site: {
    ...userRoutes,
    "GET /admin/access": (visit) => visit.page("access/admin"),
    "GET /api/admin-access": adminOverview,
    "POST /api/admin-access": adminDecide,
    "POST /api/admin-privacy": setPrivacy,
  },
  one: {
    ...userRoutes,
    "GET /_fabric/access/admin": (visit) => visit.page("access/admin"),
    "GET /_fabric/access/admin/data": adminOverview,
    "POST /_fabric/access/admin/decide": adminDecide,
    "POST /_fabric/access/admin/privacy": setPrivacy,
  },
  links: [
    {
      place: 12.5,
      href: "/admin/access",
      under: "/admin",
      bar: true,
      text: "Access requests",
      short: "Access",
      show: (user) => user.admin,
      waiting: ({ accounts, env }) => accounts.waitingAccessCount(Boolean(env.EMAIL && env.MAIL_FROM)),
    },
  ],
  objects: { Accounts: { tables, methods }, Meter: { methods: inMeter } },
};
