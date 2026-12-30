// The box that a message is written in, with a button for files and one for speech. The first page and its copies load this as
// /_fabric/lib/compose.js, and the server's script puts it into the chat of every app (shelf.js).
import { COUNT, FILE, nameOf, TOGETHER, VIDEO, withAttached } from "../shared/attached.js";
import css from "./compose.css";
import { base64Of, smaller } from "./picture.js";
import { canSpeak, listen } from "./speech.js";
import { make } from "./ui.js";
import { canFilm, canShare, clock, isVideo, record, stillsOf, wordsOf } from "./video.js";

export { keep, kept } from "./keep.js";
export { withAttached };

const sheet = new CSSStyleSheet();
sheet.replaceSync(css);
export function addStyle(root) {
  if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}
const drawing = (...lines) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const line of lines) svg.appendChild(document.createElementNS(svg.namespaceURI, "path")).setAttribute("d", line);
  return svg;
};
const PLUS = ["M12 5v14M5 12h14"],
  CROSS = ["M7 7l10 10M17 7L7 17"],
  CAMERA = ["M5 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z", "M15 11l6-3.500v9L15 13"],
  SQUARE = ["M7 7h10v10H7z"],
  MICROPHONE = ["M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z", "M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"];

const sizeOf = (bytes) => (bytes < 1000 ? `${bytes} bytes` : bytes < 1e6 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const isText = async (blob) => {
  try {
    return !new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer()).includes("\0");
  } catch {
    return false;
  }
};
/** A video goes along with pictures of it and with what is said. One that is too large, as many from a phone are, goes as those alone. */
async function prepareVideo(file, recorded, say) {
  const name = nameOf(file.name),
    listening = wordsOf(file).catch((error) => (console.warn("The sound of the video:", error.message), null)),
    { seconds, small, stills } = await stillsOf(file, (now, all) => say(`Looking at ${name}, ${now} of ${all}…`)).catch(() => {
      throw new Error(`This browser can't open ${name}. Try it as an MP4`);
    });
  say(`Listening to ${name}…`);
  const heard = await listening,
    fits = file.size <= VIDEO,
    size = (fits ? file.size : 0) + [small, ...stills.map(({ data }) => data)].reduce((sum, data) => sum + data.length * 0.75, 0),
    words = heard?.map(({ text }) => text).join(" ");
  return {
    ...{ name, type: file.type.split(";")[0], data: fits ? await base64Of(file) : "", seconds, small, stills, heard, recorded, size },
    note: `${clock(seconds)}${fits ? "" : ", only its pictures and words"}`,
    after: words ? `Heard: “${words.length > 160 ? `${words.slice(0, 160)}…` : words}”` : heard ? "Nothing was said in the video. Say or type what you want." : "The sound couldn't be turned into words. Say or type what you want.",
    show: `data:image/jpeg;base64,${small}`,
  };
}
/** What goes to the server for a file: { name, type, data }, and what to show of it. */
async function prepare(file, recorded, say) {
  if (isVideo(file.type)) return prepareVideo(file, recorded, say);
  const picture = /^image\/(?!svg)/.test(file.type),
    name = nameOf(file.name);
  let blob = file;
  if (picture)
    blob = await smaller(file).catch(() => {
      throw new Error(`This browser can't open ${name}. Try it as a JPEG or PNG`);
    });
  if (blob.size > FILE) throw new Error(`${name} is too large. A file can have up to ${sizeOf(FILE)}`);
  const data = await base64Of(blob),
    note = picture ? null : (await isText(blob)) ? sizeOf(blob.size) : "The agent can't read this, but can put it in the app";
  return { name, type: blob.type || "application/octet-stream", data, size: blob.size, note, show: picture && `data:${blob.type};base64,${data}` };
}

/** Turns `box`, which has a `field` and a button to send with, into that box. Gives an object with what it holds. */
export function compose(box, field) {
  addStyle(box.getRootNode());
  const needed = field.required,
    send = box.querySelector("button"),
    list = make("div", { class: "compose-files" }),
    status = make("p", { class: "compose-status", role: "status" }),
    pick = make("input", { type: "file", multiple: true, hidden: true, "aria-label": "Files to add", change: () => (add(pick.files), (pick.value = "")) }),
    plus = make("button", { type: "button", class: "compose-button compose-add", "aria-label": "Add files", title: "Add files", click: () => pick.click() }, drawing(...PLUS)),
    speak = make("button", { type: "button", class: "compose-button compose-speak", "aria-label": "Speak", title: "Speak", "aria-pressed": "false", click: () => (listening ? listening.stop() : hear()) }, drawing(...MICROPHONE));
  const film = make("button", { type: "button", class: "compose-button compose-film", "aria-label": "Record a video", title: "Record a video", click: () => (recording ? recording.stop() : canShare ? choose(choices.hidden) : start("camera")) }, drawing(...CAMERA)),
    choices = make(
      "div",
      { class: "compose-choices", role: "group", "aria-label": "What to record", hidden: true },
      make("button", { type: "button", class: "compose-choice", click: () => start("screen") }, "Record the screen"),
      make("button", { type: "button", class: "compose-choice", click: () => start("camera") }, "Record with the camera"),
    ),
    live = Object.assign(make("video", { class: "compose-live", hidden: true, "aria-label": "What is being recorded" }), { muted: true, playsInline: true, autoplay: true });
  film.hidden = !canFilm;
  speak.hidden = !canSpeak;
  let files = [],
    coming = Promise.resolve(),
    adding = 0,
    listening = null,
    recording = null,
    starting = false;
  const say = (text = "") => (status.textContent = text);

  // --- Files ---

  function draw() {
    if (needed) field.required = !files.length;
    list.replaceChildren(
      ...files.map((file) =>
        make(
          "div",
          { class: "compose-file" },
          file.show && make("img", { src: file.show, alt: file.name }),
          (!file.show || file.stills) && make("span", {}, file.name, make("small", {}, file.note)),
          make("button", { type: "button", class: "compose-button compose-remove", "aria-label": `Remove ${file.name}`, click: () => ((files = files.filter((one) => one !== file)), say(), draw(), field.focus()) }, drawing(...CROSS)),
        ),
      ),
    );
  }
  function add(given, recorded = false) {
    const all = [...given]; // The browser empties its own list.
    if (!all.length) return;
    say("Adding…");
    adding++;
    coming = coming.then(async () => {
      let problem = "";
      for (const file of all)
        try {
          if (files.length >= COUNT) throw new Error(`You can add up to ${COUNT} files to one message`);
          const ready = await prepare(file, recorded, say);
          if (files.reduce((sum, one) => sum + one.size, ready.size) > TOGETHER) throw new Error(`${ready.name} doesn't fit. The files of one message can have ${sizeOf(TOGETHER)} together`);
          files.push(ready);
          problem ||= ready.after ?? "";
        } catch (error) {
          problem = error.message;
        }
      adding--;
      say(problem);
      draw();
    });
  }
  const hasFiles = ({ dataTransfer }) => dataTransfer?.types.includes("Files");
  box.addEventListener("dragover", (event) => hasFiles(event) && (event.preventDefault(), box.classList.add("compose-over")));
  box.addEventListener("dragleave", (event) => box.contains(event.relatedTarget) || box.classList.remove("compose-over"));
  box.addEventListener("drop", (event) => {
    box.classList.remove("compose-over");
    if (!hasFiles(event)) return;
    event.preventDefault();
    add(event.dataTransfer.files);
  });
  field.addEventListener("paste", (event) => {
    // Text that was copied from an office program comes with a picture of itself.
    if (!event.clipboardData.files.length || event.clipboardData.types.includes("text/plain")) return;
    event.preventDefault();
    add(event.clipboardData.files);
  });

  // --- Video ---

  function choose(yes) {
    choices.hidden = !yes;
    film.setAttribute("aria-expanded", yes);
    if (yes) choices.firstChild.focus();
  }
  choices.addEventListener("keydown", (event) => event.key === "Escape" && (choose(false), film.focus()));
  if (canShare) film.setAttribute("aria-expanded", "false");
  const showRecording = (yes) => {
    film.setAttribute("aria-pressed", yes);
    film.setAttribute("aria-label", yes ? "Stop recording" : "Record a video");
    film.title = yes ? "Stop recording" : "Record a video";
    film.replaceChildren(drawing(...(yes ? SQUARE : CAMERA)));
    live.hidden = !yes;
    speak.disabled = yes; // On a phone, only one of the two gets the microphone.
  };
  async function start(what) {
    if (starting || recording) return;
    starting = true;
    choose(false);
    listening?.cancel();
    if (files.length >= COUNT) return (starting = false), say(`You can add up to ${COUNT} files to one message`);
    say();
    try {
      recording = await record(what, {
        most: VIDEO,
        passed: (time) => say(`Recording, ${time}. Press the square to stop.`),
        ended({ file, problem }) {
          recording = null;
          live.srcObject = null;
          showRecording(false);
          if (problem) return say(problem);
          add([file], true);
        },
      });
      live.srcObject = recording.stream;
      showRecording(true);
    } catch (error) {
      say(error.message);
    }
    starting = false;
  }

  // --- Speech ---

  function hear() {
    const before = field.value.slice(0, field.selectionStart),
      after = field.value.slice(field.selectionEnd),
      gap = (one, other) => (one && other && !/\s$/.test(one) && !/^\s/.test(other) ? " " : "");
    say("Listening…");
    speak.setAttribute("aria-pressed", "true");
    speak.title = "Stop listening";
    listening = listen({
      heard(text) {
        const start = before + gap(before, text) + text;
        field.value = start + gap(start, after) + after;
        field.setSelectionRange(start.length, start.length);
        field.scrollTop = field.scrollHeight;
      },
      ended(problem) {
        listening = null;
        speak.setAttribute("aria-pressed", "false");
        speak.title = "Speak";
        say(problem);
      },
    });
  }
  field.addEventListener("input", () => listening?.cancel()); // Someone who types goes on from there.

  box.classList.add("compose");
  field.before(list);
  field.after(live, choices);
  send.before(pick, plus, status, film, speak);
  return {
    say,
    /** Ends the speech and a recording, and waits for files that are still coming. Gives them, as the server wants them. */
    async take() {
      await recording?.stop();
      listening?.cancel();
      await coming;
      return files.map(({ note, after, show, size, ...file }) => file);
    },
    /** Whether there is something besides text, which has to go first. */
    get holds() {
      return files.length > 0 || adding > 0 || recording !== null;
    },
    quiet: () => listening?.cancel(),
    clear() {
      files = [];
      say();
      draw();
    },
  };
}
/** What a message says that has only files. */
export const ONLY_FILES = "Use the attached files.";
