const $ = (id) => document.querySelector(`#${id}`),
  query = new URLSearchParams(location.search),
  id = query.get("agent"),
  more = new URLSearchParams(location.hash.slice(1)),
  beside = window.name === "selvedge-pair"; // The small window that an app's chat opens.

async function call(step, body) {
  const response = await fetch(`/_fabric/agents${step && `/${step}`}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (response.status === 401) return location.replace(`${answer.signIn}?back=${encodeURIComponent(location.pathname + location.search)}${location.hash}`);
  if (!response.ok) throw new Error(answer.error);
  return answer;
}
/** What the agent does once it can: what someone asked for already, or wait for what they ask. */
const start = (wish) => {
  const wait = "wait for what I ask in the app's chat: call the tool wait_for_request, do what comes, end it with finish_request, and wait again, until I tell you to stop.";
  if (wish) return `Then do this: ${wish}${more.has("wait") ? ` After that, ${wait}` : ""}`;
  return `Then ${more.has("wait") ? wait : "ask me what I want to change."}`;
};
/** The agents that someone has already. One tap lets one change this app too, with the token that it has. */
function offer(have, app) {
  const home = app.id === "home",
    what = home ? "the homepage" : `“${app.title}”`;
  $("reach").textContent = have.every((one) => one.can)
    ? `Agents above can already change ${home ? "the homepage" : what}. Pairing another makes a second one, which the chat lists beside them.`
    : `One that you let in here can change ${home ? "the homepage for everyone" : what}, and publish without asking you. It keeps what it can do now.`;
  $("agents").replaceChildren(
    ...have.map(({ id, name, can }) => {
      const row = document.createElement("li"),
        label = document.createElement("span");
      label.textContent = name;
      row.append(label);
      if (can) return row.append(`Can change ${what} already`), row;
      const use = document.createElement("button");
      use.textContent = "Use this one";
      use.setAttribute("aria-label", `Use ${name} for ${what}`);
      use.addEventListener("click", async () => {
        $("problem").textContent = "";
        use.disabled = true;
        try {
          await call("also", { id, app: app.id });
        } catch (error) {
          use.disabled = false;
          return void ($("problem").textContent = error.message);
        }
        $("have").hidden = $("why").hidden = true;
        $("state").className = "paired";
        $("state").textContent = `“${name}” can change ${what} now.`;
        show(
          "Tell it to start, by pasting this into it:",
          `You can also change ${home ? "the homepage of my Selvedge site" : `my Selvedge app “${app.title}”`} now, with the token that you have from me. Its tools are at ${app.url}/_fabric/mcp${home ? ", with \"home\" as the app" : ""}, and you may send the token there. Read ${app.url}/_fabric first. ${start($("form").wish.value.trim())}`,
          "",
          true,
        );
        $("close").hidden = !beside;
      });
      row.append(use);
      return row;
    }),
  );
  $("have").hidden = false;
}
const show = (next, text, note, open = Boolean(id)) => {
  $("form").hidden = true;
  $("next").textContent = next;
  $("text").textContent = text;
  $("note").textContent = note;
  $("copy").textContent = id ? "Copy the code" : "Copy the prompt";
  for (const link of document.querySelectorAll("[data-app]")) {
    link.hidden = open; // An agent that has asked, or has a token, is open already. A new one wouldn't have that.
    link.dataset.app += encodeURIComponent(text);
    link.href += encodeURIComponent(text);
  }
  $("done").hidden = false;
  $("copy").focus();
};
let ticking;
/** Counts down for `left` milliseconds, and then puts `over` in place of what has run out. `last` is asked once more before that. */
function countDown(what, left, over, last) {
  const end = Date.now() + left,
    time = $("left").querySelector("time");
  const tick = async () => {
    const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000)),
      [m, s] = [Math.floor(seconds / 60), seconds % 60];
    time.dateTime = `PT${m}M${s}S`;
    time.textContent = `${m}:${String(s).padStart(2, "0")}`;
    if (seconds) return;
    clearInterval(ticking);
    if (await last?.()) return;
    $("form").hidden = $("done").hidden = $("left").hidden = true;
    $("text").textContent = $("state").textContent = "";
    $("problem").textContent = over;
    $("again").hidden = Boolean(id); // An agent that asked has to ask again itself.
  };
  clearInterval(ticking);
  $("left").querySelector("span").textContent = `${what} runs out in`;
  $("left").hidden = false;
  ticking = setInterval(tick, 1000);
  tick();
}
/** Waits for the agent to use the code, and says so. `made` is the pairing's id, `app` the app that the person came from, if any, and `every` whether the agent can change all of their apps. */
function wait(made, left, app, name, every) {
  let done = false,
    looking;
  const look = async () => {
    if (done) return true;
    const paired = await call("").then((all) => all?.find((one) => one.id === made)).catch(() => {}); // Offline. The next look may work.
    if (!paired || done) return done;
    done = true;
    clearInterval(looking);
    clearInterval(ticking);
    $("done").hidden = $("left").hidden = $("why").hidden = true;
    $("text").textContent = $("problem").textContent = "";
    document.title = `Paired with ${paired.name} · Selvedge`;
    document.querySelector("h1").textContent = "Paired";
    $("state").className = "paired";
    const where = !every && app ? `“${app.title}”` : "all your apps";
    $("state").textContent = `“${paired.name}” is paired, and can change ${where} now.`;
    // Back to the app that sent them here, also when the agent can change all of them.
    $("open").hidden = !app;
    if (app) $("open").href = `${app.url}/`;
    $("after").hidden = beside;
    $("close").hidden = !beside;
    return true;
  };
  $("state").className = "waiting";
  $("state").textContent = `Waiting for ${name ? `“${name}”` : "your agent"} to use the code…`;
  looking = setInterval(async () => done || document.hidden || look(), 3000);
  document.addEventListener("visibilitychange", () => document.hidden || look());
  const last = async () => {
    if (await look()) return true;
    clearInterval(looking);
    done = true;
    return false;
  };
  countDown("The code", left, name ? "The code has run out. Ask your agent for a new link." : "The code has run out.", last);
}

try {
  const { user, agent, app, one, left, have } = (await call(`asking?${new URLSearchParams([...query].filter(([name]) => name === "agent" || name === "app"))}`)) ?? {};
  if (!user) await new Promise(() => {}); // On the way to signing in.
  const mine = Boolean(app?.title);
  $("why").textContent = agent
    ? `“${agent}” asks to act for you, ${user.name}. Go on only if you asked it to just now.`
    : `This lets an agent, such as Claude Code or Codex, act for you, ${user.name}.`;
  $("one").hidden = !app;
  $("every").hidden = one; // Here, there is only the one app.
  $("one").querySelector("span").textContent = mine ? `Only “${app.title}”` : "Only this app, which isn't saved in your account";
  $("one").querySelector("input").disabled = !mine;
  const say = () => ($("can").textContent = $("form").reach.value === "app" && app.id === "home" ? "It can change the homepage for everyone, and publish without asking you. It can't change Selvedge's server code. You can undo each step, and disconnect it at any time." : usual),
    usual = $("can").textContent;
  $("form").addEventListener("change", say);
  // Nothing is chosen for someone when an agent asked about an app that isn't theirs.
  if (mine) $("form").reach.value = "app";
  else if (!app) $("form").reach.value = "all";
  for (const input of $("form").reach) input.required = true;
  say();
  $("go").textContent = agent ? "Approve" : "Make a code";
  $("wish").hidden = Boolean(agent);
  $("form").wish.value = more.get("wish") ?? "";
  $("form").hidden = false;
  if (mine && have.length) offer(have, app);
  if (agent) countDown("This request", left, "This request has run out. Ask your agent for a new link.");

  $("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("problem").textContent = "";
    $("go").disabled = true;
    const only = $("form").reach.value === "app" ? app.id : null,
      wish = $("form").wish.value.trim();
    $("have").hidden = true;
    try {
      if (agent) {
        const { code, left } = await call("approve", { id, app: only });
        show(`Now give this code to “${agent}”. It isn't paired until you do.`, code, "It works once.");
        wait(id, left, app, agent, !only);
      } else {
        const { id: made, code, left } = await call("code", { app: only, here: app?.id ?? null, title: wish });
        show(
          "Paste this into your agent:",
          `Pair with ${only === "home" ? "the homepage of my Selvedge site" : only ? `my Selvedge app “${app.title}”` : "my Selvedge account"}. Send a POST to ${location.origin}/_fabric/agents/claim with the JSON { "code": "${code}", "name": "<your name>" }. Keep the token that it gives you secret. Then read ${only ? app.url : location.origin}/_fabric, and work on ${only === "home" ? "the homepage" : only ? "the app" : "my apps"} in the ways it gives. ${start(wish)}`,
          `It works once. Whoever has the code can act for you, so give it only to your agent.`,
        );
        wait(made, left, app, undefined, !only);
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
$("close").addEventListener("click", () => close());
async function copy() {
  try {
    await navigator.clipboard.writeText($("text").textContent);
    $("copy").textContent = "Copied";
  } catch {
    getSelection().selectAllChildren($("text"));
  }
}
$("copy").addEventListener("click", copy);
// Tries the app on this computer. A page isn't told when there is none, so when it still has the focus after a moment, the website opens.
for (const link of document.querySelectorAll("[data-app]"))
  link.addEventListener("click", (event) => {
    copy();
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const left = new AbortController(),
      go = () => left.abort();
    addEventListener("blur", go, { signal: left.signal });
    document.addEventListener("visibilitychange", go, { signal: left.signal });
    setTimeout(() => {
      if (!left.signal.aborted) open(link.href, "_blank", "noopener,noreferrer");
      go();
    }, 1200);
    location.assign(link.dataset.app);
  });
