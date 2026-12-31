// The paired agents on the shelf above the chat, and who gets the next message.
import { splitAttached } from "../../core/shared/attached.js";
import { keepLooking, shelfPart } from "../../core/edge/shelf.js";

const PICKED = "selvedgeSendTo";
const ago = (ms) => {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  const [n, unit] = minutes < 60 ? [minutes, "minute"] : minutes < 1440 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / 1440), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
};
async function call(step = "", body) {
  const response = await fetch(`/_fabric/handover${step}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}

let parts;
/** Both parts, which share what the server says. They are made once. */
const partsOf = (tools) => (parts ??= makeParts(tools));
function makeParts({ make, link, say, ask, refresh, shared, instead }) {
  let agents = [],
    others = 0, // Agents that this person has paired, but not with this app.
    requests = [],
    pairingUntil = 0,
    known = null, // The ids of the agents that were here before.
    drawn;
  const pair = async () => {
    await instead().open();
    pairingUntil = Date.now() + 10 * 60_000;
    await look();
  };
  const pairs = link("Pair an agent", pair),
    line = shelfPart(pairs),
    list = make("div", { class: "handed", role: "log", "aria-label": "Handed over" }),
    picks = make("select", { change: () => ((localStorage[PICKED] = picks.value), tell()) }),
    to = make("label", { class: "to" }, "Send to", picks),
    below = make("div", {}, list, to);
  const dot = (state) => make("span", { class: `dot ${state}` });
  const picked = () => agents.find(({ id }) => id === picks.value);
  const tell = () => (to.title = picked() ? `${picked().name} gets what you send` : "The agent in this page gets what you send");
  const doingNow = ({ state, used }) => (state === "waiting" ? "waiting for work" : state === "working" ? "at work" : used === null ? "hasn't been here yet" : `last here ${ago(used)}`);

  async function disconnect({ id, name, every }) {
    await ask({
      title: `Disconnect ${name}?`,
      text: `It can't change ${every ? "any of your apps" : "this app"} any more. What it did stays.`,
      buttons: [{ label: "Disconnect", value: "yes", primary: true, act: async () => (await call("/disconnect", { agent: id }), true) }],
    });
    await look();
  }
  const wakes = ({ name }) => `Requests wait for you, ${name}, in my Selvedge app at ${location.origin}/. With the token that you have for it, call the tool wait_for_request at ${location.origin}/_fabric/mcp, do what comes, end it with finish_request, and wait again, until I tell you to stop.`;
  function requestOf(one) {
    const agent = agents.find(({ id }) => id === one.agent),
      acts = [],
      { text, files } = splitAttached(one.text),
      gone = (label) => link(label, async () => (await call("/remove", { id: one.id }), await look()));
    let how;
    if (one.finished !== null) {
      how = `${one.name} finished ${ago(one.finished)}`;
      acts.push(
        link("Show the app as it is now", () => refresh(`${one.name} finished.`)),
        gone("Clear"),
      );
    } else if (one.started !== null) {
      how = `${one.name} started ${ago(one.started)}`;
      acts.push(gone("Take it back"));
    } else {
      how = !agent ? `${one.name} isn't paired any more` : agent.state === "away" ? `Waits until ${one.name} asks for work. It hears this only while it runs in your terminal` : `Waits for ${one.name}`;
      if (agent?.state === "away") acts.push(link("Copy a prompt that wakes it", async () => (await navigator.clipboard.writeText(wakes(one)), say(`Copied. Paste it into ${one.name}`))));
      acts.push(gone("Take it back"));
    }
    return make("div", {}, make("p", { class: "asked" }, text, files.length > 0 && make("span", { class: "faint" }, `\nWith ${files.map(({ name }) => name).join(", ")}`)), make("p", { class: "faint" }, dot(one.finished === null && agent ? agent.state : "waiting"), how), one.answer && make("p", { class: "answer" }, one.answer), make("div", { class: "acts" }, acts));
  }

  function draw() {
    const now = JSON.stringify([others, agents.map((one) => [one.id, doingNow(one)]), requests.map((one) => [one.id, one.started && ago(one.started), one.finished && ago(one.finished)]), pairingUntil > Date.now()]);
    if (now === drawn) return; // So that nobody loses their place.
    drawn = now;
    const [first] = [...agents].sort((a, b) => (a.state === "away") - (b.state === "away")),
      waits = pairingUntil > Date.now();
    pairs.textContent = agents.length ? "Pair another" : others ? "Use one here" : "Pair an agent";
    line.show(
      waits ? [dot("away"), "Waiting for the agent to pair…"] : first ? [dot(first.state), first.name, make("span", { class: "faint" }, agents.length > 1 ? ` and ${agents.length - 1} more` : `, ${doingNow(first)}`)] : [make("span", { class: "faint" }, others ? `You have ${others === 1 ? "an agent" : `${others} agents`}, but not here yet` : "No agent is paired yet")],
      agents.length
        ? agents.map((agent) =>
            make(
              "div",
              { class: "item beside" },
              make("p", {}, dot(agent.state), agent.name, make("span", { class: "faint" }, `, ${doingNow(agent)}${agent.every ? ". Paired with all your apps" : ""}`)),
              link("Disconnect", () => disconnect(agent)),
            ),
          )
        : null,
    );
    const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.replaceChildren(...requests.map(requestOf));
    if (atEnd) list.scrollTop = list.scrollHeight;
    // A pairing made in its own window is stored on the main site, so it can't be remembered here. With one agent, or one that was
    // used lately, that agent gets what is sent, unless the person chose otherwise in this app.
    const known = (id) => (id === "page" || agents.some((one) => one.id === id) ? id : null),
      recent = agents.filter((one) => one.used !== null).sort((a, b) => a.used - b.used)[0],
      wanted = known(picks.value) ?? known(localStorage[PICKED]) ?? (agents.length === 1 ? agents[0].id : recent ? recent.id : "page");
    // Two agents can have the same name. Then each says what it can change, so that they can be told apart.
    const names = new Map();
    for (const agent of agents) names.set(agent.name, (names.get(agent.name) ?? 0) + 1);
    picks.replaceChildren(
      make("option", { value: "page" }, "The agent in this page"),
      ...agents.map((agent) => {
        const what = [agent.name, ...(names.get(agent.name) > 1 ? [agent.every ? "all your apps" : "this app only"] : []), ...(agent.state === "away" ? [] : [doingNow(agent)])];
        return make("option", { value: agent.id }, what.join(", "));
      }),
    );
    picks.value = wanted;
    to.hidden = !agents.length;
    tell();
  }
  const look = keepLooking(
    async () => {
      ({ agents, others, requests } = await call());
      const added = known && agents.filter(({ id }) => !known.has(id));
      known = new Set(agents.map(({ id }) => id));
      if (added?.length) {
        pairingUntil = 0;
        picks.value = "";
        localStorage[PICKED] = added[0].id;
        say(`${added[0].name} can work here now`);
      }
      draw();
    },
    () => (pairingUntil > Date.now() || requests.some((one) => one.finished === null) ? 3000 : 15_000),
  );
  const give = async (agent, text) => {
    await call("", { agent, text });
    await look();
    list.scrollTop = list.scrollHeight;
  };
  shared.take = (text) => picked() && give(picks.value, text);
  shared.hand = async (text) => {
    if (!agents.length) return pair();
    const to =
      agents.length === 1
        ? agents[0].id
        : await ask({ title: "Which agent?", text: "It gets this as a request.", buttons: agents.map((agent) => ({ label: `${agent.name}, ${doingNow(agent)}`, value: agent.id })) });
    if (to) await give(to, text);
  };
  return { line: line.element, below };
}

export default [
  { home: true, for: "owner", in: "shelf", place: 10, show: (tools) => partsOf(tools).line },
  { home: true, for: "owner", in: "send", place: 10, show: (tools) => partsOf(tools).below },
];
