// One change to Selvedge that waits for an admin, for the page and for the shelf above the homepage's chat. A model wrote it, so all of it goes in as text.
import { make } from "../../core/edge/ui.js";
import { diff } from "../../core/shared/diff.js";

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
const CLOSELY = /(^|\/)[^/]*\.test\.[^/]*$|^tests\/|^scripts\/|^src\/features\/changes\/|^(package(-lock)?\.json|wrangler\.jsonc|\.npmrc)$/;
const TESTS = {
  waiting: "Its tests start by themselves in a moment. They take a minute or two, and this updates when they end.",
  running: "Its tests are running. They take a minute or two, and this updates when they end.",
  passed: "Its tests passed. The tests that need a browser didn't run.",
  failed: "Its tests failed. Ask the agent on the homepage to mend it.",
};

/** Gives show(change). `after(said)` is for when one was approved or discarded. */
export function makeChange({ call, dialog, after }) {
  async function decide(change, { title, text, label, step, said }) {
    let done = false;
    await dialog({ title, text, buttons: [{ label, primary: true, act: async () => (await call(`/${step}`, { name: change.name, commit: change.commit }), (done = true)) }] });
    if (done) await after(said);
  }
  return function show(change) {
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
        tests.state === "failed" && make("button", { type: "button", click: async () => after((await call("/test", { name, commit: change.commit }), "Its tests run again.")) }, "Run its tests again"),
        make("button", { type: "button", click: () => decide(change, { title: "Discard this change?", text: `“${title}” is deleted, and can't be brought back.`, label: "Discard", step: "drop", said: "Discarded." }) }, "Discard"),
      ),
      files.map(fileOf),
    );
  };
}
