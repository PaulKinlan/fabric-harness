// Strangers wrote what this page shows, so all of it goes in as text.
import { make } from "../../../core/edge/ui.js";
import { makeItems } from "../items.js";

const $ = (id) => document.querySelector(`#${id}`);
async function call(step, body) {
  const response = await fetch(`/_fabric/inbox/${step}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw Object.assign(new Error(answer.error), { status: response.status });
  return answer;
}
async function copyWith(files) {
  const response = await fetch("/_fabric/fork", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ files }) }),
    { enter, error, signIn } = await response.json();
  if (!response.ok) throw Object.assign(new Error(error), { signIn });
  return enter;
}
const doing = (work) => async ({ currentTarget }) => {
  $("problem").textContent = $("said").textContent = "";
  currentTarget.disabled = true;
  try {
    await work();
  } catch (error) {
    if (error.signIn) return location.assign(error.signIn);
    $("problem").textContent = error.message;
    $("problem").scrollIntoView({ block: "nearest" });
  } finally {
    currentTarget.disabled = false;
  }
};
const button = (text, work, primary) => make("button", { type: "button", class: primary && "primary", click: doing(work) }, text);

const itemOf = makeItems({
  call,
  button,
  async after(said) {
    await load();
    $("said").textContent = said;
  },
  tryIt: async (item) => location.assign(await copyWith(await call("try", { id: item.id }))),
  canTry: () => canTry,
});
let canTry;

async function load() {
  const { on, items, ...rest } = await call("items"),
    waiting = items.filter(({ state }) => state === "waiting"),
    done = items.filter(({ state }) => state !== "waiting");
  canTry = rest.canTry;
  $("waiting").replaceChildren(...(waiting.length ? waiting.map(itemOf) : [make("li", {}, on ? "Nothing is waiting. Agents find out how to write to you at this app's /_fabric address." : "Nothing is waiting.")]));
  $("done").replaceChildren(...done.map(itemOf));
  $("done-part").hidden = !done.length;
  $("on").querySelector("input").checked = on;
  $("all").hidden = false;
}
$("on").querySelector("input").addEventListener("change", ({ target }) => doing(async () => {
  await call("settings", { on: target.checked });
  await load();
})({ currentTarget: target }));
try {
  await load();
} catch (error) {
  $("problem").textContent = error.status === 403 ? "Only this app's owner can read these. Open the app and sign in from its menu first." : error.message;
}
