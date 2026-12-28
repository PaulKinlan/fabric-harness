// The site's own model, so that someone can start without an account of their own. It answers in the shape of Chat Completions, as the
// router does. Admins choose the model, turn it off, and set the limits for questions and dollars, which are counted here. The AI Gateway
// has a spending limit too, but it lets a question through when it can't check.
import { waitUntil } from "cloudflare:workers";
import { Refused, sha256, within } from "./core.js";

const TOKENS = 64_000; // The most for one answer. Without a number, Workers AI may stop after a few hundred.

const meterOf = (env) => env.METER.getByName("all");
export const siteModel = async (env) => Boolean(env.AI) && (await meterOf(env).settings()).on;

const run = (env, model, { messages, tools, most = TOKENS }) =>
  env.AI.run(
    model,
    { messages, ...(tools?.length && { tools }), stream: true, stream_options: { include_usage: true }, reasoning_effort: "none", max_tokens: Math.min(most, TOKENS) },
    { gateway: { id: env.SITE_GATEWAY, collectLog: false } },
  );

/** What the limit for each visitor is counted by. */
export const visitorOf = async (request) => (await sha256(request.headers.get("cf-connecting-ip") ?? "local")).slice(0, 16);

/** `person` is an account's id, or "" for someone who isn't signed in. */
export async function askSiteModel(env, request, body, { person, app }) {
  const none = () => new Refused(404, "This site doesn't offer a model of its own");
  if (!env.AI) throw none();
  const { messages, tools } = body;
  if (!Array.isArray(messages) || !messages.length) throw new Refused(400, "`messages` is missing");
  const visitor = await visitorOf(request),
    meter = meterOf(env);
  const { off, full, settings } = await meter.ask(visitor, person, app);
  if (off) throw none();
  if (full) throw new Refused(429, full !== visitor ? "This site's model is used up for today. Connect an account of your own to go on" : "You have used today's free questions. Connect an account of your own to go on");
  try {
    const stream = await run(env, settings.model, { messages, tools, most: Number(body.max_completion_tokens) || TOKENS });
    const [answer, counted] = stream.tee(); // Counted to the end, also when the visitor leaves.
    waitUntil(endOf(counted).then((end) => meter.spent(person, app, costOf(end, settings.price))));
    return new Response(answer, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  } catch (error) {
    console.error("site model", error);
    throw new Refused(502, "The site's model didn't answer. Its spending limit may be reached. You can connect an account of your own");
  }
}

async function endOf(stream) {
  let end = "";
  for await (const text of stream.pipeThrough(new TextDecoderStream())) end = (end + text).slice(-4000);
  return end;
}
const countIn = (end, name) => Number([...end.matchAll(new RegExp(`"${name}":\\s*(\\d+)`, "g"))].pop()?.[1] ?? 0);
/** In dollars. The last chunk of an answer says how many tokens it took. */
function costOf(end, [input, cached, output]) {
  const known = countIn(end, "cached_tokens");
  return ((countIn(end, "prompt_tokens") - known) * input + known * cached + countIn(end, "completion_tokens") * output) / 1e6;
}

/** The models that Workers AI offers and that an agent can use: they call tools, and have a price to count with. */
export async function listModels(env) {
  if (!env.AI) throw new Refused(404, "This site has no connection to Workers AI");
  const all = [];
  for (let page = 1; page <= 10; page++) {
    const some = await env.AI.models({ task: "Text Generation", per_page: 100, page });
    all.push(...some);
    if (some.length < 100) break;
  }
  return all.flatMap((model) => {
    const about = Object.fromEntries((model.properties ?? []).map((one) => [one.property_id, one.value])),
      prices = typeof about.price === "string" ? JSON.parse(about.price) : (about.price ?? []),
      price = (kind) => prices.find((one) => one.unit === `per M ${kind} tokens`)?.price,
      [read, again, written] = [price("input"), price("cached input"), price("output")];
    if (String(about.function_calling) !== "true" || read === undefined || written === undefined) return [];
    return { name: model.name, made: model.created_at ?? "", ends: about.planned_deprecation_date ?? null, price: [read, again ?? read, written] };
  });
}
/** A later version of the same model. Versions differ only in their numbers: deepseek-v4.1-flash-1017 and deepseek-v4.1-flash-1214. */
export function newerThan(name, models) {
  const family = (one) => one.replace(/[\d.]+/g, ""),
    [newest] = models.filter((one) => family(one.name) === family(name)).sort((a, b) => (a.made < b.made ? 1 : a.made > b.made ? -1 : b.name.localeCompare(a.name, "en", { numeric: true })));
  return newest && newest.name !== name ? newest.name : null;
}

/** Asks a model one small question, just as an agent would. Some models answer in another shape, or refuse a setting. Gives the cost. */
export async function tryModel(env, { name, price }) {
  let end;
  try {
    const nothing = { type: "function", function: { name: "nothing", description: "Does nothing", parameters: { type: "object", properties: {} } } };
    end = await within(30_000, run(env, name, { messages: [{ role: "user", content: "Answer with the word ready." }], tools: [nothing] }).then(endOf));
  } catch (error) {
    console.warn("tryModel", name, error);
    throw new Refused(422, `${name} didn't answer a test question, so nothing was changed: ${String(error?.message ?? error).slice(0, 200)}`);
  }
  if (!end.includes('"choices"') || !countIn(end, "prompt_tokens")) throw new Refused(422, `${name} answers in a way that the agents can't read, so nothing was changed`);
  return costOf(end, price);
}
