// What the server adds to the main site's first page: the visitor's apps, and the agent. The page itself is an app that anyone can copy
// (templates/home), and this isn't part of a copy. For a visitor, the agent changes nothing here. A request makes a copy, and the agent in
// that takes it up. An admin gets the real agent, and changes the homepage itself.
import { makeChat } from "../../../../templates/blank/agent/chat.js";
import { compose, ONLY_FILES, withAttached } from "../../../core/edge/compose.js";
import { inEditor } from "../../../core/edge/framed.js";
import css from "./edge.css";
import { make } from "../../../core/edge/ui.js";
import assets from "../../../../dist/assets.json";

const host = document.createElement("selvedge-home"),
  root = host.attachShadow({ mode: "open" }),
  sheet = new CSSStyleSheet();
sheet.replaceSync(css);
root.adoptedStyleSheets = [sheet];

async function post(address, body = {}) {
  const response = await fetch(address, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.error ?? `The server answered ${response.status}`), { signIn: answer.signIn, requestAccess: answer.requestAccess });
  return answer;
}

// --- The agent ---

const place = make("div");
const hello = {
  role: "assistant",
  content: "I'm the agent behind this page. Tell me what to change, and you get a copy of the page that is yours. There, you pair your own agent, such as Claude Code, and it makes the change. Or you connect a model account, and I make it. This page stays as it is.",
};
let chat, box;
function visitorsChat() {
  const inside = place.attachShadow({ mode: "open" });
  chat = makeChat(inside, { label: "Change this page", onSend: copyAndAsk, onStop() {} });
  chat.open(false);
  const form = inside.querySelector("form"),
    field = form.querySelector("textarea");
  box = compose(form, field);
  form.addEventListener("submit", () => box.holds && (field.value ||= ONLY_FILES), { capture: true });
  chat.show([hello]);
  // Back from signing in, it makes the copy with what was sent, without being asked again.
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem("selvedge-wish") || "null");
  } catch {
    // Something else was kept there, by an older page or another script.
  }
  if (saved?.flow === "chat") {
    sessionStorage.removeItem("selvedge-wish");
    copyAndAsk(saved.text ?? "", saved.files ?? []);
  }
}
const remember = (text, files) => {
  try {
    sessionStorage.setItem("selvedge-wish", JSON.stringify({ flow: "chat", text, files }));
  } catch (error) {
    console.warn("No room to keep the message:", error.message);
  }
};
async function copyAndAsk(text, given) {
  const talk = [hello, { role: "user", content: text }];
  chat.show(talk, { busy: true, live: "Making your copy…" });
  let files = given;
  try {
    files ??= await box.take();
    const { enter, attached } = await post("/_fabric/fork", { attached: files });
    // After the #, so that what someone asks for isn't sent to the server.
    location.assign(`${enter}#selvedge-ask=${encodeURIComponent(withAttached(text, attached))}`);
  } catch (error) {
    if (error.signIn) {
      remember(text, files ?? []);
      return location.assign(error.signIn);
    }
    if (error.requestAccess) return location.assign(error.requestAccess);
    chat.show(talk, { note: `The copy wasn't made: ${error.message}` });
  }
}
// Back from the copy, the page may be as it was left.
addEventListener("pageshow", (event) => event.persisted && chat?.show([hello]));

// --- Where the visitor can go ---

const problem = make("p", { role: "alert" }),
  yours = make("nav", { "aria-label": "Your account" });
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
const { user, links } = await (await fetch("/api/me")).json();
if (inEditor) place.remove();
else if (user?.admin) import(`/_fabric/agent.js?v=${assets["agent.js"] ?? ""}`).catch((error) => (problem.textContent = `The agent didn't start: ${error.message}`));
else visitorsChat();
if (!user) yours.append(make("a", { href: "/sign-in" }, "Sign in"));
else
  yours.append(
    ...links.map(({ href, text }) => make("a", { href }, text)),
    make("button", { type: "button", click: doing(async () => (await post("/api/sign-out"), location.reload())) }, `Sign out ${user.name}`),
  );
fetch("/_fabric/access/status")
  .then((r) => (r.ok ? r.json() : null))
  .then((access) => {
    if (!access?.required || access.approved) return;
    yours.prepend(
      make("a", { href: "/_fabric/access" }, access.signedIn && access.request?.verified && access.request.status === "pending" ? "Access pending" : "Request access"),
    );
  })
  .catch(() => {});
