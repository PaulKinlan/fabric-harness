import { compose, withAttached } from "/_fabric/lib/compose.js";

const form = document.querySelector("#start"),
  wish = document.querySelector("#wish"),
  problem = document.querySelector("#problem"),
  make = form.querySelector("button"),
  box = compose(form.querySelector(".box"), wish); // Adds the buttons for files and speech.

// Signing in sends the page away. On the way back it has what was typed and attached: in this browser's session, or, for a copy of this
// page (another address, with a session of its own), in the # that the sign-in page passes on.
const hash = new URLSearchParams(location.hash.slice(1)).get("wish");
let saved = null;
try {
  saved = JSON.parse(sessionStorage.getItem("selvedge-wish") || "null");
} catch {
  // Something else was kept there, by an older page or another script.
}
let restored = null;
if (saved?.flow === "start") {
  sessionStorage.removeItem("selvedge-wish");
  restored = saved;
} else if (hash) restored = { text: hash, files: [] };
const kept = restored?.files ?? [],
  again = Boolean(restored && (restored.text || kept.length));
if (restored?.text && !wish.value) wish.value = restored.text;

const remember = (flow, text, files) => {
  try {
    sessionStorage.setItem("selvedge-wish", JSON.stringify({ flow, text, files }));
  } catch (error) {
    console.warn("No room to keep the message:", error.message); // The # still carries the words.
  }
};

wish.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  form.requestSubmit();
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  problem.textContent = "";
  make.disabled = true;
  make.textContent = "Making it…";
  make.setAttribute("aria-busy", "true");
  try {
    const files = [...kept, ...(await box.take())],
      text = wish.value.trim() || "Make an app from the attached files.";
    const response = await fetch("/_fabric/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attached: files }) }),
      answer = await response.json().catch(() => ({})),
      { enter, attached, error, signIn, requestAccess } = answer;
    if (signIn) {
      remember("start", wish.value, files);
      return location.assign(`${signIn}#${new URLSearchParams({ wish: wish.value })}`);
    }
    if (requestAccess) return location.assign(requestAccess);
    if (!response.ok) throw new Error(error ?? `The server answered ${response.status}`);
    if (error) throw new Error(error);
    // After the #, so that what someone asks for isn't sent to the server.
    location.assign(`${enter}#selvedge-ask=${encodeURIComponent(withAttached(text, attached))}`);
  } catch (error) {
    problem.textContent = error.message;
    make.disabled = false;
    make.textContent = "Make it";
    make.removeAttribute("aria-busy");
  }
});
addEventListener("pageshow", () => {
  make.disabled = false;
  make.textContent = "Make it";
  make.removeAttribute("aria-busy");
});
// Back from signing in, it makes the app with what was typed, without being asked again.
if (again) form.requestSubmit();

// The commit this site is running, which the homepage's own history knows. A copy has its own repository, so it gets its own.
const version = document.querySelector("#version");
fetch("/_fabric/history/data")
  .then((response) => (response.ok ? response.json() : null))
  .then((about) => {
    const commit = about?.live;
    if (!version || !commit) return;
    version.textContent = commit.slice(0, 7);
    version.title = `Commit ${commit}`;
  })
  .catch(() => {}); // Without it the page works as it always did, with no commit shown.
