const $ = (id) => document.querySelector(`#${id}`),
  query = new URLSearchParams(location.search),
  id = query.get("agent");

async function call(step, body) {
  const response = await fetch(`/_fabric/agents/${step}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (response.status === 401) return location.replace(`${answer.signIn}?back=${encodeURIComponent(location.pathname + location.search)}`);
  if (!response.ok) throw new Error(answer.error);
  return answer;
}
const show = (next, text, note) => {
  $("form").hidden = true;
  $("next").textContent = next;
  $("text").textContent = text;
  $("note").textContent = note;
  $("done").hidden = false;
  $("copy").focus();
};
let ticking;
/** Counts down for `left` milliseconds, and then puts `over` in place of what has run out. */
function countDown(what, left, over) {
  const end = Date.now() + left,
    time = $("left").querySelector("time");
  const tick = () => {
    const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000)),
      [m, s] = [Math.floor(seconds / 60), seconds % 60];
    time.dateTime = `PT${m}M${s}S`;
    time.textContent = `${m}:${String(s).padStart(2, "0")}`;
    if (seconds) return;
    clearInterval(ticking);
    $("form").hidden = $("done").hidden = $("left").hidden = true;
    $("text").textContent = "";
    $("problem").textContent = over;
    $("again").hidden = Boolean(id); // An agent that asked has to ask again itself.
  };
  clearInterval(ticking);
  $("left").querySelector("span").textContent = `${what} runs out in`;
  $("left").hidden = false;
  ticking = setInterval(tick, 1000);
  tick();
}

try {
  const { user, agent, app, one, left } = (await call(`asking?${new URLSearchParams([...query].filter(([name]) => name === "agent" || name === "app"))}`)) ?? {};
  if (!user) await new Promise(() => {}); // On the way to signing in.
  const mine = Boolean(app?.title);
  $("why").textContent = agent
    ? `“${agent}” asks to act for you, ${user.name}. Go on only if you asked it to just now.`
    : `This lets an agent, such as Claude Code or Codex, act for you, ${user.name}.`;
  $("one").hidden = !app;
  $("every").hidden = one; // Here, there is only the one app.
  $("one").querySelector("span").textContent = mine ? `Only “${app.title}”` : "Only this app, which isn't saved in your account";
  $("one").querySelector("input").disabled = !mine;
  // Nothing is chosen for someone when an agent asked about an app that isn't theirs.
  if (mine) $("form").reach.value = "app";
  else if (!app) $("form").reach.value = "all";
  for (const input of $("form").reach) input.required = true;
  $("go").textContent = agent ? "Approve" : "Make a code";
  $("form").hidden = false;
  if (agent) countDown("This request", left, "This request has run out. Ask your agent for a new link.");

  $("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("problem").textContent = "";
    $("go").disabled = true;
    const only = $("form").reach.value === "app" ? app.id : null;
    try {
      if (agent) {
        const { code, left } = await call("approve", { id, app: only });
        show(`Now give this code to “${agent}”. It isn't paired until you do.`, code, "It works once.");
        countDown("The code", left, "The code has run out. Ask your agent for a new link.");
      } else {
        const { code, left } = await call("code", { app: only });
        show(
          "Paste this into your agent:",
          `Pair with my Selvedge ${only ? `app “${app.title}”` : "account"}. Send a POST to ${location.origin}/_fabric/agents/claim with the JSON { "code": "${code}", "name": "<your name>" }. Keep the token that it gives you secret. Then read ${location.origin}/_fabric to see what you can do.`,
          `It works once. Whoever has the code can act for you, so give it only to your agent.`,
        );
        countDown("The code", left, "The code has run out.");
      }
    } catch (error) {
      $("problem").textContent = error.message;
      $("go").disabled = false;
    }
  });
} catch (error) {
  $("problem").textContent = error.message;
}
$("again").addEventListener("click", () => location.reload());
$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("text").textContent);
    $("copy").textContent = "Copied";
  } catch {
    getSelection().selectAllChildren($("text"));
  }
});
