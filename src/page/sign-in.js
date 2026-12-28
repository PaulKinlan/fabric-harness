const $ = (id) => document.querySelector(`#${id}`),
  app = new URLSearchParams(location.search).get("app"),
  claim = new URLSearchParams(location.hash.slice(1)).get("claim") ?? undefined;
const next = new URLSearchParams(location.search).get("to") === "admin" ? "/admin" : (/^\/_fabric\/[\w/-]+(\?[\w=&-]*)?$/.exec(new URLSearchParams(location.search).get("back") ?? "")?.[0] ?? "/");
const post = async (step, body) => {
  const response = await fetch(`/api/${step}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
};
const onward = async () => location.replace(app ? (await post("enter", { app, claim })).url : next);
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

const { user } = await (await fetch("/api/me")).json();
if (claim) {
  $("why").textContent = "Saving gives your app a git repository, and keeps it. A passkey makes sure that only you can change it.";
  document.querySelector("h1").textContent = "Save your app";
}
if (user && !app) location.replace(next);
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
