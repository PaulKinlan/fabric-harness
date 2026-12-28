// The site's own model: its address, its settings, and what was spent on each day, by whom and in which app. The Meter called "all" has these.
import { outcome, Refused, unwrap } from "../../core/core.js";
import { dayOf } from "../../core/meter.js";
import { askSiteModel, listModels, newerThan, siteModel, tryModel } from "./model.js";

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
  return meter.settings();
}

// --- In the Meter ---

const methods = {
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
  },
  async change(settings) {
    await this.ctx.storage.put("settings", { ...(await this.ctx.storage.get("settings")), ...settings });
  },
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
  },
  async spent(person, app, dollars) {
    await this.take([["dollars", Infinity, dollars]]);
    this.note(person, app, 0, dollars);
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
};

export default {
  site: { "GET /api/admin-models": models, "POST /api/admin-settings": change },
  app: {
    async "POST /_fabric/api/model"(visit) {
      const { copy, account } = unwrap(await visit.app.asker(await visit.me())),
        person = visit.payer ?? account;
      // The site pays for new apps. Whoever makes a copy brings an account of their own.
      if (copy) throw new Refused(403, "A copy doesn't use this site's account. Pair your own agent or connect a model account");
      // The limit is for the account, and for the IP address only when nobody is signed in.
      return askSiteModel(visit.env, await visit.body(12_000_000), { visitor: person || (await visit.visitor()), person, app: visit.id });
    },
  },
  objects: {
    App: { methods: inApp },
    Meter: {
      tables: "CREATE TABLE IF NOT EXISTS used (day TEXT, person TEXT, app TEXT, questions INTEGER, dollars REAL, PRIMARY KEY (day, person, app)) WITHOUT ROWID",
      methods,
    },
  },
  state: async ({ env }, { from }) => ({ siteModel: !from && (await siteModel(env)) }),
};
