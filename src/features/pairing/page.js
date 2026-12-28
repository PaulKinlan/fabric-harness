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
const minutes = "It works once, for ten minutes.";

try {
  const { user, agent, app, one } = (await call(`asking?${new URLSearchParams([...query].filter(([name]) => name === "agent" || name === "app"))}`)) ?? {};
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

  $("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("problem").textContent = "";
    $("go").disabled = true;
    const only = $("form").reach.value === "app" ? app.id : null;
    try {
      if (agent) {
        const { code } = await call("approve", { id, app: only });
        show(`Now give this code to “${agent}”. It isn't paired until you do.`, code, minutes);
      } else {
        const { code } = await call("code", { app: only });
        show(
          "Paste this into your agent:",
          `Pair with my Selvedge ${only ? `app “${app.title}”` : "account"}. Send a POST to ${location.origin}/_fabric/agents/claim with the JSON { "code": "${code}", "name": "<your name>" }. Keep the token that it gives you secret. Then read ${location.origin}/_fabric to see what you can do.`,
          `${minutes} Whoever has the code can act for you, so give it only to your agent.`,
        );
      }
    } catch (error) {
      $("problem").textContent = error.message;
      $("go").disabled = false;
    }
  });
} catch (error) {
  $("problem").textContent = error.message;
}
$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("text").textContent);
    $("copy").textContent = "Copied";
  } catch {
    getSelection().selectAllChildren($("text"));
  }
});
