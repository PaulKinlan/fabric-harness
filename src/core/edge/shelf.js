// The shelf above the chat, and what is between the talk and the text field. The chat is one of the app's own files, and an app that is older
// than this has its own copy. So these go into the chat from here, by the names that every chat.js has: .dock, .talk and form.
import { sendFiles, showFiles } from "./attached.js";
import { addStyle, compose, ONLY_FILES, withAttached } from "./compose.js";
import css from "./shelf.css";
import edge from "./style.css";
import { make } from "./ui.js";

const sheets = [edge, css].map((text) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  return sheet;
});
function boxOf(name, inside) {
  const host = make("div"),
    root = host.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = sheets;
  root.append(make("div", { class: name }, inside));
  return host;
}

/** `lines(place)` gives the elements for "shelf" or "send". `take(text)` can keep a message from the page's agent, and gives a promise then. `say` tells what went wrong. */
export function makeShelf({ lines, take, say }) {
  let above, below, box, sending;
  const drawn = new Map();
  async function sendWith(form, field) {
    try {
      const files = await box.take();
      if (files.length) {
        box.say("Sending the files…");
        const sent = await sendFiles(files);
        field.value = withAttached(field.value.trim() || ONLY_FILES, sent);
        box.clear();
      }
    } catch (error) {
      return box.say(error.message);
    }
    if (field.value.trim()) setTimeout(() => form.requestSubmit()); // Once this is over.
  }
  return {
    /** Puts them into the chat in `root`, now and when it is drawn again. */
    into(root) {
      const place = () => {
        const talk = root.querySelector(".dock > .talk"),
          form = root.querySelector(".dock > form");
        if (!talk || !form) return;
        above ??= boxOf("shelf", lines("shelf"));
        below ??= boxOf("send", lines("send"));
        if (talk.previousElementSibling !== above) talk.before(above);
        if (form.previousElementSibling !== below) form.before(below);
        const field = form.querySelector("textarea");
        if (field && !form.classList.contains("compose")) box = compose(form, field);
        addStyle(root);
        const atEnd = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 60;
        showFiles([...talk.querySelectorAll(".mine")], drawn);
        if (atEnd) talk.scrollTop = talk.scrollHeight;
      };
      new MutationObserver(place).observe(root, { childList: true, subtree: true });
      place();
      root.addEventListener(
        "submit",
        (event) => {
          const form = event.target,
            field = form.querySelector("textarea"),
            text = field?.value.trim();
          if (root.querySelector(".dock.busy")) return; // The button says Stop then.
          box?.quiet();
          if (box?.holds || sending) {
            // The files go first. Then the message goes, and names them.
            event.preventDefault();
            event.stopImmediatePropagation();
            sending ??= sendWith(form, field).finally(() => (sending = null));
            return;
          }
          if (!text) return;
          const taken = take(text);
          if (!taken) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          field.value = "";
          taken.catch((error) => {
            field.value ||= text;
            say(error.message);
          });
        },
        { capture: true },
      );
    },
  };
}

/** Runs `work` now, then every `ms` while the page is in view, and when it comes back into view. Gives a function that runs it at once. `ms` is a function, so that it can change. */
export function keepLooking(work, ms) {
  let timer,
    running = null;
  const look = () => {
    clearTimeout(timer);
    if (document.hidden) return Promise.resolve();
    return (running ??= Promise.resolve()
      .then(work)
      .catch((error) => console.warn("Looking again later:", error.message)) // Such as when it is offline.
      .finally(() => {
        running = null;
        clearTimeout(timer);
        timer = setTimeout(look, ms());
      }));
  };
  document.addEventListener("visibilitychange", look);
  look();
  return async () => {
    await running;
    return look();
  };
}
/** A line of the shelf that opens. `shelfPart().show(label, content)` fills it, and without a label it is gone. */
export function shelfPart(beside) {
  const label = make("span", {}),
    open = make("button", { type: "button", class: "opens", "aria-expanded": "false", click: () => toggle(panel.hidden) }, label),
    line = make("div", { class: "line" }, open, beside),
    panel = make("div", { class: "panel" }),
    element = make("section", {}, line, panel);
  const toggle = (yes) => {
    panel.hidden = !yes;
    open.setAttribute("aria-expanded", yes);
  };
  panel.hidden = element.hidden = true;
  return {
    element,
    show(text, content) {
      element.hidden = !text;
      label.replaceChildren(...[text ?? []].flat());
      open.disabled = !content;
      if (content) panel.replaceChildren(...content);
      else toggle(false);
    },
  };
}
