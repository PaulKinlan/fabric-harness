// The inbox of an app: anyone's agent can send a message or suggest a change, and the owner answers at /_fabric/inbox.
// The addresses for senders are those of the Fabric protocol: https://fabric.stevekrouse.com/protocol
import { readBytes, Refused, unwrap } from "../../core/core.js";
import { forAnyone, json } from "../../core/visit.js";
import { aboutInbox } from "./about.js";
import { app } from "./app.js";
import { tools } from "./tools.js";

async function limited({ env, id, sender }) {
  const { full } = await env.METER.getByName("inbox").take([
    [`${id} ${sender}`, 20],
    [id, 500],
  ]);
  if (full) throw new Refused(429, "That is enough for this app today. Try again tomorrow");
}
/** Who the token in this request stands for, or null. It needs none. */
const knownTo = ({ request, accounts }) => accounts.pairedAs(/^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "");
/** A message as plain text, or as JSON when it says so: { text, name }. */
async function read({ request }) {
  const text = new TextDecoder().decode(await readBytes(request, 50_000));
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return { text };
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw new Refused(400, "That isn't JSON");
  }
}
const plain = (text, status, headers) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store", ...headers } });
/** After a message. The protocol lets a sender ask for the answer at an address of theirs, and says to tell them when that won't happen. */
function sent(key, text, { url }) {
  const at = `${url.origin}/_fabric/inbox/${key}`;
  return plain(
    `Sent. The answer comes at ${at}
GET it now and then, with If-None-Match: 202 means that nobody has answered yet, 304 that nothing is new, and 200 that there is an answer. POST there to go on.
Whoever has the address can read the conversation, so keep it to yourself.
${/^reply-to:/im.test(text) ? "Reply-To doesn't work here, so look at that address.\n" : ""}`,
    202,
    { location: at },
  );
}
const keyIn = ({ path }) => path.slice(path.lastIndexOf("/") + 1);

async function message(visit) {
  await limited(visit);
  const { text, name } = await read(visit),
    { key } = unwrap(await visit.app.sendMessage({ text, name, known: await knownTo(visit) }));
  return sent(key, String(text), visit);
}
async function more(visit) {
  await limited(visit);
  const { text } = await read(visit);
  unwrap(await visit.app.sendMore(keyIn(visit), text));
  return sent(keyIn(visit), String(text), visit);
}
async function conversation(visit) {
  const { state, said } = unwrap(await visit.app.conversation(keyIn(visit))),
    etag = `"${said.length}-${state}"`;
  if (visit.request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { etag, "cache-control": "no-store" } });
  const lines = said.map(({ own, by, text }) => `${own ? (by ? `owner (${by})` : "owner") : "sender"}: ${text}`);
  if (state === "declined" && !said.at(-1).own) lines.push("The owner closed this without an answer.");
  return plain(`${lines.join("\n\n")}\n`, state === "waiting" ? 202 : 200, { etag });
}

async function suggestion(visit) {
  await limited(visit);
  const text = new TextDecoder().decode(await readBytes(visit.request, 1_000_000));
  let given;
  try {
    given = JSON.parse(text);
  } catch {
    // Plain words, unless it was meant as JSON.
    if (/^\s*\{/.test(text)) throw new Refused(400, "That isn't JSON");
  }
  if (!given || typeof given !== "object") given = { note: text };
  const { note, base, changes, name, replyTo } = given,
    { id, key } = unwrap(await visit.app.suggest({ note, base: base && String(base), changes, name, known: await knownTo(visit) })),
    at = `${visit.url.origin}/_fabric/pull-requests`;
  return json(
    {
      id,
      status: `Sent${changes ? "" : ", in words alone"}. The owner decides, and nothing changes before that.${replyTo || /^reply-to:/im.test(String(note)) ? " Reply-To doesn't work here, so look at statusUrl." : ""}`,
      url: `${at}/${id}`,
      statusUrl: `${at}/status/${key}`,
    },
    { status: 201 },
  );
}

// For the owner, from the app's own pages.
const own = (work) => async (visit) => unwrap(await work(visit.app, await visit.me(), visit.request.method === "POST" ? await visit.body(50_000) : visit.url.searchParams));

export default {
  app: {
    "POST /_fabric/inbox": { outside: true, run: message },
    // A conversation, at its private address.
    "GET /_fabric/inbox/*": conversation,
    "POST /_fabric/inbox/*": { outside: true, run: more },
    "POST /_fabric/pull-requests": { outside: true, run: suggestion },
    "GET /_fabric/pull-requests": async ({ app }) => json(unwrap(await app.taken()), forAnyone),
    "GET /_fabric/pull-requests/*": async (visit) => json(unwrap(await visit.app.taken(keyIn(visit))), forAnyone),
    "GET /_fabric/pull-requests/status/*": async (visit) => {
      const found = unwrap(await visit.app.suggested(keyIn(visit)));
      return { ...found, url: `${visit.url.origin}/_fabric/pull-requests/${found.id}` };
    },
    "GET /_fabric/inbox": (visit) => visit.page("inbox/inbox"),
    "GET /_fabric/inbox/items": async (visit) => ({ ...unwrap(await visit.app.inbox(await visit.me())), canTry: Boolean(visit.env.HOME) }),
    "GET /_fabric/inbox/waiting": own((app, me) => app.waiting(me)),
    "GET /_fabric/inbox/suggestion": own((app, me, given) => app.suggestion(me, given.get("id"))),
    "POST /_fabric/inbox/answer": own((app, me, given) => app.answerMessage(me, null, given)),
    "POST /_fabric/inbox/decline": own((app, me, given) => app.decline(me, null, given)),
    "POST /_fabric/inbox/accept": own((app, me, given) => app.accept(me, null, given)),
    "POST /_fabric/inbox/settings": own((app, me, { on }) => app.takeMessages(me, on === true)),
    // A stranger's code doesn't run at this address before it is accepted. The page puts these files in a fork, which has an address of its own.
    "POST /_fabric/inbox/try": own((app, me, { id }) => app.tryFiles(me, id)),
  },
  objects: { App: app },
  gives: { tools },
  names: [{ on: ["app"], names: () => ({ pullRequests: "/_fabric/pull-requests", inbox: "/_fabric/inbox" }) }],
  about: [{ on: ["app"], in: "sections", place: 50, text: ({ url }) => aboutInbox(url.origin) }],
};
