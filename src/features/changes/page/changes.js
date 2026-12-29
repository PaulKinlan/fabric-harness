// A model wrote what this page shows, so all of it goes in as text.
import { ask } from "../../../core/edge/ui.js";
import { makeChange } from "../change.js";

const $ = (id) => document.querySelector(`#${id}`);
async function call(path, body) {
  const response = await fetch(`/api/changes${path}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}

const show = makeChange({
  call,
  dialog: (given) => ask(document.body, given),
  async after(said) {
    await load();
    document.dispatchEvent(new Event("selvedge-waiting"));
    $("said").textContent = said;
  },
});

let shown, timer;
async function load() {
  clearTimeout(timer);
  const { problem, changes } = await call("");
  $("setup").hidden = !problem;
  $("missing").textContent = problem ? `${problem}.` : "";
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
// A phone stops the timer while the page is out of sight.
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && load().catch(() => {}));
