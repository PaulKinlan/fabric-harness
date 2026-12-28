// The site's own model, so that someone can start without an account of their own. It answers in the shape of Chat Completions, as the
// router does. SITE_MODEL turns it off. Questions and dollars are limited here. The AI Gateway has a spending limit too, but it lets a
// question through when it can't check.
import { waitUntil } from "cloudflare:workers";
import { Refused, sha256 } from "./core.js";

const TOKENS = 64_000; // The most for one answer. Without a number, Workers AI may stop after a few hundred.

export const siteModel = (env) => env.SITE_MODEL === "on" && Boolean(env.AI);

export async function askSiteModel(env, request, body) {
  if (!siteModel(env)) throw new Refused(404, "This site doesn't offer a model of its own");
  const { messages, tools } = body;
  if (!Array.isArray(messages) || !messages.length) throw new Refused(400, "`messages` is missing");
  const visitor = (await sha256(request.headers.get("cf-connecting-ip") ?? "local")).slice(0, 16),
    most = (name) => Math.max(0, Number(env[name]) || 0);
  const meter = env.METER.getByName("all");
  const { full } = await meter.take([
    [visitor, most("SITE_MODEL_EACH")],
    ["everyone", most("SITE_MODEL_ALL")],
    ["dollars", most("SITE_DOLLARS"), 0],
  ]);
  if (full) throw new Refused(429, full !== visitor ? "This site's model is used up for today. Connect an account of your own to go on" : "You have used today's free questions. Connect an account of your own to go on");
  try {
    const stream = await env.AI.run(
      env.SITE_MODEL_ID,
      { messages, ...(tools?.length && { tools }), stream: true, stream_options: { include_usage: true }, reasoning_effort: "none", max_tokens: Math.min(Number(body.max_completion_tokens) || TOKENS, TOKENS) },
      { gateway: { id: env.SITE_GATEWAY, collectLog: false } },
    );
    const [answer, counted] = stream.tee(); // Counted to the end, also when the visitor leaves.
    waitUntil(costOf(counted, env).then((cost) => meter.take([["dollars", Infinity, cost]])));
    return new Response(answer, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  } catch (error) {
    console.error("site model", error);
    throw new Refused(502, "The site's model didn't answer. Its spending limit may be reached. You can connect an account of your own");
  }
}

/** In dollars. The last chunk of an answer says how many tokens it took. */
async function costOf(stream, env) {
  let end = "";
  for await (const text of stream.pipeThrough(new TextDecoderStream())) end = (end + text).slice(-4000);
  const count = (name) => Number([...end.matchAll(new RegExp(`"${name}":\\s*(\\d+)`, "g"))].pop()?.[1] ?? 0),
    [input, cached, output] = env.SITE_MODEL_PRICE.split(" ").map(Number),
    known = count("cached_tokens");
  return ((count("prompt_tokens") - known) * input + known * cached + count("completion_tokens") * output) / 1e6;
}
