const form = document.querySelector("#start"),
  wish = document.querySelector("#wish"),
  problem = document.querySelector("#problem");

wish.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  form.requestSubmit();
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const { wish: text } = Object.fromEntries(new FormData(form)),
    button = form.querySelector("button");
  problem.textContent = "";
  button.disabled = true;
  try {
    const response = await fetch("/_fabric/start", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
      { enter, error } = await response.json();
    if (error) throw new Error(error);
    // After the #, so that what someone asks for isn't sent to the server.
    location.assign(`${enter}#selvedge-ask=${encodeURIComponent(text)}`);
  } catch (error) {
    problem.textContent = error.message;
    button.disabled = false;
  }
});
addEventListener("pageshow", () => (form.querySelector("button").disabled = false));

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
