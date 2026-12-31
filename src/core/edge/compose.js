// The box that a message is written in, with buttons for files, for recording a video and for speech. The first page and its copies load this as
// /_fabric/lib/compose.js, and the server's script puts it into the chat of every app (shelf.js).
import { clock, COUNT, FILE, nameOf, SECONDS, TOGETHER, VIDEO, withAttached } from "../shared/attached.js";
import css from "./compose.css";
import { base64Of, smaller } from "./picture.js";
import { canSpeak, listen } from "./speech.js";
import { make } from "./ui.js";
import { canFilm, canShare, isVideo, record, stillsOf, wordsOf } from "./video.js";

export { keep, kept, LOST } from "./keep.js";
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
/** A video goes along with pictures of it and with what is said. One that is too large, as many from a phone are, goes as those alone. `say` tells what goes on, and how far it is. */
async function prepareVideo(file, { recorded, silent, signal, say }) {
  const name = nameOf(file.name);
  say(`Looking at ${name}…`);
  const { seconds, small, stills } = await stillsOf(file, { signal, passed: (now, all) => say(null, `${now} of ${all}`) }).catch((error) => {
    throw signal.aborted ? error : new Error(`${name}: ${error.message}`, { cause: error });
  });
  say(`Listening to ${name}…`);
  let heard = null,
    why = "It was recorded without a microphone";
  if (!silent)
    try {
      heard = await wordsOf(file, seconds, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      console.warn("The sound of the video:", error);
      why = error.message;
    }
  const fits = file.size <= VIDEO,
    words = heard?.map(({ text }) => text).join(" ");
  return {
    ...{ name, type: file.type.split(";")[0], data: fits ? await base64Of(file) : "", seconds, small, stills, heard, recorded },
    size: (fits ? file.size : 0) + [small, ...stills.map(({ data }) => data)].reduce((sum, data) => sum + data.length * 0.75, 0),
    note: `${clock(seconds)}${fits ? "" : `. Over ${sizeOf(VIDEO)}, so the agent gets its pictures${words ? " and words" : ""}, but not the video`}`,
    after: words ? `Heard: “${words.length > 160 ? `${words.slice(0, 160)}…` : words}”` : heard ? "No speech was heard in the video. Say or type what you want" : `${why}. So the agent gets only its pictures. Say or type what you want`,
    show: `data:image/jpeg;base64,${small}`,
  };
}
/** What goes to the server for a file: { name, type, data }, and what to show of it. */
async function prepare(file, how) {
  if (isVideo(file.type)) return prepareVideo(file, how);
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
    count = make("p", { class: "compose-status compose-count", "aria-hidden": "true" }), // What changes all the time, which nobody wants read out.
    pick = make("input", { type: "file", multiple: true, hidden: true, "aria-label": "Files to add", change: () => (add(pick.files), (pick.value = "")) }),
    plus = make("button", { type: "button", class: "compose-button compose-add", "aria-label": "Add files", title: "Add files", click: () => pick.click() }, drawing(...PLUS)),
    speak = make("button", { type: "button", class: "compose-button compose-speak", "aria-label": "Speak", title: "Speak", "aria-pressed": "false", click: () => (listening ? listening.stop() : hear()) }, drawing(...MICROPHONE));
  // The second click of a double one lands here, because the choices push the button down.
  const picked = (what) => (event) => event.detail < 2 && start(what);
  const film = make("button", { type: "button", class: "compose-button compose-film", "aria-label": "Record a video", title: "Record a video", click: () => (starting ? null : recording ? recording.stop() : canShare ? choose(choices.hidden) : start("camera")) }, drawing(...CAMERA)),
    choices = make(
      "div",
      { class: "compose-choices", role: "group", "aria-label": "What to record", hidden: true },
      make("button", { type: "button", class: "compose-choice", click: picked("screen") }, "Record the screen"),
      make("button", { type: "button", class: "compose-choice", click: picked("camera") }, "Record with the camera"),
      make("small", {}, `Up to ${clock(SECONDS)}`),
    ),
    live = Object.assign(make("video", { class: "compose-live", hidden: true, "aria-hidden": "true" }), { muted: true, playsInline: true, autoplay: true });
  film.hidden = !canFilm;
  speak.hidden = !canSpeak;
  let files = [],
    coming = Promise.resolve(),
    failed = null, // The last file that couldn't be added.
    listening = null,
    recording = null,
    starting = false;
  /** Without `text`, only how far it is changes. */
  const say = (text = "", far = "") => {
    if (text !== null) status.textContent = text;
    count.textContent = far;
  };
  const active = () => box.getRootNode().activeElement;

  // --- Files ---

  const chips = new WeakMap(); // The same one each time, so that what is open in it stays open.
  const chipOf = (file) =>
    make(
      "div",
      { class: "compose-file" },
      file.show && make("img", { src: file.show, alt: file.stills ? "" : file.name }),
      (!file.show || file.stills) &&
        make(
          "span",
          {},
          file.name,
          make("small", {}, file.note ?? sizeOf(file.size)),
          file.heard?.length > 0 && make("details", {}, make("summary", {}, "What was heard"), make("p", {}, file.heard.map(({ at, text }) => `${clock(at)} ${text}`).join("\n"))),
        ),
      make("button", { type: "button", class: "compose-button compose-remove", "aria-label": `Remove ${file.name}`, click: () => remove(file) }, drawing(...CROSS)),
    );
  function draw() {
    if (needed) field.required = !files.length;
    const at = active(),
      inside = list.contains(at);
    for (const file of files) if (!chips.has(file)) chips.set(file, chipOf(file));
    list.replaceChildren(...files.map((file) => chips.get(file)));
    if (inside) (list.contains(at) ? at : field).focus();
  }
  function remove(file) {
    file.coming?.abort();
    files = files.filter((one) => one !== file);
    say();
    draw();
    field.focus();
  }
  /** `how` is { recorded, silent } for a video from here, and `first` what to say before anything else. */
  function add(given, how = {}, first = "") {
    const all = [...given]; // The browser empties its own list.
    if (!all.length) return;
    const room = Math.max(0, COUNT - files.length),
      waiting = all.slice(0, room).map((file) => ({ file, chip: { name: nameOf(file.name), note: "Getting it ready…", coming: new AbortController() } }));
    files.push(...waiting.map(({ chip }) => chip));
    say("Adding…");
    draw();
    coming = coming.then(async () => {
      let problem = all.length > room ? `You can add up to ${COUNT} files to one message` : "";
      for (const { file, chip } of waiting) {
        const { signal } = chip.coming;
        if (signal.aborted) continue;
        try {
          const ready = await prepare(file, { ...how, signal, say: (...more) => signal.aborted || say(...more) });
          if (signal.aborted) continue;
          if (files.reduce((sum, one) => sum + (one.size ?? 0), ready.size) > TOGETHER) throw new Error(`${ready.name} doesn't fit. The files of one message can have ${sizeOf(TOGETHER)} together`);
          files = files.map((one) => (one === chip ? ready : one));
          problem ||= ready.after ?? "";
        } catch (error) {
          if (signal.aborted) continue;
          console.warn("A file wasn't added:", error);
          files = files.filter((one) => one !== chip);
          problem = failed = error.message;
        }
        draw();
      }
      say([first, problem].filter(Boolean).join(". "));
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

  const outside = (event) => event.composedPath().some((one) => one === choices || one === film) || choose(false);
  function choose(yes) {
    if (!yes && choices.contains(active())) film.focus();
    choices.hidden = !yes;
    if (canShare) film.setAttribute("aria-expanded", yes);
    if (yes) {
      document.addEventListener("pointerdown", outside);
      choices.firstChild.focus();
    } else document.removeEventListener("pointerdown", outside);
  }
  choices.addEventListener("keydown", (event) => event.key === "Escape" && choose(false));
  if (canShare) film.setAttribute("aria-expanded", "false");
  const showRecording = (yes) => {
    film.classList.toggle("compose-on", yes);
    film.setAttribute("aria-label", yes ? "Stop recording" : "Record a video");
    film.title = yes ? "Stop recording" : "Record a video";
    film.replaceChildren(drawing(...(yes ? SQUARE : CAMERA)));
    live.hidden = !yes;
    speak.disabled = yes; // On a phone, only one of the two gets the microphone.
    speak.title = yes ? "Stop recording to speak here" : "Speak";
  };
  async function start(what) {
    if (starting || recording) return;
    choose(false);
    listening?.cancel();
    if (files.length >= COUNT) return say(`You can add up to ${COUNT} files to one message`);
    starting = true;
    film.setAttribute("aria-busy", "true");
    say("Starting…");
    const about = what === "screen" ? "Recording the screen" : "Recording with the camera";
    let near = false;
    try {
      recording = await record(what, {
        most: VIDEO,
        passed(seconds) {
          count.textContent = `${clock(seconds)} of ${clock(SECONDS)}`;
          if (near || seconds < SECONDS - 30) return;
          near = true;
          status.textContent = `${about}. 30 seconds left`;
        },
        ended({ file, silent, full, problem }) {
          recording = null;
          live.srcObject = null;
          showRecording(false);
          if (problem) return say((failed = problem));
          add([file], { recorded: true, silent }, full ? "The recording stopped because it can't be longer" : "");
        },
      });
      live.srcObject = recording.stream;
      showRecording(true);
      say(`${about}${recording.silent ? ", without sound, because no microphone is allowed or connected" : ""}. Press “Stop recording” when you are done`);
    } catch (error) {
      console.warn("Recording:", error.cause ?? error);
      say(error.message);
    }
    starting = false;
    film.removeAttribute("aria-busy");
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
  send.before(pick, plus, count, status, film, speak);
  return {
    say,
    /** Ends the speech and a recording, and waits for files that are still coming. Gives them, as the server wants them. When one of those can't be added, nothing should go without it, so this fails. */
    async take() {
      failed = null;
      await recording?.stop();
      listening?.cancel();
      await coming;
      if (failed) throw new Error(`${failed}. Nothing was sent yet`);
      return files.map(({ name, type, data, seconds, small, stills, heard, recorded }) => ({ name, type, data, ...(stills && { seconds, small, stills, heard, recorded }) }));
    },
    /** The files with all that the box shows of them, for keep() and put(). */
    get held() {
      return files.filter((file) => !file.coming);
    },
    /** Shows files that were kept. */
    put(kept) {
      files = [...kept.map((file) => ({ size: file.data.length * 0.75, ...file })), ...files];
      draw();
    },
    /** Whether there is something besides text, which has to go first. */
    get holds() {
      return files.length > 0 || recording !== null;
    },
    quiet: () => listening?.cancel(),
    clear() {
      for (const file of files) file.coming?.abort();
      files = [];
      choose(false);
      say();
      draw();
    },
  };
}
/** What a message says that has only files. */
export const ONLY_FILES = "Use the attached files.";
