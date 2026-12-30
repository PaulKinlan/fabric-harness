import { backTo } from "../back.js";

const $ = (id) => document.querySelector(`#${id}`),
  app = new URLSearchParams(location.search).get("app"),
  claim = new URLSearchParams(location.hash.slice(1)).get("claim") ?? undefined;
// A site with one app has its accounts under /_fabric/. There, the setup code makes someone the app's owner.
const accounts = location.pathname.startsWith("/_fabric/") ? "/_fabric/account" : "/api",
  setup = new URLSearchParams(location.search).has("setup"),
  bring = setup && new URLSearchParams(location.hash.slice(1)).get("bring"); // A move code, when someone comes from the page with the deploy button.
let mine = false; // The setup code works once, and a second try may only be about the app.
// `back` is one of the server's own pages, which sent the person here.
const back = backTo(new URLSearchParams(location.search).get("back"));
const next = new URLSearchParams(location.search).get("to") === "admin" ? "/admin" : (back ?? "/");
// Someone who came to pair an agent goes on to that, with what the agent is to do first.
const toPair = app && new URLSearchParams(location.search).get("to") === "pair",
  wish = new URLSearchParams(location.hash.slice(1)).get("wish"),
  first = wish ? `#${new URLSearchParams({ wish })}` : "";
const post = async (step, body) => {
  const response = await fetch(`${accounts}/${step}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw Object.assign(new Error(answer.error), { requestAccess: answer.requestAccess });
  return answer;
};
const onward = async () => {
  if (setup && !mine) await post("setup", { code: $("code").value });
  mine = true;
  if (bring) await bringApp();
  if (app) {
    try {
      return location.replace(`${(await post("enter", { app, claim })).url}${toPair ? `&to=pair${first}` : ""}`);
    } catch (error) {
      if (error.requestAccess) return location.replace(error.requestAccess);
      throw error;
    }
  }
  if (!setup && next !== "/admin" && next !== "/_fabric/access" && next !== "/_fabric/access/admin") {
    const access = await fetch("/_fabric/access/status").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if ((access?.required || access?.private) && !access.approved) return location.replace("/_fabric/access");
  }
  location.replace(next + first);
};
async function bringApp() {
  $("doing").textContent = "Bringing your app here. This can take a minute.";
  try {
    const response = await fetch("/_fabric/api/bring", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bring }) }),
      answer = await response.json();
    if (!response.ok) throw new Error(`This site is yours now, but the app didn't come along. ${answer.error}`);
  } finally {
    $("doing").textContent = "";
  }
}
const doing = (work) => async (event) => {
  event.preventDefault();
  $("problem").textContent = "";
  const buttons = [...document.querySelectorAll("button")];
  for (const one of buttons) one.disabled = true;
  try {
    await work(event);
  } catch (error) {
    $("problem").textContent = error.name === "NotAllowedError" ? "No passkey was used. Try again when you are ready." : error.message;
    for (const one of buttons) one.disabled = false;
  }
};

const { user } = await (await fetch(`${accounts}/me`)).json();
if (claim) {
  $("why").textContent = "Saving gives your app a git repository, and keeps it. A passkey makes sure that only you can change it.";
  if (toPair) $("why").textContent += " After that, you pair your agent with it.";
  document.querySelector("h1").textContent = "Save your app";
}
if (setup) {
  document.querySelector("h1").textContent = "Make this app yours";
  $("why").textContent = "You need the setup code from when the site was deployed, and a passkey. Then only you can change the app.";
  if (bring) $("why").textContent += ` Your app comes here from ${URL.canParse(bring) ? new URL(bring).host : "its old site"} after that.`;
  $("setup").hidden = false;
  $("code").value = new URLSearchParams(location.hash.slice(1)).get("code") ?? "";
  history.replaceState(null, "", location.pathname + location.search);
}
if (user && !app && !setup) location.replace(next + first);
$(user ? "known" : "unknown").hidden = false;
// A person decides here, because the app then learns their name.
$("go").textContent = user ? (claim ? `Save as ${user.name}` : `Go on as ${user.name}`) : "";
$("go").addEventListener("click", doing(onward));
$("sign-in").addEventListener(
  "click",
  doing(async () => {
    const { options, id } = await post("options", {}),
      passkey = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
    await post("check", { id, response: passkey.toJSON() });
    await onward();
  }),
);
$("new").addEventListener(
  "submit",
  doing(async () => {
    const { options, id } = await post("new-options", { name: $("name").value }),
      passkey = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
    await post("new", { id, response: passkey.toJSON() });
    await onward();
  }),
);
