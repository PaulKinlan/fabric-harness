// The site's own model, so that someone can start without an account of their own. It answers in the shape of Chat Completions, as the
// router does. Admins choose the model, turn it off, and set the limits for questions and dollars, which are counted here. The AI Gateway
// has a spending limit too, but it lets a question through when it can't check.
import { waitUntil } from "cloudflare:workers";
import { Refused, within } from "../../core/core.js";
import { AT_A_TIME, secondsOf } from "../../core/shared/sound.js";

const TOKENS = 8_192, // The most for one answer. Without a number, Workers AI may stop after a few hundred.
  MOST_CHARS = 400_000, // Prompt text, without pictures: about 100,000 tokens.
  PICTURE = 4_400; // What a picture counts as, in characters of prompt, for the room held in dollars (about 1,100 tokens).
const HEARING = { model: "@cf/openai/whisper-large-v3-turbo", price: 0.000513 }; // Dollars for a minute.

const meterOf = (env) => env.METER.getByName("all");
export const siteModel = async (env) => Boolean(env.AI) && (await meterOf(env).settings()).on;

/** How much text a question holds, and its tools. A picture counts as a fixed amount, not by its data. */
export function textSize(messages, tools) {
  let chars = JSON.stringify(tools ?? []).length;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (typeof message?.content === "string") chars += message.content.length;
    else if (Array.isArray(message?.content))
      for (const part of message.content) {
        if (part?.type === "text") chars += String(part.text ?? "").length;
        else if (part?.type === "image_url") chars += PICTURE;
      }
    if (message?.tool_calls) chars += JSON.stringify(message.tool_calls).length;
    chars += 16; // The role and the keys around it.
  }
  return chars;
}

const run = (env, model, { messages, tools, most = TOKENS }) =>
  env.AI.run(
    model,
    { messages, ...(tools?.length && { tools }), stream: true, stream_options: { include_usage: true }, reasoning_effort: "none", max_tokens: Math.min(most, TOKENS) },
    { gateway: { id: env.SITE_GATEWAY, collectLog: false } },
  );

/** `person` is an account's id, or "" for someone who isn't signed in. `visitor` is what the limit for each visitor is counted by. */
/** `noteEnd` hears how the answer ended: { reason, tokens }. */
export async function askSiteModel(env, body, { visitor, person, app, noteEnd }) {
  const none = () => new Refused(404, "This site doesn't offer a model of its own");
  if (!env.AI) throw none();
  const { messages, tools } = body ?? {};
  if (!Array.isArray(messages) || !messages.length) throw new Refused(400, "`messages` is missing");
  const chars = textSize(messages, tools);
  if (chars > MOST_CHARS) throw new Refused(413, "That question is too long. Start a new message, or attach files instead");
  const maxTokens = Math.min(Math.max(1, Math.floor(Number(body.max_completion_tokens)) || TOKENS), TOKENS);
  const meter = meterOf(env),
    { off, full, mine, settings, hold } = await meter.ask(visitor, person, app, { chars, maxTokens });
  if (off) throw none();
  if (full) throw new Refused(429, mine ? "You have used today's free questions. Pair your own agent or connect a model account to go on" : "This site's model is used up for today. Pair your own agent or connect a model account to go on");
  let stream;
  try {
    stream = await run(env, settings.model, { messages, tools, most: maxTokens });
  } catch (error) {
    console.error("site model", error);
    waitUntil(meter.spent(person, app, 0, hold).catch((error) => console.error("site model spend", error)));
    throw new Refused(502, "The site's model didn't answer. Its spending limit may be reached. You can connect an account of your own");
  }
  const [answer, counted] = stream.tee(); // Counted to the end, also when the visitor leaves.
  waitUntil(settle(meter, person, app, counted, { price: settings.price, hold, chars, noteEnd }));
  return new Response(answer, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
}

/** What is said in a WAV file of the kind in shared/sound.js, in Base64: [{ at, text }]. It counts as one question. */
export async function hearSpeech(env, audio, { visitor, person, app }) {
  if (!env.AI) throw new Refused(404, "This site doesn't offer a model of its own");
  const seconds = secondsOf(audio); // From its first bytes, which have to fit its length, so nobody can send more sound than they pay for.
  if (!seconds || seconds > AT_A_TIME) throw new Refused(400, `\`audio\` has to be a WAV file of up to ${AT_A_TIME} seconds, with 16,000 samples a second of 16 bits in one channel`);
  const meter = meterOf(env),
    cost = HEARING.price, // For a whole minute, also when it is shorter.
    { off, full, hold } = await meter.ask(visitor, person, app, { dollars: cost });
  if (off) throw new Refused(404, "This site doesn't offer a model of its own");
  if (full) throw new Refused(429, "Today's free questions are used up");
  try {
    const { segments, text } = await env.AI.run(HEARING.model, { audio, vad_filter: true }, { gateway: { id: env.SITE_GATEWAY, collectLog: false } }); // Without the filter it makes up words for silence.
    waitUntil(meter.spent(person, app, cost, hold).catch((error) => console.error("site model spend", error)));
    return (segments ?? [{ start: 0, text }]).map(({ start, text }) => ({ at: Number(start) || 0, text: String(text ?? "").trim() })).filter((one) => one.text);
  } catch (error) {
    console.error("site model hearing", error);
    waitUntil(meter.spent(person, app, 0, hold).catch((error) => console.error("site model spend", error)));
    throw new Refused(502, "The site couldn't listen to that");
  }
}

/** Counts what the stream used, even when it fails or the visitor leaves. Settles the room held for it either way. */
async function settle(meter, person, app, counted, { price, hold, chars, noteEnd }) {
  let end = "",
    out = 0;
  try {
    for await (const text of counted.pipeThrough(new TextDecoderStream())) {
      out += text.length;
      end = (end + text).slice(-4000);
    }
  } catch (error) {
    console.error("site model count", error);
  }
  const usage = usageOf(end);
  Promise.resolve(noteEnd?.({ reason: reasonOf(end), tokens: Number(usage?.completion_tokens) || null })).catch((error) => console.error("site model end", error));
  let cost = costOf(usage, price);
  if (cost === null) cost = fallbackCost(chars, out, price);
  try {
    await meter.spent(person, app, cost, hold);
  } catch (error) {
    console.error("site model spend", error);
  }
}

async function endOf(stream) {
  let end = "";
  for await (const text of stream.pipeThrough(new TextDecoderStream())) end = (end + text).slice(-4000);
  return end;
}

/** Why the answer ended, such as "stop", "tool_calls" or "length". Null when the stream broke off before it said. */
export const reasonOf = (end) => [...String(end).matchAll(/"finish_reason":\s*"(\w+)"/g)].at(-1)?.[1] ?? null;
/** The usage of the last chunk that has it, from an answer of Server-Sent Events, or null. */
export function usageOf(end) {
  let found = null;
  for (const line of String(end).split("\n")) {
    const data = line.startsWith("data:") ? line.slice(5).trim() : "";
    if (!data || data === "[DONE]") continue;
    try {
      const chunk = JSON.parse(data);
      if (chunk?.usage) found = chunk.usage;
    } catch {
      // A line that the last 4,000 characters cut.
    }
  }
  return found;
}

/** In dollars. Takes the usage of an answer and the price of a million tokens: read, read again from the cache, and written. Null without usage. */
export function costOf(usage, [input, cached, output]) {
  if (!usage) return null;
  const prompt = Number(usage.prompt_tokens) || 0,
    known = Number(usage.cached_tokens ?? usage.prompt_tokens_details?.cached_tokens) || 0,
    completion = Number(usage.completion_tokens) || 0;
  if (!prompt && !completion) return null;
  return ((prompt - Math.min(prompt, known)) * input + known * cached + completion * output) / 1e6;
}

/** When the answer has no usage, what it is likely to have cost: four characters to a token, at most. */
export function fallbackCost(promptChars, outputChars, [input, , output]) {
  return ((Math.max(0, promptChars) / 4) * input + (Math.max(0, outputChars) / 4) * output) / 1e6;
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
  const usage = usageOf(end);
  if (!end.includes('"choices"') || !usage?.prompt_tokens) throw new Refused(422, `${name} answers in a way that the agents can't read, so nothing was changed`);
  return costOf(usage, price) ?? 0;
}
