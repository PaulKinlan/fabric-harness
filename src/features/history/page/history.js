// Other people wrote much of what this page shows, so all of it goes in as text.
import { ask, make } from "../../../core/edge/ui.js";
import { short, undoStep, whatOf } from "../undo.js";
import { diff } from "../../../core/shared/diff.js";

const $ = (id) => document.querySelector(`#${id}`);
async function call(address, body) {
  const response = await fetch(address, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw Object.assign(new Error(answer.error), { signIn: answer.signIn });
  return answer;
}
const doing = (work) => async ({ currentTarget }) => {
  $("problem").textContent = $("said").textContent = "";
  currentTarget.disabled = true;
  try {
    await work();
  } catch (error) {
    if (error.signIn) return location.assign(error.signIn);
    $("problem").textContent = error.message;
    $("problem").scrollIntoView({ block: "nearest" });
  } finally {
    currentTarget.disabled = false;
  }
};

let about; // What /_fabric/history/data said last.

// --- The repository ---

function showGit() {
  const { from, clone, push, copyAt } = about;
  $("origin").replaceChildren(...(!from ? ["Started from Selvedge's blank page."] : from.url ? ["Copied from ", make("a", { href: from.url }, from.title), "."] : ["Copied from another app, which can't be opened now."]));
  $("no-git").hidden = Boolean(clone);
  $("clone").hidden = !clone;
  $("command").textContent = `git clone ${clone} my-app`;
  $("fork").hidden = $("fork-note").hidden = !copyAt;
  $("key").hidden = !push;
}
async function makeKey() {
  const go = async () => {
    const { key, url } = await call("/_fabric/api/git-key", {}),
      at = Object.assign(new URL(url), { username: "owner", password: key });
    about.hasKey = true;
    void ask(document.body, {
      title: "Push with git",
      text: "Clone the app with this address, and push to main. A push goes live if the app still starts. The address holds a password, so keep it to yourself.",
      code: `git clone ${at.href} my-app`,
    });
    return true;
  };
  if (!about.hasKey) return go();
  await ask(document.body, { title: "Make a new git password?", text: "The old one stops working.", buttons: [{ label: "Make a new one", primary: true, act: go }] });
}
$("key").addEventListener("click", doing(makeKey));
$("copy-command").addEventListener(
  "click",
  doing(async () => {
    await navigator.clipboard.writeText($("command").textContent);
    $("said").textContent = "Copied.";
  }),
);
$("fork").addEventListener(
  "click",
  doing(async () => location.assign(about.copyAt === "here" ? (await call("/_fabric/fork", {})).enter : about.copyAt)),
);

// --- The versions ---

const KIND = { "+": "added", "-": "gone", "…": "same" };
// Many files start closed, and each is compared when it opens.
function fileOf({ path, before, after, hidden, isNew = before === null, isGone = after === null }, open) {
  const lines = make("pre", { class: "lines", tabindex: 0, "aria-label": `Changes in ${path}` });
  const show = () => lines.childElementCount || lines.append(...(hidden ? [make("div", { class: "same" }, hidden)] : diff([before, after]).map(([sign, line]) => make("div", { class: KIND[sign] }, `${sign} ${line}`))));
  if (open) show();
  return make("details", { class: "file", open, toggle: show }, make("summary", {}, path, isNew ? " (new)" : isGone ? " (deleted)" : ""), lines);
}
const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

async function goBack({ n, message }) {
  let done;
  await ask(document.body, {
    title: "Go back to this version?",
    text: `The app's code becomes what it was at “${message}”, without any change made after it. That is a new commit, so you can undo it. Saved data stays as it is.`,
    buttons: [{ label: "Go back to it", primary: true, act: async () => ((done = await call("/_fabric/history/go-back", { n })), true) }],
  });
  if (!done) return;
  await load();
  $("said").textContent = done.same ? "The code is the same as in that version already." : done.problem ? "" : "The app is back at that version.";
  $("said").scrollIntoView({ block: "nearest" });
}
async function fill(place, version) {
  place.replaceChildren(make("p", { class: "note" }, "Reading the repository…"));
  const { oid, paths, changes, commits } = await call(`/_fabric/history/version?n=${version.n}`);
  place.replaceChildren(
    ...(about.owner ? [make("div", { class: "row" }, version.undoable && undoButton(version), version.oid !== about.head && make("button", { type: "button", click: doing(() => goBack(version)) }, "Go back to this version"))] : []),
    ...(commits.length > 1 ? [make("details", { class: "commits" }, make("summary", {}, count(commits.length, "commit")), make("ul", {}, commits.map((one) => make("li", {}, one))))] : []),
    make("p", { class: "note" }, changes.length ? `${count(changes.length, "file")} changed` : "No file changed"),
    ...changes.map((one) => fileOf(one, changes.length <= 5)),
    make("details", {}, make("summary", {}, "The app's files in this version"), make("ul", {}, paths.map((path) => make("li", {}, make("a", { href: `/_fabric/source/${oid}/${path.split("/").map(encodeURIComponent).join("/")}` }, path))))),
  );
}
async function undo(version) {
  const said = await undoStep((given) => ask(document.body, given), version);
  if (!said) return;
  await load();
  $("said").textContent = said;
  $("said").scrollIntoView({ block: "nearest" });
}
const undoButton = (version) => make("button", { type: "button", "aria-label": `${version.undone ? "Redo" : "Undo"}: ${short(version.message)}`, click: doing(() => undo(version)) }, version.undone ? "Redo this change" : "Undo only this change");
const when = (at) => make("time", { datetime: new Date(at).toISOString() }, new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
function row(version) {
  const { n, oid, message, at, undone, undoes, undoneIn } = version,
    to = (n, text) => make("a", { href: `#v${n}` }, text),
    title = make("span", { class: "message" }, message, oid && oid === about.live && make("span", { class: "live" }, "Live"));
  const note = make(
    "span",
    { class: "note" },
    when(at),
    about.owner && ` · ${whatOf(version)}`,
    oid && about.clone && ` · ${oid.slice(0, 7)}`,
    /^\d+$/.test(undoes ?? "") && [" · for ", to(undoes, "this change")],
    undone ? [" · undone", undoneIn && [" ", to(undoneIn.n, "here")]] : "",
  );
  if (!oid) return make("li", { class: "data-only", id: `v${n}` }, title, note, version.undoable && make("div", { class: "row" }, undoButton(version)));
  const inside = make("div", { class: "inside" });
  let filled = false;
  const details = make(
    "details",
    {
      async toggle() {
        if (!details.open || filled) return;
        filled = true;
        try {
          await fill(inside, version);
        } catch (error) {
          filled = false; // Opening it again tries again.
          inside.replaceChildren(make("p", { class: "warn" }, error.message));
        }
      },
    },
    make("summary", {}, title, note, make("span", { class: "show" }, "Show changes")),
    inside,
  );
  return make("li", { class: "version", id: `v${n}` }, details);
}
async function load() {
  about = await call("/_fabric/history/data");
  document.title = `History and git · ${about.title}`;
  document.querySelector("h1").textContent = about.title;
  showGit();
  $("broken").hidden = !about.problem;
  $("broken").textContent = `The newest version doesn't start, so people still get the one marked Live. ${about.problem}`;
  $("none").hidden = !about.draft || about.owner;
  $("versions").replaceChildren(...about.versions.map(row));
  $("more").hidden = !about.more;
  $("all").hidden = false;
}
$("more").addEventListener(
  "click",
  doing(async () => {
    const last = about.versions.at(-1).n,
      { versions, more } = await call(`/_fabric/history/data?before=${last}`);
    about.versions.push(...versions);
    $("versions").append(...versions.map(row));
    $("more").hidden = !more;
    if (versions.length) $(`v${versions[0].n}`)?.querySelector("summary").focus();
  }),
);

function goToPlace() {
  const place = /^#(git|v\d+)$/.exec(location.hash)?.[1];
  if (!place || !$(place)) return;
  $(place).scrollIntoView();
  const details = $(place).querySelector(":scope > details");
  if (details) details.open = true;
}
addEventListener("hashchange", goToPlace);

try {
  await load();
  goToPlace(); // The page was empty when the browser looked for it.
} catch (error) {
  $("problem").textContent = error.message;
}
