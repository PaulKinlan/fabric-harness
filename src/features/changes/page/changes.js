// A model wrote what this page shows, so all of it goes in as text.
import { ask, make } from "../../../core/edge/ui.js";
import { diff } from "../../../core/shared/diff.js";

const $ = (id) => document.querySelector(`#${id}`);
async function call(path, body) {
  const response = await fetch(`/api/changes${path}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}

const KIND = { "+": "added", "-": "gone", "…": "same" };
const fileOf = ({ path, before, after, unseen }) =>
  make(
    "div",
    { class: "file" },
    make("h3", {}, path, before === null ? " (new)" : after === null ? " (deleted)" : ""),
    unseen
      ? make("p", { class: "warn" }, "This can't be shown here, because it isn't text, is very long, or only its mode changed. Look at it with git before you approve.")
      : make("pre", { class: "lines", tabindex: 0, "aria-label": `Changes in ${path}` }, diff([before, after]).map(([sign, line]) => make("div", { class: KIND[sign] }, `${sign} ${line}`))),
  );
// A change could make its own tests pass, or do something while it is built.
const CLOSELY = /(^|\/)[^/]*\.test\.[^/]*$|^tests\/|^scripts\/|^(package(-lock)?\.json|wrangler\.jsonc|\.npmrc)$/;
const TESTS = {
  waiting: "Its tests haven't started yet.",
  running: "Its tests are running.",
  passed: "Its tests passed. The tests that need a browser didn't run.",
  failed: "Its tests failed. Ask the agent on the homepage to mend it.",
  unknown: "It isn't known how its tests went.",
};

async function decide(change, { title, text, label, step, said }) {
  let done = false;
  await ask(document.body, { title, text, buttons: [{ label, primary: true, act: async () => (await call(`/${step}`, { name: change.name, commit: change.commit }), (done = true)) }] });
  if (!done) return;
  await load();
  $("said").textContent = said;
}
function show(change) {
  const { name, title, at, files, tests } = change,
    closely = files.filter((one) => CLOSELY.test(one.path)).map((one) => one.path);
  return make(
    "article",
    { "aria-label": title },
    make("h2", {}, title),
    make("p", { class: "note" }, new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }), ` · ${name}`),
    make("p", { class: `tests ${tests.state === "failed" ? "warn" : tests.state}` }, TESTS[tests.state]),
    closely.length > 0 && make("p", { class: "warn" }, `Read these closely, because they decide what the tests check or what a build does: ${closely.join(", ")}`),
    tests.log && make("details", {}, make("summary", {}, "The end of the log"), make("pre", { tabindex: 0 }, tests.log)),
    make(
      "div",
      { class: "row" },
      tests.state === "passed" &&
        make("button", { type: "button", class: "primary", click: () => decide(change, { title: "Approve this change?", text: `“${title}” goes live for everyone after one more build, in a few minutes.`, label: "Approve", step: "approve", said: "Approved. It goes live when its build passes." }) }, "Approve"),
      make("button", { type: "button", click: () => decide(change, { title: "Discard this change?", text: `“${title}” is deleted, and can't be brought back.`, label: "Discard", step: "drop", said: "Discarded." }) }, "Discard"),
    ),
    files.map(fileOf),
  );
}

let shown, timer;
async function load() {
  clearTimeout(timer);
  const { problem, connected, changes } = await call("");
  $("setup").hidden = !problem;
  $("missing").hidden = !connected;
  $("missing").textContent = problem ? `Still missing: ${problem}.` : "";
  // Only when something is new, so that nobody loses their place while they read.
  if (shown !== JSON.stringify(changes)) $("list").replaceChildren(...changes.map(show));
  shown = JSON.stringify(changes);
  $("said").textContent = changes.length || problem ? "" : "Nothing is waiting for you. Ask for a change under “Change this app” on the homepage, and it appears here.";
  if (changes.some(({ tests }) => /waiting|running/.test(tests.state))) timer = setTimeout(() => load().catch(() => {}), 15_000);
}
await load().catch((error) => {
  $("said").textContent = "";
  $("problem").textContent = error.message;
});
