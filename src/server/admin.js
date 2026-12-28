// What the admin page asks for. Only admins get an answer, except to `admin-code`, which makes the first one.
import { Refused, unwrap } from "./core.js";
import { listModels, newerThan, tryModel } from "./model.js";

const LIMITS = { dollars: 1000, each: 100_000, all: 1_000_000 };

export async function admin(env, secret, step, body) {
  const accounts = env.ACCOUNTS.getByName("all"),
    meter = env.METER.getByName("all");
  if (step === "admin-code") return unwrap(await accounts.useCode(secret, body.code));
  const user = unwrap(await accounts.mustBeAdmin(secret));

  if (step === "admin") {
    const [everything, usage, settings, made] = await Promise.all([accounts.everything(), meter.usage(), meter.settings(), env.METER.getByName("apps").today()]);
    return { user, home: env.HOME, ...everything, usage: { ...usage, today: { ...usage.today, apps: made.counts.everyone ?? 0 } }, settings, gateway: Number(env.SITE_GATEWAY_DOLLARS) || null };
  }
  if (step === "admin-models") {
    const models = await listModels(env),
      { model, price } = await meter.settings(),
      now = models.find((one) => one.name === model);
    if (now && now.price.join() !== price.join()) await meter.change({ price: now.price }); // Cloudflare changed it.
    return { models, newer: newerThan(model, models) };
  }
  if (step === "admin-person") return unwrap(await accounts.setAdmin(secret, String(body.person), body.admin === true));
  if (step === "admin-settings") {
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
  throw new Refused(404, "Not found");
}
