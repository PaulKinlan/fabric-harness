// The inbox in the owner's menu, with how much waits there, and on the shelf above the chat.
import { keepLooking, shelfPart } from "../../core/edge/shelf.js";
import { makeItems } from "./items.js";

function inbox({ make }) {
  const link = make("a", { href: "/_fabric/inbox" }, "Messages and suggestions");
  fetch("/_fabric/inbox/waiting")
    .then((answer) => answer.json())
    .then((waiting) => waiting > 0 && (link.textContent += ` (${waiting})`))
    .catch(() => {}); // The link works without the number.
  return link;
}

/** What waits, on the shelf. On the homepage, that is what waits in all of the person's apps, and an item says which one it is in. */
function shelf({ make, doing, say, refresh, shared, state }) {
  const everywhere = state.id === "home",
    part = shelfPart(null),
    drawn = new Map(); // By what they say, so that nobody loses an answer that they are writing.
  async function call(step, body, { app } = {}) {
    const response = await fetch(`/_fabric/inbox/${step}${body || !everywhere || !app ? "" : `&app=${app.id}`}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, ...(app && { app: app.id }) }) }),
      answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    return answer;
  }
  const button = (text, work, primary) => {
    const one = make("button", { type: "button", class: primary && "primary" }, text);
    one.addEventListener("click", async () => {
      one.disabled = true;
      await doing(work)();
      one.disabled = false;
    });
    return one;
  };
  const itemOf = makeItems({
    call,
    button,
    tag: "div",
    about: ({ app }) => app && [". In ", make("a", { href: app.url }, app.title)],
    async after(said, _, { changed }) {
      if (changed && !everywhere) return refresh(said);
      say(said);
      await look();
    },
    extra: (item) =>
      !everywhere &&
      shared.hand &&
      button("Hand to an agent", () =>
        shared.hand(
          item.kind === "message"
            ? `Answer the message ${item.id} in this app's inbox. Read it with read_inbox, and use reply.`
            : `Look at the suggestion ${item.id} in this app's inbox. Read it with read_suggestion. Accept it if it is good and safe, or decline it and say why.`,
        ),
      ),
  });
  const look = keepLooking(
    async () => {
      const { items } = await call("items"),
        waiting = items.filter((one) => one.state === "waiting"),
        keys = waiting.map((one) => `${one.id} ${one.at} ${one.revision}`);
      for (const key of drawn.keys()) if (!keys.includes(key)) drawn.delete(key);
      waiting.forEach((one, i) => drawn.has(keys[i]) || drawn.set(keys[i], itemOf(one)));
      const now = keys.join();
      if (now === part.now) return;
      part.now = now;
      part.show(waiting.length ? [make("span", { class: "count" }, waiting.length), "waiting for you"] : null, waiting.length ? keys.map((key) => drawn.get(key)) : null);
    },
    () => (everywhere ? 120_000 : 20_000), // On the homepage, each look asks every app.
  );
  return part.element;
}
export default [
  { for: "owner", in: "links", place: 5, show: inbox },
  { home: true, for: "owner", in: "shelf", place: 20, show: shelf },
];
