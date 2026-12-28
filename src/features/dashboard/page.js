import { make } from "../../browser/ui.js";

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

const agents = { cordis: "DeepSeek agent", pi: "pi agent" };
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
      make("p", { class: "note" }, [agents[app.harness], `saved on ${date(app.at)}`].filter(Boolean).join(", ")),
      asked > 0 && make("p", { class: "note" }, `Site's model, last 30 days: ${number(app.yours)} ${app.yours === 1 ? "question" : "questions"} from you, and ${number(app.others)} from visitors or before you saved it`),
    ),
    make(
      "div",
      { class: "row" },
      make("button", { click: enter("edit"), "aria-label": `Edit ${app.title}` }, "Edit"),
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
  $("usage-note").textContent = "The count starts again at midnight UTC. The limit is for your internet connection, so anyone who shares it counts too.";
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
// Lets the browser's password manager forget passkeys that were removed here. Not every browser can.
async function tellManager({ signal, passkeys }) {
  try {
    await window.PublicKeyCredential?.signalAllAcceptedCredentials?.({ ...signal, allAcceptedCredentialIds: passkeys.map((one) => one.id) });
  } catch (error) {
    console.warn("signalAllAcceptedCredentials", error);
  }
}

async function load(done = "") {
  let all;
  try {
    all = await call("/_fabric/dashboard/data");
  } catch (error) {
    $("all").hidden = true;
    $("signed-out").hidden = error.status !== 401;
    if (error.status !== 401) throw error;
    return;
  }
  $("signed-out").hidden = true;
  $("all").hidden = false;
  $("admin").hidden = !all.user.admin;
  $("none").hidden = all.apps.length > 0;
  $("apps").replaceChildren(...all.apps.map(appRow));
  showUsage(all.usage);
  $("account").textContent = `${all.user.name}, here since ${date(all.joined)}`;
  $("only").hidden = all.passkeys.length > 1;
  $("passkeys").replaceChildren(...all.passkeys.map((one) => passkeyRow(one, all.passkeys.length === 1)));
  $("done").textContent = done;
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
$("sign-out").addEventListener(
  "click",
  doing(async () => {
    await call("/api/sign-out", {});
    location.assign("/");
  }),
);
for (const id of ["apps-title", "account-title"]) $(id).tabIndex = -1; // The focus goes there when what had it is gone.
// Back from an app, its name or its count may have changed.
addEventListener("pageshow", (event) => event.persisted && load().catch(() => {}));
await load().catch((error) => ($("problem").textContent = error.message));
