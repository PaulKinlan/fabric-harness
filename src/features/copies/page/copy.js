// Someone comes here from an app on a site of its own, which has no room for a copy.
const from = new URLSearchParams(location.search).get("from") ?? "",
  go = document.querySelector("#go"),
  problem = document.querySelector("#problem");
document.querySelector("#from").textContent = URL.canParse(from) ? new URL(from).host : "an address that is missing";
go.addEventListener("click", async () => {
  go.disabled = true;
  problem.textContent = "";
  try {
    const response = await fetch("/_fabric/copy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from }) }),
      answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    location.replace(answer.enter);
  } catch (error) {
    problem.textContent = error.message;
    go.disabled = false;
  }
});
