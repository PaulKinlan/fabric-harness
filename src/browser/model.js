// The connection to a model. The person's own account goes through the router, which keeps the key. The site's own goes through /_fabric/api/model.
// The agent gets one allowance, and each app that asks gets another, smaller one, after a yes.
const AGENT = { requests: 300, budget: 3 },
  APP = { requests: 20, budget: 0.25 };
// The router refuses more than this, and gives 600 when nothing is said. Leave it out once
// https://github.com/PaulKinlan/port-authority/pull/39 is live.
const ANSWER = 4000;

export function makeModel({ router, siteModel, dialog, changed }) {
  let kind = localStorage.selvedgeModel === "site" && siteModel ? "site" : localStorage.selvedgeModel === "own" ? "own" : null,
    ai = null,
    connecting = null;
  const lent = { agent: null, app: null };

  const connect = () =>
    (connecting ??= (async () => {
      const { connect, fromPort } = await import(`${router}/router.js`);
      ai = await connect();
      ai.fromPort = fromPort;
      ai.onchange?.(() => changed());
      return ai;
    })().catch((error) => {
      connecting = null;
      throw new Error("The model router didn't answer", { cause: error });
    }));

  const ready = () => kind === "site" || (kind === "own" && Boolean(ai?.ready));
  const name = () => {
    if (kind === "site") return "The site's model";
    if (!ready()) return null;
    const { model } = ai;
    return String((typeof model === "string" ? model : (model?.name ?? model?.id ?? model?.model)) ?? "Your account");
  };

  // The router opens a window, and a browser only allows that during a click. So this waits for one.
  async function choose() {
    const own = connect().catch(() => null); // Asked for early, so that the click can open the window at once.
    const picked = await dialog({
      title: "Connect a model",
      text: "The agent needs a model to think with. Your key stays with the router, and this app never sees it.",
      buttons: [
        { label: "Use my own account", value: "own", primary: true, act: async () => (await own) && ai.choose() },
        ...(siteModel ? [{ label: "Start on this site's account", value: "site", act: () => true }] : []),
      ],
      note: siteModel ? "The site's account has a small limit for each day." : `Your account needs a provider, such as DeepSeek or OpenRouter. The agent can spend up to $${AGENT.budget} before it asks again.`,
    });
    if (!picked) return ready();
    kind = picked;
    localStorage.selvedgeModel = kind;
    lent.agent = lent.app = null;
    changed();
    return ready();
  }

  async function lendTo(who) {
    if (lent[who]) return lent[who];
    if (kind === "own") await connect();
    if (!ready() && !(await choose())) throw new Error("No model is connected");
    const cap = who === "agent" ? AGENT : APP;
    if (who === "app") {
      const yes = await dialog({
        title: "Let this app use your model?",
        text: `It can ask up to ${APP.requests} questions${kind === "own" ? `, for up to $${APP.budget.toFixed(2)} from your account` : ""}. Nothing has been spent yet.`,
        buttons: [
          { label: "Allow", value: "yes", primary: true, act: () => true },
          { label: "Don't allow", value: null, act: () => true },
        ],
      });
      if (!yes) throw new Error("The person didn't let this app use their model");
    }
    let port = null;
    if (kind === "own") {
      port = ai.fromPort(await ai.lend(cap));
      await port.started;
    }
    return (lent[who] = { left: cap.requests, port });
  }

  const limits = { agent: Promise.resolve(), app: Promise.resolve() };
  /** Sends each chunk of the answer to `part`. */
  async function ask(who, body, { part, signal }) {
    // One question to the person at a time.
    const line = limits[who].then(() => lendTo(who));
    limits[who] = line.catch(() => {});
    const allowance = await line;
    if (allowance.left-- <= 0) {
      lent[who] = null;
      throw new Error("The allowance is used up. Ask again to allow more");
    }
    const question = {
      messages: body.messages,
      ...(who === "agent" && body.tools?.length && { tools: body.tools, tool_choice: "auto" }),
      stream: true,
      stream_options: { include_usage: true },
      ...(kind === "own" && { max_completion_tokens: ANSWER }),
    };
    if (!allowance.port) return askSite(question, { part, signal });
    try {
      for await (const chunk of await allowance.port.chat.completions.create(question, { signal })) part(structuredClone(chunk));
    } catch (error) {
      // The port is spent, or the person took it back.
      if (["no-grant", "closed"].includes(error.code)) lent[who] = null;
      throw error;
    }
  }
  async function askSite(question, { part, signal }) {
    const response = await fetch("/_fabric/api/model", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(question), signal });
    if (!response.ok) {
      const { error } = await response.json().catch(() => ({}));
      throw new Error(error ?? `The model answered ${response.status}`);
    }
    let rest = "";
    for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + text).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        const data = line.startsWith("data:") ? line.slice(5).trim() : "";
        if (!data || data === "[DONE]") continue;
        const chunk = JSON.parse(data);
        if (chunk.error) throw new Error(chunk.error.message ?? "The model failed");
        part(chunk.choices ? chunk : { choices: [{ index: 0, delta: { content: chunk.response ?? "" } }], usage: chunk.usage });
      }
    }
  }
  if (kind === "own") connect().then(changed, () => {});
  return { ask, choose, ready, name };
}
