// One message or suggestion, for the inbox page and for the shelf above the chat. Strangers wrote these, so all of it goes in as text.
import { make } from "../../core/edge/ui.js";

// Characters that can't be seen, or that turn the text around, are shown by their number. They can hide what code does.
const HIDDEN = /[^\P{C}\t]|[\u115f\u1160\u3164\uffa0]/gu;
function shown(line) {
  const parts = [];
  let at = 0;
  for (const found of line.matchAll(HIDDEN)) {
    parts.push(line.slice(at, found.index), make("mark", {}, `U+${found[0].codePointAt().toString(16).toUpperCase().padStart(4, "0")}`));
    at = found.index + found[0].length;
  }
  return [...parts, line.slice(at)];
}
const KIND = { "+": "added", "-": "gone", "…": "same" };
const fileOf = ({ path, before, after, lines }) =>
  make(
    "div",
    { class: "file" },
    make("h3", {}, shown(path), before === null ? " (new)" : after === null ? " (deleted)" : ""),
    make("pre", { class: "lines", tabindex: 0, "aria-label": `Changes in ${path}` }, lines.map(([sign, line]) => make("div", { class: KIND[sign] }, `${sign} `, shown(line)))),
  );

const when = (time) => new Date(time).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const from = ({ sender, known }) => (known ? `${sender}, ${known}'s agent` : sender ? `Someone who says they are “${sender}”` : "Someone who gave no name");
const RESULT = { answered: "Answered", accepted: "Accepted", declined: "Declined" };

/**
 * Gives itemOf(item). `call(step, body)` asks the server, `button(text, work, primary)` makes a button, and `after(said, item)` is for when
 * something was decided. `extra(item)` adds buttons, and `tag` is the element that an item is.
 */
export function makeItems({ call, button, after, tryIt, canTry = () => false, extra = () => [], tag = "li", about: aboutIt = () => "" }) {
  return function itemOf(item) {
    const place = make("div"),
      about = make("p", { class: "faint" }, `${from(item)}, ${when(item.at)}`, aboutIt(item)),
      textOf = (text) => make("p", { class: "text" }, text.split("\n").flatMap((line, i) => [i ? "\n" : "", ...shown(line)])),
      text = make("div", {}, (item.said ?? [item]).map((one) => textOf(one.own ? `You${one.by ? ` (${one.by})` : ""}: ${one.text}` : one.text))),
      all = (...more) => make(tag, { class: "item" }, about, text, more);
    if (item.state !== "waiting")
      return all(item.answer && make("p", { class: "text" }, `You: ${item.answer}`), make("p", { class: "faint" }, `${RESULT[item.state]}${item.by ? ` by ${item.by}` : ""}, ${when(item.answered)}`));
    const field = make("textarea", { id: `answer-${item.id}`, maxlength: 10_000 }),
      asks = (label) => [make("label", { for: field.id }, label), field],
      row = (...buttons) => make("div", { class: "row" }, buttons, extra(item));
    const done = async (step, body, said) => {
      const { problem } = await call(step, { id: item.id, answer: field.value.trim(), ...body }, item);
      await after(problem ? `Accepted, but the app doesn't start like this, so people still get the version before. ${problem}` : said, item, { step, changed: step === "accept" && Boolean(item.paths) });
    };
    const decline = () => button("Decline", () => done("decline", {}, "Declined."));
    if (item.kind === "message") {
      place.append(...asks("Your answer"), row(button("Send", () => done("answer", {}, "Sent. The sender sees it when they look."), true), button("Close without an answer", () => done("decline", {}, "Closed."))));
      return all(place);
    }
    if (!item.paths) {
      const accept = button("Accept the idea", () => done("accept", { revision: item.revision }, "Accepted. This only tells the sender, and the app stays as it is."), true);
      place.append(make("p", { class: "faint" }, "An idea, without code"), ...asks("A note to the sender, if you like"), row(accept, decline()));
      return all(place);
    }
    const read = button("Read the changes", async () => {
      const one = await call(`suggestion?${new URLSearchParams({ id: item.id })}`, undefined, item);
      place.replaceChildren(
        ...one.changes.map(fileOf),
        make("p", {}, `Accepting puts this code into your app, where it can do what you can do there. ${canTry() ? "Trying it makes a copy at another address." : ""}`),
        ...asks("A note to the sender, if you like"),
        row(button("Accept", () => done("accept", { revision: one.revision }, "Accepted, and live. You can undo it in the app's menu."), true), canTry() && button("Try it in a copy", () => tryIt(item)), decline()),
      );
    }, true);
    place.append(make("p", { class: "faint" }, `Changes ${item.paths.join(", ")}`), row(read, decline()));
    return all(place);
  };
}
