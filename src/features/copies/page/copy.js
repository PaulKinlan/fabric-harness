// Someone comes here from an app on a site of its own, which has no room for a copy, or from an app on this site, after signing in.
const params = new URLSearchParams(location.search),
  from = params.get("from") ?? "",
  app = params.get("app") ?? "",
  go = document.querySelector("#go"),
  problem = document.querySelector("#problem");
document.querySelector("#from").textContent = app ? `${app}.${location.host}` : URL.canParse(from) ? new URL(from).host : "an address that is missing";
go.addEventListener("click", async () => {
  go.disabled = true;
  problem.textContent = "";
  try {
    const response = await fetch("/_fabric/copy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(app ? { app } : { from }) }),
      answer = await response.json();
    if (answer.signIn) return location.assign(answer.signIn);
    if (answer.requestAccess) return location.assign(answer.requestAccess);
    if (!response.ok) throw new Error(answer.error);
    location.replace(answer.enter);
  } catch (error) {
    problem.textContent = error.message;
    go.disabled = false;
  }
});
