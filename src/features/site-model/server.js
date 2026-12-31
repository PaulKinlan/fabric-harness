// The site's own model: its address, its settings, and what was spent on each day, by whom and in which app. The Meter called "all" has these.
import { outcome, Refused, unwrap } from "../../core/core.js";
import { dayOf } from "../../core/meter.js";
import { askSiteModel, hearSpeech, listModels, newerThan, siteModel, tryModel } from "./model.js";

const LIMITS = { dollars: 1000, each: 100_000, all: 1_000_000 };

// --- For admins ---

const meterFor = async ({ env, accounts, secret }) => ({ user: unwrap(await accounts.mustBeAdmin(secret)), meter: env.METER.getByName("all") });

async function models(visit) {
  const { env } = visit,
    { meter } = await meterFor(visit);
  const models = await listModels(env),
    { model, price } = await meter.settings(),
    now = models.find((one) => one.name === model);
  if (now && now.price.join() !== price.join()) await meter.change({ price: now.price }); // Cloudflare changed it.
  return { models, newer: newerThan(model, models) };
}
async function change(visit) {
  const { env } = visit,
    { user, meter } = await meterFor(visit),
    body = await visit.body(5000);
  const changes = {};
  if (body.on !== undefined) changes.on = body.on === true;
  for (const [name, most] of Object.entries(LIMITS))
    if (body[name] !== undefined) {
      const value = body[name];
      if (typeof value !== "number" || !(value >= 0 && value <= most) || (name !== "dollars" && !Number.isInteger(value)))
        throw new Refused(400, `That limit has to be ${name === "dollars" ? "an amount" : "a whole number"} from 0 to ${most.toLocaleString("en")}`);
      changes[name] = value;
    }
  if (body.model !== undefined) {
    const model = (await listModels(env)).find((one) => one.name === body.model);
    if (!model) throw new Refused(400, "Workers AI doesn't offer that model to agents");
    await meter.spent(user.id, "", await tryModel(env, model));
    Object.assign(changes, { model: model.name, price: model.price });
  }
  await meter.change(changes);
  if (Object.keys(changes).length) await visit.accounts.audit({ actor: user.id, action: "site-model.change", detail: JSON.stringify(changes) });
  return meter.settings();
}

// --- In the Meter ---

const methods = {
  /** The Worker's vars, until an admin changes something. Kept on this object too, since only it writes them. */
  async settings() {
    if (!this.cached) {
      const most = (name) => Math.max(0, Number(this.env[name]) || 0);
      this.cached = {
        on: this.env.SITE_MODEL === "on",
        model: this.env.SITE_MODEL_ID,
        price: this.env.SITE_MODEL_PRICE.split(" ").map(Number), // Dollars for a million tokens: read, read again from the cache, and written.
        dollars: most("SITE_DOLLARS"),
        each: most("SITE_MODEL_EACH"),
        all: most("SITE_MODEL_ALL"),
        ...(await this.ctx.storage.get("settings")),
      };
    }
    return { ...this.cached };
  },
  async change(settings) {
    const now = await this.settings();
    await this.ctx.storage.put("settings", { ...((await this.ctx.storage.get("settings")) ?? {}), ...settings });
    this.cached = { ...now, ...settings };
  },
  /** How many questions a visitor who isn't signed in gets a day, or null when it is the same as for an account. */
  anonymousLimit() {
    const given = this.env.SITE_MODEL_ANON,
      number = Number(given);
    return given !== undefined && given !== "" && Number.isFinite(number) ? Math.max(0, Math.floor(number)) : null;
  },
  /** Counts one question to the site's model, unless a limit is reached. `limits` is { chars, maxTokens }: the room in dollars that the question may take is held first, so that many at once can't all pass the cap. Another kind of question gives its `dollars` instead. */
  async ask(visitor, person, app, { chars = 0, maxTokens = 0, dollars } = {}) {
    const settings = await this.settings();
    if (!settings.on) return { off: true };
    const [input, , output] = settings.price,
      hold = dollars ?? Math.max(1e-6, ((Math.max(0, chars) / 4) * input + Math.max(1, maxTokens) * output) / 1e6),
      anon = this.anonymousLimit(),
      each = person || anon === null ? settings.each : Math.min(settings.each, anon),
      { full, counts } = await this.take([
        [visitor, each],
        ["everyone", settings.all],
        ["dollars", settings.dollars, hold],
      ]);
    if (full) return { full, mine: full === visitor, hold };
    this.note(person, app, 1, 0);
    this.alert(settings, counts);
    return { settings, hold };
  },
  /** Takes back what `ask` held, and counts what the answer really cost. */
  async spent(person, app, dollars, hold = 0) {
    const settings = await this.settings(),
      { counts } = await this.take([["dollars", Infinity, dollars - hold]]);
    this.note(person, app, 0, dollars);
    this.alert(settings, counts);
  },
  /** Writes a note, once a day, when the day has used 80% of a limit, so that admins can see it. */
  alert(settings, counts) {
    if (!counts) return;
    const day = dayOf(Date.now()),
      hit = (kind, value, most) => {
        if (!(most > 0) || value < most * 0.8) return;
        this.sql.exec("INSERT OR IGNORE INTO alerts VALUES (?, ?, ?, ?)", day, kind, value, Date.now());
      };
    hit("dollars", counts.dollars ?? 0, settings.dollars);
    hit("questions", counts.everyone ?? 0, settings.all);
  },
  async alerts() {
    return this.sql.exec("SELECT kind, value, at FROM alerts WHERE day = ? ORDER BY at", dayOf(Date.now())).toArray();
  },
  note(person, app, questions, dollars) {
    const now = Date.now();
    this.sql.exec("DELETE FROM used WHERE day < ?", dayOf(now - 400 * 86_400_000));
    this.sql.exec(
      "INSERT INTO used VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET questions = questions + excluded.questions, dollars = dollars + excluded.dollars",
      ...[dayOf(now), person, app, questions, dollars],
    );
  },
  /** For the admin page: today, and the last 30 days by day, by account and by app. */
  async usage() {
    const { day, counts } = await this.today(),
      { everyone = 0, dollars = 0, ...visitors } = counts,
      since = dayOf(Date.now() - 29 * 86_400_000),
      by = (name) => this.sql.exec(`SELECT ${name} AS name, sum(questions) AS questions, sum(dollars) AS dollars FROM used WHERE day >= ? GROUP BY ${name}`, since).toArray();
    return { today: { day, questions: everyone, dollars, visitors: Object.keys(visitors).length }, days: by("day"), people: by("person"), apps: by("app") };
  },
};

const inApp = {
  /** Remembers who was signed in when they started this app, because a draft doesn't know its owner's account. */
  async startedBy(person) {
    this.write("starter", person);
  },
  /** Whether this app is a copy, and the account that a question from `who` counts for, or "". */
  asker(who) {
    return outcome(async () => {
      const { from, draft, owner } = unwrap(await this.state(who)); // `owner` says if `who` is.
      return { copy: Boolean(from), account: (draft && owner ? this.read("starter") : who) ?? "" };
    });
  },
  async modelStopped(message) {
    this.tell("problem", { kind: "model", path: "/", message });
  },
};

/** Where only approved accounts can make apps, only they can spend the site's money. */
async function onlyApproved(visit, person) {
  if (visit.env.HOME && (await visit.env.METER.getByName("all").newApps()).who === "approved" && !(await visit.accounts.hasAccess(person)))
    throw new Refused(403, "This site's model is only for approved accounts. Request access or connect your own model account", { requestAccess: `${visit.home}/_fabric/access` });
}
/** What is said in the sound of a video, for the first page, and for an app that isn't a copy. */
async function hear(visit, person) {
  await onlyApproved(visit, person);
  const { audio } = await visit.body(2_700_000);
  return { said: await hearSpeech(visit.env, audio, { visitor: person || (await visit.visitor()), person, app: visit.id ?? "" }) };
}

export default {
  site: {
    "POST /_fabric/api/hear": async (visit) => hear(visit, (await visit.account())?.id ?? ""),
    "GET /api/admin-models": models,
    "POST /api/admin-settings": change,
  },
  app: {
    async "POST /_fabric/api/hear"(visit) {
      const { copy, account } = unwrap(await visit.app.asker(await visit.me()));
      if (copy) throw new Refused(403, "A copy doesn't use this site's account");
      return hear(visit, visit.payer ?? account);
    },
    async "POST /_fabric/api/model"(visit) {
      const { copy, account } = unwrap(await visit.app.asker(await visit.me())),
        person = visit.payer ?? account;
      // The site pays for new apps. Whoever makes a copy brings an account of their own.
      if (copy) throw new Refused(403, "A copy doesn't use this site's account. Pair your own agent or connect a model account");
      await onlyApproved(visit, person);
      // The limit is for the account, and for the IP address only when nobody is signed in.
      const started = Date.now();
      const noteEnd = ({ reason, tokens }) => {
        console.log(JSON.stringify({ event: "model", rid: visit.rid, app: visit.id, reason, tokens, ms: Date.now() - started }));
        if (reason && reason !== "length") return;
        const message = reason ? `The model's answer was cut off at its length limit${tokens ? `, after ${tokens} tokens` : ""}` : "The model's answer broke off";
        return visit.app.modelStopped(message);
      };
      return askSiteModel(visit.env, await visit.body(12_000_000), { visitor: person || (await visit.visitor()), person, app: visit.id, noteEnd });
    },
  },
  objects: {
    App: { methods: inApp },
    Meter: {
      tables:
        "CREATE TABLE IF NOT EXISTS used (day TEXT, person TEXT, app TEXT, questions INTEGER, dollars REAL, PRIMARY KEY (day, person, app)) WITHOUT ROWID;" +
        "CREATE TABLE IF NOT EXISTS alerts (day TEXT, kind TEXT, value REAL, at INTEGER, PRIMARY KEY (day, kind))",
      methods,
    },
  },
  state: async (visit, { from }) => {
    if (from || !(await siteModel(visit.env))) return { siteModel: false };
    if (visit.env.HOME && (await visit.env.METER.getByName("all").newApps()).who === "approved") {
      const { account } = unwrap(await visit.app.asker(await visit.me())),
        person = visit.payer ?? account;
      if (!(await visit.accounts.hasAccess(person))) return { siteModel: false };
    }
    return { siteModel: true };
  },
};
