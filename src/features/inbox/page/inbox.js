// Strangers wrote what this page shows, so all of it goes in as text.
const $ = (id) => document.querySelector(`#${id}`);
const make = (tag, given = {}, ...inside) => {
  const one = Object.assign(document.createElement(tag), given);
  one.append(...inside.filter((part) => part !== null && part !== undefined && part !== false));
  return one;
};
async function call(step, body) {
  const response = await fetch(`/_fabric/inbox/${step}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw Object.assign(new Error(answer.error), { status: response.status });
  return answer;
}
async function copyWith(files) {
  const response = await fetch("/_fabric/fork", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ files }) }),
    { enter, error } = await response.json();
  if (!response.ok) throw new Error(error);
  return enter;
}
const doing = (work) => async ({ currentTarget }) => {
  $("problem").textContent = $("said").textContent = "";
  currentTarget.disabled = true;
  try {
    await work();
  } catch (error) {
    $("problem").textContent = error.message;
    $("problem").scrollIntoView({ block: "nearest" });
  } finally {
    currentTarget.disabled = false;
  }
};
const button = (text, work, primary) => make("button", { type: "button", textContent: text, className: primary ? "primary" : "", onclick: doing(work) });

// Characters that can't be seen, or that turn the text around, are shown by their number. They can hide what code does.
const HIDDEN = /[^\P{C}\t]|[\u115f\u1160\u3164\uffa0]/gu;
function shown(line) {
  const parts = [];
  let at = 0;
  for (const found of line.matchAll(HIDDEN)) {
    parts.push(line.slice(at, found.index), make("mark", { textContent: `U+${found[0].codePointAt().toString(16).toUpperCase().padStart(4, "0")}` }));
    at = found.index + found[0].length;
  }
  return [...parts, line.slice(at)];
}
const KIND = { "+": "added", "-": "gone", "…": "same" };
const fileOf = ({ path, before, after, lines }) =>
  make(
    "div",
    { className: "file" },
    make("h3", {}, ...shown(path), before === null ? " (new)" : after === null ? " (deleted)" : ""),
    make("pre", { className: "lines", tabIndex: 0, ariaLabel: `Changes in ${path}` }, ...lines.map(([sign, line]) => make("div", { className: KIND[sign] ?? "" }, `${sign} `, ...shown(line)))),
  );

const when = (time) => new Date(time).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const from = ({ sender, known }) => (known ? `${sender}, ${known}'s agent` : sender ? `Someone who says they are “${sender}”` : "Someone who gave no name");
const RESULT = { answered: "Answered", accepted: "Accepted", declined: "Declined" };

let canTry;
function itemOf(item) {
  const place = make("div"),
    about = make("p", { className: "faint" }, `${from(item)}, ${when(item.at)}`),
    textOf = (text) => make("p", { className: "text" }, ...text.split("\n").flatMap((line, i) => [i ? "\n" : "", ...shown(line)])),
    text = make("div", {}, ...(item.said ?? [item]).map((one) => textOf(one.own ? `You${one.by ? ` (${one.by})` : ""}: ${one.text}` : one.text)));
  if (item.state !== "waiting")
    return make(
      "li",
      {},
      about,
      text,
      item.answer && make("p", { className: "text" }, `You: ${item.answer}`),
      make("p", { className: "faint" }, `${RESULT[item.state]}${item.by ? ` by ${item.by}` : ""}, ${when(item.answered)}`),
    );
  const field = make("textarea", { id: `answer-${item.id}`, maxLength: 10_000 }),
    asks = (label) => [make("label", { htmlFor: field.id }, label), field];
  const done = async (step, body, said) => {
    const { problem } = await call(step, { id: item.id, answer: field.value.trim(), ...body });
    await load();
    $("said").textContent = problem ? `Accepted, but the app doesn't start like this, so people still get the version before. ${problem}` : said;
  };
  if (item.kind === "message") {
    place.append(...asks("Your answer"), make("div", { className: "row" }, button("Send", () => done("answer", {}, "Sent. The sender sees it when they look."), true), button("Close without an answer", () => done("decline", {}, "Closed."))));
    return make("li", {}, about, text, place);
  }
  if (!item.paths) {
    const accept = button("Accept the idea", () => done("accept", { revision: item.revision }, "Accepted. This only tells the sender, and the app stays as it is."), true);
    place.append(make("p", { className: "faint" }, "An idea, without code"), ...asks("A note to the sender, if you like"), make("div", { className: "row" }, accept, button("Decline", () => done("decline", {}, "Declined."))));
    return make("li", {}, about, text, place);
  }
  place.append(
    make("p", { className: "faint" }, `Changes ${item.paths.join(", ")}`),
    make(
      "div",
      { className: "row" },
      button("Read the changes", async () => {
        const one = await call(`suggestion?${new URLSearchParams({ id: item.id })}`);
        place.replaceChildren(
          ...one.changes.map(fileOf),
          make("p", {}, `Accepting puts this code into your app, where it can do what you can do there. ${canTry ? "Trying it makes a copy at another address." : ""}`),
          ...asks("A note to the sender, if you like"),
          make(
            "div",
            { className: "row" },
            button("Accept", () => done("accept", { revision: one.revision }, "Accepted, and live. You can undo it in the app's menu."), true),
            canTry && button("Try it in a copy", async () => location.assign(await copyWith(await call("try", { id: item.id })))),
            button("Decline", () => done("decline", {}, "Declined.")),
          ),
        );
      }, true),
      button("Decline", () => done("decline", {}, "Declined.")),
    ),
  );
  return make("li", {}, about, text, place);
}

async function load() {
  const { on, items, ...rest } = await call("items"),
    waiting = items.filter(({ state }) => state === "waiting"),
    done = items.filter(({ state }) => state !== "waiting");
  canTry = rest.canTry;
  $("waiting").replaceChildren(...(waiting.length ? waiting.map(itemOf) : [make("li", { textContent: on ? "Nothing is waiting. Agents find out how to write to you at this app's /_fabric address." : "Nothing is waiting." })]));
  $("done").replaceChildren(...done.map(itemOf));
  $("done-part").hidden = !done.length;
  $("on").querySelector("input").checked = on;
  $("all").hidden = false;
}
$("on").querySelector("input").addEventListener("change", ({ target }) => doing(async () => {
  await call("settings", { on: target.checked });
  await load();
})({ currentTarget: target }));
try {
  await load();
} catch (error) {
  $("problem").textContent = error.status === 403 ? "Only this app's owner can read these. Open the app and sign in from its menu first." : error.message;
}
