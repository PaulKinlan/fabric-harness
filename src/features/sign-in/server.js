// Signing in with a passkey, and going from there into an app.
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { outcome, random, Refused, sha256, toBytes, toText, unwrap } from "../../core/core.js";
import { ID, json, personOf } from "../../core/visit.js";
import { passkeys } from "./passkeys.js";

const MINUTES = 5 * 60_000,
  NEW_ACCOUNTS_EACH = 20, // New passkeys a day, for each visitor's address, until the Worker's NEW_ACCOUNTS_EACH says otherwise.
  NEW_ACCOUNTS_ALL = 200; // And for everyone together.

// --- Addresses ---

const mostOf = (given, fallback) => {
  const number = Number(given);
  return given !== undefined && given !== "" && Number.isFinite(number) ? Math.max(0, Math.floor(number)) : fallback;
};

/** Stops one visitor making passkey after passkey to get past a limit on new apps (src/features/copies). */
async function someNewAccounts(visit) {
  const most = mostOf(visit.env.NEW_ACCOUNTS_EACH, NEW_ACCOUNTS_EACH),
    all = mostOf(visit.env.NEW_ACCOUNTS_ALL, NEW_ACCOUNTS_ALL),
    { full } = await visit.env.METER.getByName("sign-in").take([[`ip:${await visit.visitor()}`, most], ["all", all]]);
  if (full) throw new Refused(429, "Too many new passkeys today. Try again tomorrow");
}
const step = (name) => async (visit) => {
  if (name === "new-options") await someNewAccounts(visit);
  const { url, accounts } = visit,
    signed = unwrap(await accounts.signIn(name, await visit.body(50_000), { origin: url.origin, host: url.hostname, device: visit.request.headers.get("user-agent") ?? "" }));
  return signed.secret ? json({ user: signed.user }, { headers: visit.cookie(signed.secret, 30) }) : signed;
};
// On a site with one app, everything of ours is under /_fabric/.
const steps = (place) => Object.fromEntries(["new-options", "new", "options", "check"].map((name) => [`POST ${place}/${name}`, step(name)]));

/** From the main site into an app, as someone the app then knows. With a claim, a draft becomes theirs. */
async function enter(visit) {
  const { env, accounts } = visit,
    user = await visit.account(),
    { app, claim } = await visit.body(1000);
  if (!user) throw new Refused(401, "Sign in first");
  if (!ID.test(app ?? "")) throw new Refused(404, "There is no app here");
  if (env.HOME && (await env.METER.getByName("all").privacy()) && !(await accounts.hasAccess(user.id)))
    throw new Refused(403, "This site is private. Your account hasn't been approved yet", { requestAccess: `${visit.home}/_fabric/access` });
  if (claim && env.HOME && (await env.METER.getByName("all").newApps()).who === "approved" && !(await accounts.hasAccess(user.id)))
    throw new Refused(403, "Your account doesn't have access yet. Verify your email and wait for an admin to approve it", { requestAccess: `${visit.home}/_fabric/access` });
  if (claim && !(await accounts.mayAdd(user.id))) throw new Refused(409, "You can have up to 100 apps");
  const { claimed, title, ticket } = unwrap(await env.APPS.getByName(app).welcome(personOf(user), claim)); // The app's code isn't told who is an admin.
  if (claimed) await accounts.addApp(user.id, app, title);
  return { url: `${visit.appAt(app)}/_fabric/in?ticket=${ticket}` };
}

// --- In an app ---

const inApp = {
  /** What the draft's owner takes to the sign-in page, so that nobody else can claim the draft. */
  claimCode(who) {
    return outcome(async () => {
      if (!this.need(who).draft) throw new Refused(409, "This app is saved already");
      const code = random();
      this.write("claim", { hash: await sha256(code), until: Date.now() + 30 * 60_000 });
      return code;
    });
  },
  /** Lets a person who signed in on the main site in here. With a claim code, the draft becomes theirs and gets its repository. */
  welcome(person, code) {
    return outcome(async () => {
      this.need();
      let claimed = false;
      if (code) claimed = await this.inTurn(() => this.claim(person, code));
      return { claimed, title: this.need().title, ticket: await this.session(person, true) };
    });
  },
  async claim(person, code) {
    const claim = this.read("claim");
    if (!this.need().draft) throw new Refused(409, "This app is saved already");
    if (!claim || claim.until < Date.now() || claim.hash !== (await sha256(code))) throw new Refused(403, "That link is too old. Choose Save in the app again");
    await this.save(person);
    this.sql.exec("DELETE FROM meta WHERE name = 'claim'");
    return true;
  },
};

// --- Passkeys ---

const inAccounts = {
  remember(value) {
    const id = random(),
      now = Date.now();
    this.sql.exec("DELETE FROM asked WHERE until < ?", now);
    this.sql.exec("INSERT INTO asked VALUES (?, ?, ?)", id, JSON.stringify(value), now + MINUTES);
    return id;
  },
  recall(id) {
    const row = this.one("DELETE FROM asked WHERE id = ? RETURNING value, until", String(id));
    if (!row || row.until < Date.now()) throw new Refused(400, "That took too long. Start again");
    return JSON.parse(row.value);
  },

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
        this.tell("passkey", { id: credential.id, made: true, device });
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
        this.tell("passkey", { id: passkey.id, made: false, device });
        return this.start(passkey.person);
      }
      throw new Refused(404, "Not found");
    });
  },
};

export default {
  site: {
    "GET /sign-in": (visit) => visit.page("sign-in/sign-in"),
    ...steps("/api"),
    "POST /api/enter": enter,
    async "POST /api/sign-out"(visit) {
      await visit.accounts.signOut(visit.secret);
      return json({}, { headers: visit.cookie("", 0) });
    },
  },
  app: {
    "POST /_fabric/api/claim": async (visit) => ({ url: `${visit.home}/sign-in?app=${visit.id}#claim=${unwrap(await visit.app.claimCode(await visit.me()))}` }),
  },
  one: {
    "GET /_fabric/sign-in": (visit) => visit.page("sign-in/sign-in"),
    "GET /_fabric/account/me": async (visit) => ({ user: await visit.account(), apps: [] }),
    ...steps("/_fabric/account"),
  },
  objects: {
    App: { methods: inApp },
    Accounts: {
      tables: `
        CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, person TEXT, key TEXT, counter INTEGER);
        CREATE TABLE IF NOT EXISTS asked (id TEXT PRIMARY KEY, value TEXT, until INTEGER);`,
      methods: { ...inAccounts, ...passkeys },
    },
  },
  state: ({ env, home, id }) => ({ signIn: env.HOME ? `${home}/sign-in?app=${id}` : "/_fabric/sign-in" }),
};
