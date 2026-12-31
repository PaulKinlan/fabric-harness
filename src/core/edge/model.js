// The connection to a model. The person's own account goes through the router, which keeps the key. The site's own goes through /_fabric/api/model.
// The agent gets one allowance, and each app that asks gets another, smaller one, after a yes.
const AGENT = { requests: 300, budget: 3 },
  APP = { requests: 20, budget: 0.25 };
/** The last thing the person asked for. */
const wishIn = (messages) => String(messages.findLast((one) => one.role === "user")?.content ?? "");

/** `files` puts attached files into the messages (attached.js). `instead` gives another way to get the work done than a model in this page, { label, hint, text, address(wish) }, or nothing. `leave` goes to its address. */
export function makeModel({ router, files, siteModel, dialog, changed, instead, leave }) {
  let kind = localStorage.selvedgeModel === "site" && siteModel ? "site" : localStorage.selvedgeModel === "own" ? "own" : null,
    ai = null,
    connecting = null,
    usedUp = null; // What the site said when its free questions ran out.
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
  /** `wish` is what the person asked for. It goes along when an agent of their own does it instead. An app that asks has no use for such an agent. */
  async function choose({ who = "agent", wish = "" } = {}) {
    const own = connect().catch(() => null), // Asked for early, so that the click can open the window at once.
      site = siteModel && !usedUp,
      other = who === "agent" ? instead() : null;
    let to;
    const picked = await dialog({
      title: usedUp ? "The free questions are used up" : other ? "Bring your own agent" : "Connect a model",
      // With another way offered, each choice says what it needs under its name, so the text only says what they have in common.
      text: other ? other.text : usedUp ? `${usedUp} It starts again at midnight UTC.` : "The agent needs a model to think with. Your key stays with the router, and this app never sees it.",
      buttons: [
        ...(other ? [{ label: other.label, hint: other.hint, value: "other", primary: true, act: async () => (to = await other.address(wish)) }] : []),
        ...(site ? [{ label: "Start on this site's account", hint: "Free to try, with a small limit each day", value: "site", primary: !other }] : []),
        { label: "Connect a model account", hint: "Your own key, such as DeepSeek or OpenRouter", value: "own", primary: !site && !other, act: async () => (await own) && ai.choose() },
      ],
      note: [
        ...(site ? [] : ["A model account needs a provider, such as DeepSeek or OpenRouter. Your key stays with the router, and this app never sees it."]),
        usedUp ? "The site's free questions start again at midnight UTC." : "",
        `The agent can spend up to $${AGENT.budget} before it asks again.`,
      ]
        .filter(Boolean)
        .join(" "),
    });
    if (!picked) return ready();
    if (picked === "other") {
      leave(to);
      // The page is going to the pairing. A note about it would stay in the chat after the person comes back.
      throw Object.assign(new Error("Your own agent takes it from here"), { silent: true });
    }
    kind = picked;
    localStorage.selvedgeModel = kind;
    lent.agent = lent.app = null;
    changed();
    return ready();
  }

  async function lendTo(who, wish) {
    if (lent[who]) return lent[who];
    if (kind === "own") await connect();
    if (!ready() && !(await choose({ who, wish }))) throw new Error(usedUp ?? "No model is connected");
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
    const line = limits[who].then(() => lendTo(who, wishIn(body.messages)));
    limits[who] = line.catch(() => {});
    const allowance = await line;
    if (allowance.left-- <= 0) {
      lent[who] = null;
      throw new Error("The allowance is used up. Ask again to allow more");
    }
    let heard = false;
    const hear = (chunk) => ((heard = true), part(chunk)),
      attached = who === "agent" && files.has(body.messages);
    if (!attached) return send(who, body, body.messages, allowance, { part, signal });
    try {
      return await send(who, body, await files.put(body.messages), allowance, { part: hear, signal });
    } catch (error) {
      // Some models take only text, and refuse the whole question when it has a picture.
      if (heard || signal?.aborted || error.status === 429 || ["no-grant", "closed"].includes(error.code)) throw error;
      return send(who, body, await files.put(body.messages, { pictures: false }), allowance, { part, signal });
    }
  }
  async function send(who, body, messages, allowance, { part, signal }) {
    const question = {
      messages,
      ...(who === "agent" && body.tools?.length && { tools: body.tools, tool_choice: "auto" }),
      stream: true,
      stream_options: { include_usage: true },
    };
    if (!allowance.port)
      try {
        return await askSite(question, { part, signal });
      } catch (error) {
        if (error.status !== 429) throw error;
        usedUp = error.message;
        kind = lent.agent = lent.app = null;
        changed();
        return ask(who, body, { part, signal });
      }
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
      throw Object.assign(new Error(error ?? `The model answered ${response.status}`), { status: response.status });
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
