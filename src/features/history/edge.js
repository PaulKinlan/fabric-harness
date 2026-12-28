// In the menu: the newest changes to the app, each with its commit and Undo, and the way to the page with all of them.
import { lastSave, short, undoSave, undoStep, whatOf } from "./undo.js";

const FEW = 5;
const at = ({ make }, n, text) => make("a", { href: `/_fabric/history#v${n}` }, text);

function row(tools, step) {
  const { make, doing, ask, refresh } = tools,
    { n, oid, message, undone, undoable, undoneIn } = step;
  const undo = async () => {
    const said = await undoStep(ask, step);
    if (said) refresh(said);
  };
  return make(
    "li",
    { class: undone && "undone" },
    make(
      "div",
      {},
      make("span", { title: message }, message),
      make("small", {}, whatOf(step), oid && !tools.state.draft && [" · ", at(tools, n, oid.slice(0, 7))], undone ? [" · undone", undoneIn && [" in ", at(tools, undoneIn.n, tools.state.draft ? "a later version" : undoneIn.oid.slice(0, 7))]] : ""),
    ),
    undoable && make("button", { type: "button", "aria-label": `${undone ? "Redo" : "Undo"}: ${short(message)}`, click: doing(undo) }, undone ? "Redo" : "Undo"),
  );
}
function steps(tools) {
  const { make } = tools,
    all = tools.steps.filter((step) => !step.undoes);
  return [
    make("h3", {}, "Latest changes"),
    make("ol", {}, all.slice(0, FEW).map((step) => row(tools, step))),
    all.length > FEW && make("p", { class: "more" }, make("a", { href: "/_fabric/history" }, `${all.length - FEW}${all.length < 100 ? "" : " or more"} older changes`)),
    save(tools),
  ].filter(Boolean);
}
/** Undoes what the person saved by using the app, which isn't a change to the app. It is there when there is something to undo. */
function save({ make, link, ask, refresh }) {
  const line = make("div", { hidden: true });
  lastSave()
    .then((last) => {
      if (!last) return;
      line.append(link("Undo what I last saved in the app", async () => {
        const said = await undoSave(ask, last);
        if (said) refresh(said);
      }));
      line.hidden = false;
    })
    .catch(() => {});
  return line;
}

export default [
  { home: true, for: "owner", in: "steps", place: 10, show: steps },
  { home: true, for: "visitor", in: "links", place: 10, show: (tools) => tools.state.user && save(tools) },
  // A draft of someone else's shows neither.
  { home: true, for: "both", in: "links", place: 4, show: ({ state, make }) => (state.owner || !state.draft) && make("a", { href: "/_fabric/history" }, "History and git") },
];
