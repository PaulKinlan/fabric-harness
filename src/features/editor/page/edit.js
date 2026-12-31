// The edit page. The agent beside it comes from /_fabric/agent.js. They tell each other things with events on the document:
// `selvedge-changed` when the agent or an undo changed something, and `selvedge-chat` and `selvedge-chat-is` to show and hide the agent.
import { ask, make } from "../../../core/edge/ui.js";
import { makeEditor } from "../code.js";
import { Workspace } from "../workspace.js";
import { makePreview, makeSplits } from "../panes.js";

const $ = (id) => document.getElementById(id),
  files = new Workspace();
let app = {},
  tabs = [],
  here = null, // The path that the editor shows.
  busy = false,
  unpublished = new Set(),
  overLive = []; // Files that also changed in the published app, on the same lines.
const canEdit = (path) => Boolean(app.owner) && (app.id !== "home" || path.startsWith("app/"));

async function api(action, body) {
  const response = await fetch(`/_fabric/api/${action}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw Object.assign(new Error(answer.error ?? `The server answered ${response.status}`), answer);
  return answer;
}
const say = (text) => ($("said").textContent = text);
const complain = (text) => {
  $("problem").textContent = text ?? "";
  $("problem").hidden = !text;
};
const problemOf = ({ problem, broken }) =>
  problem ? `The app doesn't start like this, so it can't be published yet. ${problem}` : broken ? `The newest version doesn't start, so people still get the one before. ${broken}` : null;
const list = (paths) => new Intl.ListFormat("en").format(paths);

const preview = makePreview($("preview"));
const editor = makeEditor($("editor"), {
  canEdit,
  changed(path, text) {
    const before = files.now[path] !== files.saved[path];
    files.now[path] = text;
    if (before !== (text !== files.saved[path])) draw();
  },
  moved({ line, column, kind }) {
    $("where").textContent = `Line ${line}, column ${column}`;
    $("kind").textContent = kind;
  },
});

// --- What is on the page ---

const folders = new Map(); // Which folders someone opened or closed.
const mark = (path, unsaved) =>
  unsaved.has(path) ? make("span", { class: "mark", role: "img", "aria-label": "not saved" }, "●") : unpublished.has(path) && make("span", { class: "mark", role: "img", "aria-label": "not published" }, "○");

function treeOf(paths, unsaved, folder = "") {
  const names = [...new Set(paths.map((path) => path.slice(folder.length).split("/")[0]))],
    isFolder = (name) => !paths.includes(folder + name);
  names.sort((a, b) => isFolder(b) - isFolder(a) || a.localeCompare(b));
  return make(
    "ul",
    {},
    names.map((name) => {
      const path = folder + name;
      if (isFolder(name)) {
        const inside = `${path}/`,
          open = folders.get(inside) ?? (inside === "app/" || Boolean(here?.startsWith(inside)));
        return make(
          "li",
          {},
          make("details", { open, toggle: (event) => folders.set(inside, event.target.open) }, make("summary", {}, name), treeOf(paths.filter((one) => one.startsWith(inside)), unsaved, inside)),
        );
      }
      if (!(path in files.now)) return make("li", { class: "gone" }, make("button", { type: "button", title: `Put ${path} back`, click: () => putBack(path) }, make("span", {}, name), "Put back"));
      return make("li", {}, make("button", { type: "button", "aria-current": path === here && "true", click: () => show(path, true) }, make("span", {}, name), mark(path, unsaved)));
    }),
  );
}

function draw() {
  const unsaved = new Set(files.unsaved),
    focused = document.activeElement?.closest("#tree, #tabs")?.id,
    scrolled = $("tree").scrollTop;
  $("tree").replaceChildren(treeOf([...new Set([...Object.keys(files.now), ...Object.keys(files.saved)])], unsaved));
  $("tree").scrollTop = scrolled;
  $("tabs").replaceChildren(
    ...tabs.map((path) =>
      make(
        "li",
        {},
        make("button", { type: "button", title: path, "aria-current": path === here && "true", click: () => show(path, true) }, path.split("/").pop(), " ", mark(path, unsaved)),
        make("button", { type: "button", "aria-label": `Close ${path}`, click: () => close(path) }, "×"),
      ),
    ),
  );
  if (focused) $(focused).querySelector("[aria-current]")?.focus({ preventScroll: true });
  $("empty").hidden = here !== null;
  $("file").hidden = here === null;
  $("path").textContent = here ?? "";
  for (const id of ["rename", "delete"]) $(id).hidden = !here || !canEdit(here);
  $("revert").hidden = !unsaved.has(here) || !(here in files.saved);
  $("clash").hidden = !files.clashes.size;
  const [clash] = files.clashes;
  if (clash) $("clash").firstElementChild.textContent = `${clash} was changed somewhere else too, on the same lines. Which one do you want?`;
  const count = (paths, what) => paths.size > 0 && `${paths.size === 1 ? "1 file" : `${paths.size} files`} not ${what}`;
  $("unsaved").textContent = app.owner ? [count(unsaved, "saved"), count(unpublished, "published")].filter(Boolean).join(", ") : "Read only";
  $("live-clash").hidden = !overLive.length;
  $("live-clash").textContent = `${list(overLive)} also changed in the published app, on the same lines. Publishing puts yours in its place.`;
  $("save").disabled = busy || !unsaved.size;
  $("publish").disabled = busy || !(unsaved.size || unpublished.size);
  $("discard").hidden = !app.owner || !(unsaved.size || unpublished.size);
  sessionStorage.selvedgeTabs = JSON.stringify({ tabs, here });
}

// Code and the preview are tabs beside the files, so that either one gets the whole of the room.
const labelPreview = () => ($("show-preview").textContent = document.body.classList.contains("no-preview") ? "Show preview" : "Hide preview");
const pane = (name) => {
  document.body.dataset.pane = name;
  for (const button of $("panes").children) button.setAttribute("aria-pressed", button.dataset.pane === name);
  if (name === "preview") preview.open(true);
  labelPreview();
};

function show(path, focus) {
  here = path;
  if (path !== null && !tabs.includes(path)) tabs.push(path);
  editor.show(path, files.now[path]);
  draw();
  if (!focus) return;
  pane("code");
  editor.focus();
}
function close(path) {
  const at = tabs.indexOf(path);
  if (at < 0) return;
  tabs.splice(at, 1);
  if (path === here) show(tabs[at] ?? tabs.at(-1) ?? null, true);
  else draw();
}
function forget(path) {
  close(path);
  editor.forget(path);
}

// --- Changing files ---

async function askPath(title, value, button, work) {
  const field = make("input", { value, spellcheck: "false", autocomplete: "off" });
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    field.closest("dialog").querySelector(".primary").click();
  });
  const asked = ask(document.body, {
    title,
    field: make("label", {}, "Path, such as app/style.css", field),
    buttons: [{ label: button, value: true, primary: true, act: () => (work(field.value.trim()), true) }],
  });
  field.focus();
  field.setSelectionRange(value.lastIndexOf("/") + 1, value.length);
  return (await asked) && field.value.trim();
}
const nameFor = (path) => {
  if (!canEdit(path)) throw new Error("Put it in app/");
};
$("add").addEventListener("click", async () => {
  const folder = here && canEdit(here) && here.includes("/") ? here.slice(0, here.lastIndexOf("/") + 1) : "app/";
  const path = await askPath("New file", folder, "Add", (path) => (nameFor(path), files.add(path)));
  if (!path) return;
  editor.forget(path); // One with this name may have been here before.
  show(path, true);
});
$("rename").addEventListener("click", async () => {
  const from = here,
    to = await askPath(`Rename ${from}`, from, "Rename", (path) => (nameFor(path), files.rename(from, path)));
  if (!to) return;
  tabs[tabs.indexOf(from)] = to;
  editor.forget(from);
  editor.forget(to);
  show(to, true);
});
$("delete").addEventListener("click", () => {
  const path = here;
  files.remove(path);
  forget(path);
  say(`Deleted ${path}`);
});
function putBack(path) {
  files.revert(path);
  if (!(path in files.now)) return forget(path);
  editor.put(path, files.now[path]);
  show(path, true);
}
$("revert").addEventListener("click", () => putBack(here));
$("keep-mine").addEventListener("click", () => {
  files.clashes.delete([...files.clashes][0]);
  draw();
});
$("take-saved").addEventListener("click", () => putBack([...files.clashes][0]));

/** Shows what the server has now, with what isn't saved on top. */
function take(given, sent) {
  unpublished = new Set(given.unpublished);
  overLive = given.clashes;
  for (const path of files.take(given, sent))
    if (path in files.now) editor.put(path, files.now[path]);
    else {
      tabs = tabs.filter((one) => one !== path);
      editor.forget(path);
      if (path === here) here = null;
    }
  complain(problemOf(given));
  if (here === null && tabs.length) show(tabs[0]);
  else draw();
}
async function refresh() {
  const newest = await api("editor");
  if (newest.at === files.at) return complain(problemOf(newest));
  take(newest);
  preview.reload();
}

/** Only one of these at a time. */
async function doing(what, work) {
  if (busy || !app.owner) return;
  busy = true;
  say(what);
  draw();
  try {
    say((await work()) ?? "");
  } catch (error) {
    say("");
    complain(error.message);
  }
  busy = false;
  draw();
}
async function keep() {
  for (let tries = 0; files.unsaved.length; tries++) {
    if (files.clashes.size) throw new Error("Choose which version to keep first");
    const sent = { ...files.now };
    try {
      return take(await api("editor/save", { at: files.at, changes: files.changes }), sent);
    } catch (error) {
      if (!error.moved || tries > 2) throw error;
      await refresh(); // The agent, or another tab, was first.
    }
  }
}
const save = () =>
  files.unsaved.length &&
  doing("Saving…", async () => {
    await keep();
    preview.reload();
    return "Saved. Only you see it until you publish.";
  });
$("save").addEventListener("click", save);
$("publish").addEventListener("click", () =>
  doing("Publishing…", async () => {
    await keep();
    if (!unpublished.size) return "There is nothing to publish.";
    take(await api("editor/publish", { at: files.at }));
    preview.reload();
    return "Published. Everyone gets it now.";
  }),
);
$("discard").addEventListener("click", async () => {
  const all = [...new Set([...files.unsaved, ...unpublished])];
  const sure = await ask(document.body, { title: "Go back to the published app?", text: `This drops your changes to ${list(all)}. They can't be brought back.`, buttons: [{ label: "Discard them", value: true, primary: true }] });
  if (!sure) return;
  await doing("Going back…", async () => {
    const given = await api("editor/discard", {});
    files.now = { ...files.saved };
    files.clashes.clear();
    take(given);
    for (const path of tabs) editor.put(path, files.now[path]);
    preview.reload();
    return "This is the published app again.";
  });
});
addEventListener("keydown", (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "s") return;
  event.preventDefault();
  save();
});
addEventListener("beforeunload", (event) => app.owner && files.unsaved.length && event.preventDefault());
const look = () => !busy && refresh().catch((error) => complain(error.message));
document.addEventListener("selvedge-changed", look);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && files.at && look());
// A paired agent changes the app from outside this page, so this one looks for a newer version now and then.
const watching = setInterval(() => !document.hidden && files.at && look(), 5000);
addEventListener("pagehide", () => clearInterval(watching));

// --- What to show ---

makeSplits();
$("show-preview").addEventListener("click", () => {
  preview.open();
  if (document.body.classList.contains("no-preview") && document.body.dataset.pane === "preview") pane("code");
  labelPreview();
});
for (const button of $("panes").children) button.addEventListener("click", () => pane(button.dataset.pane));
pane("code");
document.addEventListener("selvedge-chat-is", ({ detail }) => {
  $("show-agent").hidden = false;
  $("show-agent").setAttribute("aria-pressed", detail);
});
$("show-agent").addEventListener("click", () => document.dispatchEvent(new CustomEvent("selvedge-chat")));
document.dispatchEvent(new CustomEvent("selvedge-chat", { detail: "?" })); // The agent may have come first.

try {
  const given = await api("editor"),
    all = given.files;
  app = { id: given.id, title: given.title, owner: given.owner };
  $("title").textContent = app.title;
  document.title = `Edit ${app.title}`;
  $("links").append(...given.links.map(({ href, text }) => make("a", { href }, text)));
  for (const id of ["save", "publish", "add"]) $(id).hidden = !app.owner;
  const kept = JSON.parse(sessionStorage.selvedgeTabs ?? "{}");
  tabs = (kept.tabs ?? ["app/index.js"]).filter((path) => path in all);
  take(given);
  show(tabs.includes(kept.here) ? kept.here : (tabs[0] ?? null));
  preview.start();
} catch (error) {
  complain(error.message);
}
