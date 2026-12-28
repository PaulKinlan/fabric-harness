// The inbox of an app: anyone's agent can send a message or suggest a change, and the owner answers at /_fabric/inbox.
import { readBytes, Refused, unwrap } from "../../core/core.js";
import { json } from "../../core/visit.js";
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
const sent = (key, { url }) =>
  json({ status: `${url.origin}/_fabric/inbox/status?key=${key}`, how: "GET this address later to see the answer. Whoever has it can read the answer, so keep it to yourself. Look every few minutes at most." }, { status: 201 });

async function message(visit) {
  await limited(visit);
  const isJson = /^application\/json\b/i.test(visit.request.headers.get("content-type") ?? ""),
    { text, name } = isJson ? await visit.body(50_000) : { text: new TextDecoder().decode(await readBytes(visit.request, 50_000)) };
  return sent(unwrap(await visit.app.sendMessage({ text, name, known: await knownTo(visit) })), visit);
}
async function suggestion(visit) {
  await limited(visit);
  const { note, base, changes, name } = await visit.body(1_000_000);
  return sent(unwrap(await visit.app.suggest({ note, base, changes, name, known: await knownTo(visit) })), visit);
}

// For the owner, from the app's own pages.
const own = (work) => async (visit) => unwrap(await work(visit.app, await visit.me(), visit.request.method === "POST" ? await visit.body(50_000) : visit.url.searchParams));

export default {
  app: {
    "POST /_fabric/inbox": { outside: true, run: message },
    "POST /_fabric/suggestions": { outside: true, run: suggestion },
    "GET /_fabric/inbox/status": async ({ app, url }) => unwrap(await app.sent(url.searchParams.get("key") ?? "")),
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
  about: [{ on: ["app"], in: "sections", place: 50, text: ({ url }) => aboutInbox(url.origin) }],
};
