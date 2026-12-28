const form = document.querySelector("#start"),
  wish = document.querySelector("#wish"),
  problem = document.querySelector("#problem"),
  yours = document.querySelector("#yours");

wish.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  form.requestSubmit();
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const { wish: text, harness } = Object.fromEntries(new FormData(form)),
    button = form.querySelector("button");
  problem.textContent = "";
  button.disabled = true;
  try {
    const response = await fetch("/api/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ harness }) }),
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

const { user, apps } = await (await fetch("/api/me")).json();
yours.hidden = false;
if (!user) yours.append(Object.assign(document.createElement("a"), { href: "/sign-in", textContent: "Sign in" }));
else {
  const enter = (app) => async (event) => {
    event.preventDefault();
    const response = await fetch("/api/enter", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: app.id }) }),
      { url, error } = await response.json();
    if (error) problem.textContent = error;
    else location.assign(url);
  };
  for (const app of apps) {
    const link = Object.assign(document.createElement("a"), { href: app.url, textContent: app.title });
    link.addEventListener("click", enter(app));
    yours.append(link);
  }
  const out = Object.assign(document.createElement("button"), { textContent: `Sign out ${user.name}` });
  out.addEventListener("click", async () => {
    await fetch("/api/sign-out", { method: "POST" });
    location.reload();
  });
  yours.append(out);
}
