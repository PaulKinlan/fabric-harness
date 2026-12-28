// The site's own model, so that someone can start without an account of their own. It answers in the shape of Chat Completions, as the
// router does. SITE_MODEL turns it off. Money is limited in the AI Gateway, and questions are limited here.
import { Refused, sha256 } from "./core.js";

const TOKENS = 64_000; // The most for one answer. Without a number, Workers AI may stop after a few hundred.

export const siteModel = (env) => env.SITE_MODEL === "on" && Boolean(env.AI);

export async function askSiteModel(env, request, body) {
  if (!siteModel(env)) throw new Refused(404, "This site doesn't offer a model of its own");
  const { messages, tools } = body;
  if (!Array.isArray(messages) || !messages.length) throw new Refused(400, "`messages` is missing");
  const visitor = (await sha256(request.headers.get("cf-connecting-ip") ?? "local")).slice(0, 16),
    most = (name) => Math.max(0, Number(env[name]) || 0);
  const { full } = await env.METER.getByName("all").take([
    [visitor, most("SITE_MODEL_EACH")],
    ["everyone", most("SITE_MODEL_ALL")],
  ]);
  if (full) throw new Refused(429, full === "everyone" ? "This site's model is used up for today. Connect an account of your own to go on" : "You have used today's free questions. Connect an account of your own to go on");
  try {
    const stream = await env.AI.run(
      env.SITE_MODEL_ID,
      { messages, ...(tools?.length && { tools }), stream: true, stream_options: { include_usage: true }, reasoning_effort: "none", max_tokens: Math.min(Number(body.max_completion_tokens) || TOKENS, TOKENS) },
      { gateway: { id: env.SITE_GATEWAY, collectLog: false } },
    );
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  } catch (error) {
    console.error("site model", error);
    throw new Refused(502, "The site's model didn't answer. Its spending limit may be reached. You can connect an account of your own");
  }
}
