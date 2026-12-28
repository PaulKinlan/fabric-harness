// What the server adds to the main site's first page: the visitor's apps, and the agent. The page itself is an app that anyone can copy
// (templates/home), and this isn't part of a copy. For a visitor, the agent changes nothing here. A request makes a copy, and the agent in
// that takes it up. An admin gets the real agent, and changes the homepage itself.
import { makeChat } from "../../../../templates/common/agent/chat.js";
import css from "./edge.css";
import { make } from "../../../core/edge/ui.js";

const host = document.createElement("selvedge-home"),
  root = host.attachShadow({ mode: "open" }),
  sheet = new CSSStyleSheet();
sheet.replaceSync(css);
root.adoptedStyleSheets = [sheet];

async function post(address, body = {}) {
  const response = await fetch(address, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw new Error(answer.error ?? `The server answered ${response.status}`);
  return answer;
}

// --- The agent ---

const place = make("div");
const hello = {
  role: "assistant",
  content: "I'm the agent behind this page. Tell me what to change, and you get a copy of the page that is yours. I'll make the change there with your own model account, which you connect first. This page stays as it is.",
};
let chat;
function visitorsChat() {
  chat = makeChat(place.attachShadow({ mode: "open" }), { label: "Change this page", onSend: copyAndAsk, onStop() {} });
  chat.open(false);
  chat.show([hello]);
}
async function copyAndAsk(text) {
  const talk = [hello, { role: "user", content: text }];
  chat.show(talk, { busy: true, live: "Making your copy…" });
  try {
    const { enter } = await post("/_fabric/fork");
    // After the #, so that what someone asks for isn't sent to the server.
    location.assign(`${enter}#selvedge-ask=${encodeURIComponent(text)}`);
  } catch (error) {
    chat.show(talk, { note: `The copy wasn't made: ${error.message}` });
  }
}
// Back from the copy, the page may be as it was left.
addEventListener("pageshow", (event) => event.persisted && chat?.show([hello]));

// --- The visitor's apps ---

const problem = make("p", { role: "alert" }),
  yours = make("nav", { "aria-label": "Your apps" });
root.append(yours, problem, place);
document.body.append(host);

const doing = (work) => async (event) => {
  event.preventDefault();
  problem.textContent = "";
  try {
    await work();
  } catch (error) {
    problem.textContent = error.message;
  }
};
const { user, apps, links } = await (await fetch("/api/me")).json();
if (user?.admin) import("/_fabric/agent.js").catch((error) => (problem.textContent = `The agent didn't start: ${error.message}`));
else visitorsChat();
if (!user) yours.append(make("a", { href: "/sign-in" }, "Sign in"));
else
  yours.append(
    ...links.map(({ href, text }) => make("a", { href }, text)),
    ...apps.map((app) => make("a", { href: app.url, click: doing(async () => location.assign((await post("/api/enter", { app: app.id })).url)) }, app.title)),
    make("button", { type: "button", click: doing(async () => (await post("/api/sign-out"), location.reload())) }, `Sign out ${user.name}`),
  );
