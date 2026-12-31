// Draws the talk. It keeps nothing: give it the messages, and it shows them.
//
// The site puts your paired agents and your inbox into the chat, by the names .dock, .talk and form. Without them, those are only in the menu.
//
// `messages` are in the shape of Chat Completions. show(messages, { busy, live }) draws them all; `live` is the text that is still coming.
const css = `
:host { all: initial; color-scheme: light dark; --panel: light-dark(#fff, #1b2438); --ink: light-dark(#1a2340, #e6eaf4); --faint: light-dark(#56607c, #a3aec8);
  --line: light-dark(#c3cbdc, #3a4766); --mine: light-dark(#e8ecf6, #27324d); --indigo: light-dark(#2f3f9e, #a9b8ff); --on-indigo: light-dark(#fff, #131a2b); --madder: light-dark(#a8263a, #ff9da8);
  font: 16px/1.5 "Avenir Next", Seravek, "Segoe UI", Roboto, system-ui, sans-serif; color: var(--ink); }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 3px solid var(--indigo); outline-offset: 2px; }
.dock { position: fixed; z-index: 2147483645; inset: 0 0 0 auto; width: min(400px, 100vw); display: flex; flex-direction: column; background: var(--panel); box-shadow: -8px 0 30px #0a102426; padding-left: 14px; }
/* The woven edge. It weaves while the agent works. */
.dock::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 14px; background:
  repeating-linear-gradient(#0000 0 3px, light-dark(#fff8, #0007) 3px 6px) 0 var(--weave, 0) / 3.5px 100% repeat-y,
  repeating-linear-gradient(light-dark(#fff8, #0007) 0 3px, #0000 3px 6px) 3.5px var(--weave, 0) / 3.5px 100% repeat-y,
  repeating-linear-gradient(#0000 0 3px, light-dark(#fff8, #0007) 3px 6px) 7px var(--weave, 0) / 3.5px 100% repeat-y,
  repeating-linear-gradient(light-dark(#fff8, #0007) 0 3px, #0000 3px 6px) 10.5px var(--weave, 0) / 3.5px 100% repeat-y,
  linear-gradient(90deg, #2f3f9e 0 7px, #e9b93a 7px 10.5px, #a8263a 10.5px); }
.busy::before { animation: weave 0.5s linear infinite; }
@keyframes weave { from { background-position: 0 0, 3.5px 0, 7px 0, 10.5px 0, 0 0; } to { background-position: 0 6px, 3.5px 6px, 7px 6px, 10.5px 6px, 0 0; } }
.top { display: flex; justify-content: space-between; align-items: center; padding: 8px 8px 0 16px; }
.top span { color: var(--faint); font-size: 14px; }
.top button { min-width: 44px; min-height: 44px; border: 0; background: none; }
.talk { flex: 1; overflow: auto; padding: 8px 16px; overscroll-behavior: contain; }
.talk > * { margin: 0 0 14px; overflow-wrap: anywhere; white-space: pre-wrap; }
.mine { width: fit-content; max-width: 88%; margin-left: auto; padding: 9px 13px; border-radius: 12px 12px 2px 12px; background: var(--mine); }
.did { color: var(--faint); font-size: 14px; }
.note { color: var(--madder); font-size: 15px; }
form { display: flex; gap: 8px; align-items: end; padding: 10px 14px max(14px, env(safe-area-inset-bottom)); }
textarea { flex: 1; min-width: 0; min-height: 44px; max-height: 40dvh; padding: 9px 12px; border: 1.5px solid var(--faint); border-radius: 8px; background: none; resize: none; field-sizing: content; }
textarea::placeholder { color: var(--faint); }
form button { min-height: 44px; padding: 0 16px; border: 0; border-radius: 8px; background: var(--indigo); color: var(--on-indigo); }
.open { position: fixed; z-index: 2147483645; right: 16px; bottom: 20px; min-height: 48px; padding: 0 20px; border: 0; border-radius: 24px; background: #2f3f9e; color: #fff; box-shadow: 0 4px 16px #0a102440; }
@media (max-width: 640px) {
  .dock { inset: auto 0 0 0; width: auto; height: min(56dvh, 460px); padding: 10px 0 0; box-shadow: 0 -8px 30px #0a102426; }
  .dock::before { inset: 0 0 auto 0; width: auto; height: 10px; background: linear-gradient(90deg, light-dark(#fff8, #0007) 50%, #0000 0) var(--weave, 0) 0 / 6px 3px, linear-gradient(#2f3f9e 0 5px, #e9b93a 5px 7px, #a8263a 7px); }
  @keyframes weave { from { background-position: 0 0, 0 0; } to { background-position: 6px 0, 0 0; } }
}
@media (prefers-reduced-motion: reduce) { .busy::before { animation: none; } }
`;
const make = (name, given = {}, ...inside) => {
  const element = Object.assign(document.createElement(name), given);
  element.append(...inside);
  return element;
};
/** What a tool call did, in words. */
const words = ({ name, arguments: text }) => {
  let args = {};
  try {
    args = JSON.parse(text);
  } catch {
    // Still coming.
  }
  const what = { read_file: "Read", write_file: "Wrote", edit_file: "Changed", delete_file: "Deleted", try_app: "Tried", list_data: "Looked at the data", put_data: "Saved", delete_data: "Removed" }[name] ?? name;
  return `${what} ${args.path ?? args.key ?? ""}`.trim();
};

/** With `inBar`, the page itself has a button that shows and hides this, as /_fabric/edit does. */
export function makeChat(root, { onSend, onStop, label = "Change this app", inBar = false }) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];
  const talk = make("div", { className: "talk", role: "log" }),
    field = make("textarea", { rows: 1, placeholder: "What should change?", ariaLabel: "Message to the agent" }),
    send = make("button", { textContent: "Send" }),
    form = make("form", {}, field, send),
    state = make("span", { role: "status" }),
    hide = make("button", { type: "button", textContent: "Hide" }),
    dock = make("section", { className: "dock", ariaLabel: "The agent" }, make("div", { className: "top" }, state, hide), talk, form),
    opener = make("button", { type: "button", className: "open", textContent: label });
  root.replaceChildren(dock, opener);
  let busy = false;
  const gone = new AbortController(),
    tell = () => inBar && document.dispatchEvent(new CustomEvent("selvedge-chat-is", { detail: !dock.hidden }));

  const open = (yes, focus) => {
    dock.hidden = !yes;
    opener.hidden = yes || inBar;
    // Beside the app where there is room, and over it where there isn't.
    document.documentElement.style.marginInlineEnd = yes && innerWidth > 900 ? "400px" : "";
    sessionStorage.selvedgeOpen = yes ? "yes" : "no";
    if (focus) (yes ? field : opener).focus();
    tell();
  };
  open(sessionStorage.selvedgeOpen ? sessionStorage.selvedgeOpen !== "no" : !inBar || innerWidth > 640);
  if (inBar) document.addEventListener("selvedge-chat", ({ detail }) => (detail === "?" ? tell() : open(dock.hidden, true)), { signal: gone.signal });
  hide.addEventListener("click", () => open(false, true));
  opener.addEventListener("click", () => open(true, true));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy) return onStop();
    const text = field.value.trim();
    if (!text) return;
    field.value = "";
    onSend(text);
  });
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!busy) return form.requestSubmit();
    // While the agent works, Return sends what is there to wait its turn.
    const next = field.value.trim();
    if (!next) return;
    field.value = "";
    onSend(next);
  });

  return {
    open,
    show(messages, { busy: now = false, live = "", note = "" } = {}) {
      busy = now;
      const atEnd = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 60,
        shown = [];
      for (const { role, app, content, tool_calls: calls } of messages) {
        if (app) shown.push(make("p", { className: "did", textContent: "Found something that doesn't work yet, and is working on it" }));
        else if (role === "user") shown.push(make("p", { className: "mine", textContent: content }));
        if (role === "assistant" && content) shown.push(make("p", { textContent: content }));
        if (role === "note") shown.push(make("p", { className: "note", textContent: content }));
        for (const call of calls ?? []) shown.push(make("p", { className: "did", textContent: words(call.function) }));
      }
      if (live) shown.push(make("p", { textContent: live }));
      if (note) shown.push(make("p", { className: "note", role: "alert", textContent: note }));
      talk.replaceChildren(...shown);
      dock.classList.toggle("busy", busy);
      state.textContent = busy ? "Working" : "";
      send.textContent = busy ? "Stop" : "Send";
      if (atEnd) talk.scrollTop = talk.scrollHeight;
    },
    remove() {
      gone.abort();
      document.documentElement.style.marginInlineEnd = "";
      root.replaceChildren();
    },
  };
}
