import { compose, withAttached } from "/_fabric/lib/compose.js";

const form = document.querySelector("#start"),
  wish = document.querySelector("#wish"),
  problem = document.querySelector("#problem"),
  make = form.querySelector("button"),
  box = compose(form.querySelector(".box"), wish); // Adds the buttons for files and speech.

wish.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  form.requestSubmit();
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  problem.textContent = "";
  make.disabled = true;
  try {
    const files = await box.take(),
      text = wish.value.trim() || "Make an app from the attached files.";
    const response = await fetch("/_fabric/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attached: files }) }),
      { enter, attached, error } = await response.json();
    if (error) throw new Error(error);
    // After the #, so that what someone asks for isn't sent to the server.
    location.assign(`${enter}#selvedge-ask=${encodeURIComponent(withAttached(text, attached))}`);
  } catch (error) {
    problem.textContent = error.message;
    make.disabled = false;
  }
});
addEventListener("pageshow", () => (make.disabled = false));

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
