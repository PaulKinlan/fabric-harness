// The preview, and how wide things are.
import { make } from "../../core/edge/ui.js";

const $ = (id) => document.getElementById(id);

/**
 * The app in a frame, with its real data, and with what its owner saved and hasn't published. It is at the same address as this page, so a script in it that never ends stops this page too. A page that
 * stops can't tidy up behind it. So when the note that a preview is open is still there, the next one waits until someone wants it.
 */
export function makePreview(place) {
  const RUNNING = "selvedgePreviewRuns",
    WANTED = "selvedgePreview";
  let frame = null,
    started = false;
  const isOpen = () => !document.body.classList.contains("no-preview");
  const stop = () => {
    if (frame) {
      localStorage.removeItem(RUNNING);
      document.cookie = "selvedge-edits=; Path=/; Max-Age=0";
    }
    frame?.remove();
    frame = null;
  };
  function run() {
    $("paused").hidden = true;
    localStorage.setItem(RUNNING, "yes");
    document.cookie = "selvedge-edits=1; Path=/; SameSite=Lax"; // So the app comes with what isn't published (serve.js).
    // It may do what a page does, except take this page's place.
    frame = make("iframe", { title: "The app", src: address(), sandbox: "allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads" });
    frame.addEventListener("load", () => {
      try {
        const { pathname, search } = frame.contentWindow.location;
        if (frame.contentWindow.location.protocol.startsWith("http")) $("address").value = $("open").href = pathname + search;
      } catch {
        // It went to another site.
      }
    });
    place.append(frame);
  }
  const address = () => {
    const to = new URL($("address").value, location.origin);
    return to.origin === location.origin && !to.pathname.startsWith("/_fabric") ? to.pathname + to.search : "/";
  };
  const reload = () => {
    if (!started || !isOpen() || !$("paused").hidden) return;
    stop();
    run();
  };
  const open = (yes = !isOpen()) => {
    document.body.classList.toggle("no-preview", !yes);
    $("show-preview").setAttribute("aria-pressed", yes);
    localStorage.setItem(WANTED, yes ? "yes" : "no");
    if (!yes) return stop();
    if (started && !frame && $("paused").hidden) run();
  };
  addEventListener("pagehide", stop);
  addEventListener("pageshow", (event) => event.persisted && started && isOpen() && !frame && run());
  $("reload").addEventListener("click", reload);
  $("resume").addEventListener("click", run);
  $("go").addEventListener("submit", (event) => {
    event.preventDefault();
    reload();
  });
  // Off until it starts, and on a phone until someone looks at it.
  const wanted = localStorage.getItem(WANTED) !== "no" && innerWidth > 640,
    stopped = localStorage.getItem(RUNNING) === "yes";
  document.body.classList.toggle("no-preview", !wanted);
  $("show-preview").setAttribute("aria-pressed", wanted);
  return {
    open,
    reload,
    start() {
      started = true;
      $("paused").hidden = !stopped;
      if (isOpen() && !stopped) run();
    },
  };
}

/** The bars between the panes. They move with a pointer, and with the arrow keys. */
export function makeSplits() {
  for (const [id, name, sign] of [
    ["size-files", "files", 1],
    ["size-preview", "preview", -1],
  ]) {
    const bar = $(id),
      key = `selvedgeWidth-${name}`,
      style = document.documentElement.style;
    const set = (width) => {
      const most = $("room").clientWidth - 260,
        to = Math.round(Math.max(130, Math.min(width, most)));
      style.setProperty(`--${name}`, `${to}px`);
      localStorage.setItem(key, to);
    };
    const now = () => $(name).getBoundingClientRect().width;
    if (Number(localStorage.getItem(key))) style.setProperty(`--${name}`, `min(${Number(localStorage.getItem(key))}px, 60%)`);
    bar.addEventListener("pointerdown", (event) => {
      const from = event.clientX,
        width = now(),
        move = ({ clientX }) => set(width + sign * (clientX - from));
      bar.setPointerCapture(event.pointerId);
      bar.addEventListener("pointermove", move);
      bar.addEventListener("lostpointercapture", () => bar.removeEventListener("pointermove", move), { once: true });
    });
    bar.addEventListener("keydown", ({ key: pressed }) => {
      const step = { ArrowLeft: -20, ArrowRight: 20 }[pressed];
      if (step) set(now() + sign * step);
    });
  }
}
