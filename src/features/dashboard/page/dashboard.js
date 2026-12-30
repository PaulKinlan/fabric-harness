import { make } from "../../../core/edge/ui.js";

const $ = (id) => document.querySelector(`#${id}`);
async function call(address, body) {
  const response = await fetch(address, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw Object.assign(new Error(answer.error), { status: response.status });
  return answer;
}
const change = (step, body = {}) => call(`/_fabric/dashboard/${step}`, body);
const doing = (work) => async (event) => {
  event.preventDefault();
  const button = event.currentTarget;
  $("problem").textContent = $("done").textContent = "";
  button.disabled = true;
  try {
    await work();
  } catch (error) {
    $("problem").textContent = error.message;
    $("problem").scrollIntoView({ block: "nearest" });
  } finally {
    button.disabled = false;
  }
};
const number = (value) => value.toLocaleString("en");
const date = (time) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Asks before it does `act`, and stays open to say what went wrong. */
function dialog({ title, inside, yes, act }) {
  const problem = make("p", { role: "alert" }),
    go = make("button", { class: "primary" }, yes),
    asks = inside.some((one) => one.matches?.("input"));
  const box = make(
    "dialog",
    { "aria-labelledby": "dialog-title", closedby: asks ? "closerequest" : "any", close: () => box.remove() },
    make(
      "form",
      {
        submit: async (event) => {
          event.preventDefault();
          go.disabled = true;
          problem.textContent = "";
          try {
            await act();
            box.close();
          } catch (error) {
            problem.textContent = error.message;
            go.disabled = false;
          }
        },
      },
      make("h2", { id: "dialog-title" }, title),
      inside,
      problem,
      make("div", { class: "row" }, make("button", { type: "button", autofocus: !asks, click: () => box.close() }, "Cancel"), go),
    ),
  );
  document.body.append(box);
  box.showModal();
}

function appRow(app) {
  const enter = (to) =>
    doing(async () => {
      const { url } = await call("/api/enter", { app: app.id });
      location.assign(to ? `${url}&to=${to}` : url);
    });
  const name = make("input", { id: "name", value: app.title, maxlength: 60, required: true, autocomplete: "off", autofocus: true });
  const rename = () =>
    dialog({
      title: "Rename this app",
      inside: [make("label", { for: "name" }, "Name"), name, make("p", { class: "note" }, "This is its name on Selvedge. What the app calls itself on its own pages stays the same.")],
      yes: "Rename",
      act: async () => {
        await change("rename", { app: app.id, title: name.value });
        await load("Renamed.");
      },
    });
  const remove = () =>
    dialog({
      title: `Delete ${app.title}?`,
      inside: [
        make("p", {}, "This deletes its code, its history and everything people saved in it, for everyone who uses it. Its address stops working. It can't be undone."),
        make("p", { class: "note" }, "Copies that people made stay. To keep the code, clone it first:"),
        make("code", {}, `git clone ${app.url}_fabric/git`),
      ],
      yes: "Delete it",
      act: async () => {
        await change("delete", { app: app.id });
        await load(`${app.title} was deleted.`);
        $("apps-title").focus();
      },
    });
  const asked = app.yours + app.others;
  return make(
    "li",
    {},
    make(
      "div",
      { class: "about" },
      make("a", { href: app.url, click: enter() }, app.title),
      make("p", { class: "note" }, `Saved on ${date(app.at)}${app.visits?.week ? ` · ${number(app.visits.week)} ${app.visits.week === 1 ? "visit" : "visits"} in the last 7 days` : ""}`),
      asked > 0 && make("p", { class: "note" }, `Site's model, last 30 days: ${number(app.yours)} ${app.yours === 1 ? "question" : "questions"} from you, and ${number(app.others)} from anyone else or before you signed in`),
    ),
    make(
      "div",
      { class: "row" },
      make("button", { click: enter("edit"), "aria-label": `Edit ${app.title}` }, "Edit"),
      make("button", { click: enter("history"), "aria-label": `History and git of ${app.title}` }, "History and git"),
      make("button", { click: rename, "aria-label": `Rename ${app.title}` }, "Rename"),
      make("button", { click: remove, "aria-label": `Delete ${app.title}` }, "Delete"),
    ),
  );
}

function showUsage({ on, questions, each, usedUp }) {
  $("meter").hidden = $("usage-note").hidden = !on;
  if (!on) return void ($("usage").textContent = "The site isn't offering a model of its own right now. Your apps' agents can use your own account.");
  const share = each ? Math.min(100, (questions / each) * 100) : 100;
  $("usage").textContent = usedUp ? "The site's model is used up for everyone today. You can go on with your own account." : `${number(questions)} of ${number(each)} free questions used`;
  $("meter").ariaValueMax = Math.max(1, each);
  $("meter").ariaValueNow = Math.min(questions, each);
  $("meter").ariaValueText = `${number(questions)} of ${number(each)}`;
  $("meter").firstElementChild.style.inlineSize = `${share}%`;
  $("usage-note").textContent = "The limit is for your account, and the count starts again at midnight UTC.";
}

function passkeyRow(passkey, only) {
  const name = passkey.name ?? "Your first passkey";
  const remove = () =>
    dialog({
      title: "Remove this passkey?",
      inside: [
        make("p", {}, `${name}, added on ${date(passkey.at)}, won't sign you in any more.`),
        make("p", {}, "Your other devices are signed out of Selvedge and of your apps, in case one was lost. You stay signed in here."),
      ],
      yes: "Remove",
      act: async () => {
        await change("passkey-remove", { id: passkey.id });
        await load("The passkey was removed.");
        $("account-title").focus();
      },
    });
  return make(
    "li",
    {},
    make("div", { class: "about" }, make("strong", {}, name), make("p", { class: "note" }, `Added on ${date(passkey.at)}${passkey.used ? `, last used on ${date(passkey.used)}` : ""}`)),
    !only && make("button", { click: remove, "aria-label": `Remove ${name}, added on ${date(passkey.at)}` }, "Remove"),
  );
}
function agentRow(agent, apps) {
  const nameOf = (id) => (id === "home" ? "the site's homepage, while you are an admin" : (apps.find((app) => app.id === id)?.title ?? "an app that is gone")),
    also = (agent.also ?? []).map(nameOf), // What it was let into after it was paired.
    reach = `Can change ${[agent.app ? nameOf(agent.app) : "all your apps", ...also].join(", and ")}`;
  const disconnect = () =>
    dialog({
      title: `Disconnect ${agent.name}?`,
      inside: [make("p", {}, "It loses access at once. What it changed stays. To use it again, pair it again.")],
      yes: "Disconnect",
      act: async () => {
        await call("/_fabric/agents/revoke", { id: agent.id });
        await load(`${agent.name} was disconnected.`);
        $("agents-title").focus();
      },
    });
  return make(
    "li",
    {},
    make("div", { class: "about" }, make("strong", {}, agent.name), make("p", { class: "note" }, `${reach}. Paired on ${date(agent.at)}, ${agent.used ? `last used on ${date(agent.used)}` : "not used yet"}`)),
    make("button", { click: disconnect, "aria-label": `Disconnect ${agent.name}, paired on ${date(agent.at)}` }, "Disconnect"),
  );
}
/** The agents, or null on a site without pairing. */
async function pairedAgents() {
  const response = await fetch("/_fabric/agents");
  if (response.status === 404 || response.status === 403) return null; // The homepage answers for an address that no feature has.
  const agents = await response.json();
  if (!response.ok) throw new Error(agents.error);
  return agents;
}

// Lets the browser's password manager forget passkeys that were removed here. Not every browser can.
async function tellManager({ signal, passkeys }) {
  try {
    await window.PublicKeyCredential?.signalAllAcceptedCredentials?.({ ...signal, allAcceptedCredentialIds: passkeys.map((one) => one.id) });
  } catch (error) {
    console.warn("signalAllAcceptedCredentials", error);
  }
}

// Goes away after a while, because it can cover something.
let fading;
function say(text) {
  clearTimeout(fading);
  $("done").textContent = text;
  if (text) fading = setTimeout(() => ($("done").textContent = ""), 6000);
}
async function load(done = "") {
  let all;
  try {
    all = await call("/_fabric/dashboard/data");
    all.agents = await pairedAgents();
    all.access = await fetch("/_fabric/access/status").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  } catch (error) {
    $("all").hidden = true;
    $("signed-out").hidden = error.status !== 401;
    if (error.status !== 401) throw error;
    return;
  }
  $("signed-out").hidden = true;
  $("all").hidden = false;
  const needsAccess = Boolean(all.access?.required && !all.access.approved);
  $("access").hidden = !needsAccess;
  if (needsAccess) {
    const req = all.access.request;
    if (req?.status === "declined") $("access-note").textContent = "Your access request was declined. You can review or update it below.";
    else if (req?.status === "revoked") $("access-note").textContent = "Your access was revoked by an admin.";
    else if (req?.verified && req.status === "pending") $("access-note").textContent = `Your email (${req.email}) is verified and waiting for an admin to grant access.`;
    else if (req && !req.verified && req.status === "pending") $("access-note").textContent = `We sent a verification link to ${req.email}. Open it to complete your access request.`;
    else $("access-note").textContent = "Verify your email address and name so an admin can grant you access to make apps and use the site's model.";
    $("access-link").textContent = req?.verified && req.status === "pending" ? "Check access status" : "Request access";
  }
  $("none").hidden = all.apps.length > 0;
  $("apps").replaceChildren(...all.apps.map(appRow));
  $("pairing").hidden = !all.agents;
  $("agents").replaceChildren(...(all.agents ?? []).map((one) => agentRow(one, all.apps)));
  showUsage(all.usage);
  $("account").textContent = `${all.user.name}, here since ${date(all.joined)}`;
  $("only").hidden = all.passkeys.length > 1;
  $("passkeys").replaceChildren(...all.passkeys.map((one) => passkeyRow(one, all.passkeys.length === 1)));
  say(done);
  void tellManager(all);
}

$("add").hidden = !window.PublicKeyCredential;
$("add").addEventListener(
  "click",
  doing(async () => {
    const { options, id } = await change("passkey-options");
    let passkey;
    try {
      passkey = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
    } catch (error) {
      if (error.name === "InvalidStateError") throw new Error("There is a passkey for your account here already. Use another device, or a security key.");
      if (error.name === "NotAllowedError") throw new Error("No passkey was made. Try again when you are ready.");
      throw error;
    }
    const response = passkey.toJSON();
    try {
      await change("passkey-add", { id, response });
    } catch (error) {
      if (error.status) await PublicKeyCredential.signalUnknownCredential?.({ rpId: options.rp.id, credentialId: response.id }).catch(() => {});
      throw error;
    }
    await load("The passkey was added.");
  }),
);
$("sign-out-others").addEventListener(
  "click",
  doing(async () => {
    await change("sign-out-others");
    say("Your other devices are signed out, here and in your apps. You stay signed in here.");
  }),
);
$("sign-out").addEventListener(
  "click",
  doing(async () => {
    await call("/api/sign-out", {});
    location.assign("/");
  }),
);
for (const id of ["apps-title", "agents-title", "account-title"]) $(id).tabIndex = -1; // The focus goes there when what had it is gone.
// Back from an app, its name or its count may have changed.
addEventListener("pageshow", (event) => event.persisted && load().catch(() => {}));
await load().catch((error) => ($("problem").textContent = error.message));
