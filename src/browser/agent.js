// The server adds this to every page of an app. It draws the tab at the edge of the page, gives the app `window.selvedge`, and starts the
// agent for the app's owner. The agent itself is among the app's own files, in agent/. When those don't start, the built-in ones do.
import { makeModel } from "./model.js";
import css from "./style.css";
import { ask, make } from "./ui.js";

const safe = location.pathname === "/_fabric/edit";
const host = document.createElement("selvedge-edge"),
  root = host.attachShadow({ mode: "open" }),
  sheet = new CSSStyleSheet();
sheet.replaceSync(css);
root.adoptedStyleSheets = [sheet];

async function api(action, body) {
  const response = await fetch(`/_fabric/api/${action}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = await response.json();
  if (!response.ok) throw Object.assign(new Error(answer.error ?? `The server answered ${response.status}`), { status: response.status });
  return answer;
}

const status = make("p", { id: "status", role: "status" });
let timer;
const say = (text) => {
  status.textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => (status.textContent = ""), 7000);
};
// What to say once the page has loaded again.
const sayAfter = (text) => (sessionStorage.selvedgeSay = text);

// The page starts again where it was. An address that only took a POST is asked with GET.
const again = () => location.replace(location.pathname + location.search);

const state = await api("state");
const changed = new Set();
const model = makeModel({
  router: state.router,
  siteModel: state.siteModel,
  dialog: (given) => ask(root, given),
  changed: () => changed.forEach((one) => one()),
});

/** Asks the model, and gives its chunks as they come. */
async function* chunks(who, body, { signal } = {}) {
  const parts = [];
  let wake,
    ended = null;
  model.ask(who, body, { signal, part: (part) => (parts.push(part), wake?.()) }).then(
    () => ((ended = {}), wake?.()),
    (error) => ((ended = { error }), wake?.()),
  );
  for (;;) {
    while (parts.length) yield parts.shift();
    if (ended?.error) throw ended.error;
    if (ended) return;
    await new Promise((next) => (wake = next));
  }
}

async function undoLast() {
  const { changed: back, kept, nothing } = await api("undo-last", {});
  if (!nothing) return { undone: back.length, kept: kept.length };
  return { undone: 0, kept: 0 };
}

// For the app's own scripts.
const early = window.selvedge;
window.selvedge = Object.freeze({
  /** Asks the model of whoever is using the app, after they agree. `part` hears the answer as it comes. */
  async ask(question, { system, part } = {}) {
    const messages = [...(system ? [{ role: "system", content: String(system) }] : []), ...(Array.isArray(question) ? question : [{ role: "user", content: String(question) }])];
    let text = "";
    for await (const chunk of chunks("app", { messages })) {
      const more = chunk.choices?.[0]?.delta?.content ?? "";
      text += more;
      if (more) part?.(more);
    }
    return text;
  },
  /** Takes back the last thing this person did in the app. Gives how many records changed back. */
  undo: undoLast,
});
early?.ready?.(window.selvedge);

// --- The tab and its menu ---

const menu = make("div", { id: "menu", popover: true });
const tab = make("button", { id: "tab", type: "button", "aria-label": "Selvedge: undo, save and more", click: () => menu.togglePopover() });
const doing = (work) => async () => {
  try {
    await work();
  } catch (error) {
    say(error.message);
  }
};
const link = (label, work) => make("button", { type: "button", class: "link", click: doing(work) }, label);

async function undoStep(step) {
  const { data, problem } = await api("undo", { step: step.n });
  const left = data.kept.length;
  sayAfter(
    `${step.undone ? "Put back" : "Took back"} “${step.message}”.${left ? ` ${left === 1 ? "One record" : `${left} records`} stayed as it is, because someone changed it since.` : ""}${problem ? ` But the app doesn't start like this: ${problem}` : ""}`,
  );
  again();
}
async function fork() {
  const response = await fetch("/_fabric/fork", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
    { enter, error } = await response.json();
  if (error) throw new Error(error);
  location.assign(enter);
}
async function gitAddress() {
  const go = async () => {
    const { key, url } = await api("git-key", {});
    const at = new URL(url);
    at.username = "owner";
    at.password = key;
    await ask(root, {
      title: "The app's repository",
      text: "Push to main and it goes live, as long as the app still starts. This address holds a password, so keep it to yourself.",
      code: `git clone ${at.href}`,
    });
    return true;
  };
  if (!state.git) return go();
  await ask(root, { title: "Make a new git password?", text: "The old one stops working.", buttons: [{ label: "Make a new one", primary: true, act: go }] });
}

async function moveOut() {
  const { code } = await api("move-code", {}),
    page = `${state.moveAt}#${new URLSearchParams({ code })}`;
  await ask(root, {
    title: "Move to your own Cloudflare",
    text: "This makes a site for this one app in your own Cloudflare account, with its code, its history, the data that everyone shares and your own. You need the Workers Paid plan. The app here stays as it is. Use Cloudflare's deploy button in the browser, or these commands with Node 22:",
    code: `git clone ${location.origin}/_fabric/git my-app\ncd my-app\nnpm install\nnpm run deploy -- --bring '${code}'`,
    buttons: [{ label: "Use the button", primary: true, act: () => (location.assign(page), true) }],
    note: "Both ways have a code that hands over the app's data. It works once, for 24 hours, so keep it to yourself.",
  });
}
async function bringHere() {
  const input = make("input", { id: "move-code", type: "text", autocomplete: "off" });
  const done = await ask(root, {
    title: "Bring an app here",
    text: "In the app that you want to bring, open the menu and choose “Move to your own Cloudflare”. Paste the code from there. The app takes the place of this one.",
    field: make("p", {}, make("label", { for: "move-code" }, "Move code"), input),
    buttons: [{ label: "Bring it here", value: true, primary: true, act: async () => (await api("bring", { code: input.value.trim() }), true) }],
  });
  if (done) location.assign("/");
}

const fill = (...inside) => menu.replaceChildren(...inside.filter(Boolean));
async function fillMenu() {
  const about = [make("h2", {}, state.title)];
  if (!state.owner) {
    const copy = state.one ? state.copyAt && (() => location.assign(state.copyAt)) : fork;
    fill(
      ...about,
      state.one && !state.owned && make("p", {}, "Nobody owns this app yet. ", make("a", { href: `${state.signIn}?setup` }, "Make it yours")),
      copy && make("p", { class: "faint" }, "To change this app, make a copy of your own, and connect your own model account in it. This one stays as it is."),
      copy && make("div", { class: "row" }, make("button", { type: "button", class: "primary", click: doing(copy) }, "Make my own copy")),
      make(
        "div",
        { class: "links" },
        state.user && link("Undo my last change", async () => (await undoLast()).undone ? again() : say("There is nothing of yours to undo")),
        !state.user && make("a", { href: state.signIn }, "Sign in"),
        make("a", { href: "/_fabric" }, "For agents and developers"),
      ),
    );
    return;
  }
  const steps = await api("history");
  fill(
    ...about,
    state.problem && make("p", { class: "warn" }, `The newest version doesn't start, so people still get the one before. ${state.problem}`),
    state.draft && make("p", { class: "faint" }, `This is a draft. It is deleted on ${new Date(state.ends).toLocaleDateString(undefined, { day: "numeric", month: "long" })} unless you save it.`),
    make(
      "div",
      { class: "row" },
      state.draft
        ? make("button", { type: "button", class: "primary", click: doing(async () => location.assign((await api("claim", {})).url)) }, "Save and share")
        : make("button", { type: "button", class: "primary", click: doing(async () => (await navigator.clipboard.writeText(`${location.origin}/`), say("Copied the app's address"))) }, "Copy the link"),
      safe && make("button", { type: "button", click: () => location.assign("/") }, "Open the app"),
    ),
    make("h3", {}, "Steps"),
    make(
      "ol",
      {},
      steps
        .filter((step) => !step.undoes)
        .map((step, i, all) =>
          make("li", { class: step.undone && "undone" }, make("span", { title: step.message }, step.message), i < all.length - 1 && make("button", { type: "button", click: doing(() => undoStep(step)) }, step.undone ? "Redo" : "Undo")),
        ),
    ),
    make(
      "div",
      { class: "links" },
      link("Undo my last change in the app", async () => ((await undoLast()).undone ? again() : say("There is nothing of yours to undo"))),
      !safe && make("a", { href: "/_fabric/edit" }, "Open with the built-in agent"),
      safe && link("Put the built-in agent back into the app", restoreAgent),
      link(model.name() ? `Model: ${model.name()}` : "Connect a model", async () => ((await model.choose()), fillMenu())),
      !state.draft && link("Use git", gitAddress),
      !state.draft && !state.one && link("Move to your own Cloudflare", moveOut),
      state.one && steps.length === 1 && link("Bring an app here", bringHere),
      make("a", { href: "/_fabric" }, "For agents and developers"),
    ),
  );
}
menu.addEventListener("beforetoggle", ({ newState }) => newState === "open" && doing(fillMenu)());

// --- The agent ---

const builtIn = `/_fabric/built-in/${state.harness}`;
let version = 0;
const freshly = (path) => import(`/_fabric/files/${Date.now().toString(36)}${version++}/${path}`);

async function restoreAgent() {
  const mine = await api("files"),
    files = await (await fetch(`${builtIn}/agent/files.json`)).json();
  await api("begin", { message: "Put the built-in agent back" });
  for (const path of Object.keys(mine)) if (path.startsWith("agent/") && !(path in files)) await api("edit", { path, text: null });
  for (const [path, text] of Object.entries(files)) if (mine[path] !== text) await api("edit", { path, text });
  await api("finish", {});
  location.assign("/");
}

const place = make("div", { id: "agent" });
function apiFor({ builtInFiles, notice }) {
  const element = make("div");
  place.replaceChildren(element);
  const KEY = "selvedgeTalk";
  const sent = /^#selvedge-ask=(.*)$/s.exec(location.hash)?.[1];
  return {
    about: { title: state.title, harness: state.harness, safe, notice, blank: !safe && !notice && state.fresh, builtIn: builtInFiles },
    /** Where the agent draws. It has a shadow root of its own, so the app's styles stay out. */
    root: element.attachShadow({ mode: "open" }),
    /** What the person asked for on the first page, once. */
    firstAsk() {
      if (sent === undefined) return null;
      history.replaceState(null, "", location.pathname + location.search);
      return decodeURIComponent(sent);
    },
    /** Loads one of the app's files as a module, as it is now, with everything it imports. */
    load: (path) => (builtInFiles ? import(`${builtIn}/${path}`) : freshly(path)),
    files: {
      all: () => api("files"),
      write: (path, text) => api("edit", { path, text }),
      delete: (path) => api("edit", { path, text: null }),
    },
    /** Asks the working copy for a page, before anyone else sees it: { path, method, body, type }. */
    try: (request) => api("try", request),
    data: {
      list: (prefix = "") => api("data", { op: "list", prefix }),
      put: (key, value) => api("data", { op: "put", key, value }),
      delete: (key) => api("data", { op: "delete", key }),
    },
    /** One request from the person. Everything until finish() is one step, and Undo takes it back whole. */
    begin: (message) => api("begin", { message }),
    finish: () => api("finish", {}),
    /** Asks the model, in the shape of Chat Completions, and yields its chunks. */
    ask: (body, options) => chunks("agent", body, options),
    /** The talk, which stays in this browser when the page loads again. */
    talk: {
      load: () => JSON.parse(localStorage[KEY] ?? "null"),
      save(value) {
        try {
          localStorage[KEY] = JSON.stringify(value);
        } catch {
          delete localStorage[KEY]; // Too long to keep.
        }
      },
    },
    /** Shows the app as it is now. The agent starts again with the page. */
    reload: again,
  };
}
async function startAgent() {
  let notice;
  state.fresh = (await api("history")).length === 1;
  if (!safe)
    try {
      const { start } = await freshly("agent/main.js");
      let late;
      await Promise.race([
        start(apiFor({ builtInFiles: false })),
        new Promise((_, no) => (late = setTimeout(() => no(new Error("It took too long to start")), 10_000))),
      ]).finally(() => clearTimeout(late));
      return;
    } catch (error) {
      console.error("The app's own agent didn't start", error);
      notice = `The app's own agent didn't start, so this is the built-in one. You can ask it to mend agent/. ${error.message}`;
    }
  const { start } = await import(`${builtIn}/agent/main.js`);
  await start(apiFor({ builtInFiles: true, notice }));
}

root.append(place, tab, menu, status);
document.documentElement.append(host);
// An app that empties its page doesn't take the way back with it.
new MutationObserver(() => host.isConnected || document.documentElement.append(host)).observe(document, { childList: true, subtree: true });
if (sessionStorage.selvedgeSay) {
  say(sessionStorage.selvedgeSay);
  delete sessionStorage.selvedgeSay;
}
if (state.owner) startAgent().catch((error) => say(`The agent didn't start: ${error.message}`));
else if (safe) say("Only this app's owner can edit it. You can make a copy of your own");
