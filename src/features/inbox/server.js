// The inbox of an app: anyone's agent can send a message or suggest a change, and the owner answers at /_fabric/inbox.
// The addresses for senders are those of the Fabric protocol: https://fabric.stevekrouse.com/protocol
import { readBytes, readJson, Refused, sha256, unwrap } from "../../core/core.js";
import { forAnyone, json } from "../../core/visit.js";
import { aboutInbox } from "./about.js";
import { app, CLOSED } from "./app.js";
import { meter, replyIn, replyTo } from "./reply-to.js";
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
/** A message as plain text, or as JSON when it says so: { text, name, replyTo }. `to` is where the sender wants the answer. */
async function read({ request }) {
  const text = new TextDecoder().decode(await readBytes(request, 50_000));
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return replyIn(text);
  let given;
  try {
    given = JSON.parse(text) ?? {};
  } catch {
    throw new Refused(400, "That isn't JSON");
  }
  return { ...given, ...replyIn(given.text, given.replyTo) };
}
const plain = (text, status, headers) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store", ...headers } });
async function sent(visit, { id, key }, to) {
  const at = `${visit.url.origin}/_fabric/inbox/${key}`,
    reply = await replyTo(visit, id, to, at);
  return plain(
    `Sent. The answer comes at ${at}
GET it now and then, with If-None-Match: 202 means that nobody has answered yet, 304 that nothing is new, and 200 that there is an answer. POST there to go on.
Whoever has the address can read the conversation, so keep it to yourself.
${reply && `${reply}\n`}`,
    202,
    { location: at },
  );
}
const keyIn = ({ path }) => path.slice(path.lastIndexOf("/") + 1);

async function message(visit) {
  await limited(visit);
  const { text, name, to } = await read(visit);
  return sent(visit, unwrap(await visit.app.sendMessage({ text, name, known: await knownTo(visit) })), to);
}
async function more(visit) {
  await limited(visit);
  const { text, to } = await read(visit),
    key = keyIn(visit),
    { id } = unwrap(await visit.app.sendMore(key, text));
  return sent(visit, { id, key }, to);
}
async function conversation(visit) {
  const { state, said } = unwrap(await visit.app.conversation(keyIn(visit))),
    etag = `"${said.length}-${state}"`;
  if (visit.request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { etag, "cache-control": "no-store" } });
  const lines = said.map(({ own, by, text }) => `${own ? (by ? `owner (${by})` : "owner") : "sender"}: ${text}`);
  if (state === "declined" && !said.at(-1).own) lines.push(CLOSED);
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
  const { base, changes, name } = given,
    { text: note, to } = replyIn(given.note, given.replyTo),
    { id, key } = unwrap(await visit.app.suggest({ note, base: base && String(base), changes, name, known: await knownTo(visit) })),
    at = `${visit.url.origin}/_fabric/pull-requests`,
    reply = await replyTo(visit, id, to, `${at}/status/${key}`);
  return json(
    {
      id,
      status: `Sent${changes ? "" : ", in words alone"}. The owner decides, and nothing changes before that.${reply && ` ${reply}`}`,
      url: `${at}/${id}`,
      statusUrl: `${at}/status/${key}`,
    },
    { status: 201 },
  );
}

/** What a person says on the page that the mail links to. A no is for every app here. */
async function mailSays({ app, env, request }) {
  const { key, yes } = await readJson(request, 1000),
    { mail } = unwrap(await app.mailSays(key, yes === true));
  await env.METER.getByName(`mail ${await sha256(mail)}`).refuseMail(yes !== true);
  return {};
}

// For the owner, from the app's own pages.
const own = (work) => async (visit) => unwrap(await work(visit.app, await visit.me(), visit.request.method === "POST" ? await visit.body(50_000) : visit.url.searchParams));

// The same for someone's apps from the main site, where they are signed in. `app` says which one.
const mine = async (visit) => (await visit.account()) ?? Promise.reject(new Refused(401, "Sign in first"));
async function everywhere(visit) {
  const user = await mine(visit),
    apps = await visit.accounts.appsOf(user.id);
  const items = await Promise.all(
    apps.map(async ({ id, title }) => {
      const app = visit.env.APPS.getByName(id),
        waiting = await app.waiting(user.id);
      if (!waiting.ok) return []; // One that is broken or gone doesn't hide the others.
      return unwrap(await app.inbox(user.id)).items.filter((one) => one.state === "waiting").map((one) => ({ ...one, app: { id, title, url: `${visit.appAt(id)}/` } }));
    }),
  );
  return { items: items.flat().sort((a, b) => b.at - a.at) };
}
const inOne = (work) => async (visit) => {
  const user = await mine(visit),
    given = visit.request.method === "POST" ? await visit.body(50_000) : Object.fromEntries(visit.url.searchParams);
  if (!(await visit.accounts.appsOf(user.id)).some(({ id }) => id === given.app)) throw new Refused(404, "You have no such app");
  return unwrap(await work(visit.env.APPS.getByName(given.app), user.id, given));
};

export default {
  site: {
    "GET /_fabric/inbox/items": everywhere,
    "GET /_fabric/inbox/suggestion": inOne((app, me, { id }) => app.suggestion(me, id)),
    "POST /_fabric/inbox/answer": inOne((app, me, given) => app.answerMessage(me, null, given)),
    "POST /_fabric/inbox/decline": inOne((app, me, given) => app.decline(me, null, given)),
    "POST /_fabric/inbox/accept": inOne((app, me, given) => app.accept(me, null, given)),
  },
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
    "GET /_fabric/inbox/mail": (visit) => visit.page("inbox/mail"),
    "GET /_fabric/inbox/mail/asked": async ({ app, url }) => unwrap(await app.mailAsked(url.searchParams.get("key") ?? "")),
    "POST /_fabric/inbox/mail": mailSays,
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
  objects: { App: app, Meter: { methods: meter } },
  gives: { tools },
  names: [{ on: ["app"], names: () => ({ pullRequests: "/_fabric/pull-requests", inbox: "/_fabric/inbox" }) }],
  about: [{ on: ["app"], in: "sections", place: 50, text: ({ url }) => aboutInbox(url.origin) }],
};
