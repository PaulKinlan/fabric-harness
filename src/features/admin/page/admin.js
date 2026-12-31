const $ = (id) => document.querySelector(`#${id}`);
const make = (tag, given = {}, ...inside) => {
  const one = Object.assign(document.createElement(tag), given);
  one.append(...inside);
  return one;
};
async function call(step, body) {
  const response = await fetch(`/api/${step}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw Object.assign(new Error(answer.error), { status: response.status });
  return answer;
}
const doing = (button, work) => async (event) => {
  event?.preventDefault();
  $("problem").textContent = $("saved").textContent = $("apps-saved").textContent = "";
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
// Small amounts keep the digits that say something.
const money = (value) => `$${value > 0 && value < 0.01 ? value.toFixed(4) : value.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (time) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const when = (at) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const day = (text) => new Date(`${text}T00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function table(id, heads, rows, none) {
  if (!rows.length) return $(id).replaceChildren(make("tbody", {}, make("tr", {}, make("td", { textContent: none }))));
  const kind = (at) => (heads[at].startsWith("#") ? "number" : "");
  $(id).replaceChildren(
    make("thead", {}, make("tr", {}, ...heads.map((head, at) => make("th", { scope: "col", textContent: head.replace("#", ""), className: kind(at) })))),
    make("tbody", {}, ...rows.map((row) => make("tr", {}, ...row.map((cell, at) => make("td", { className: kind(at) }, cell))))),
  );
}
const cut = (shown, all) => (shown < all ? `The newest ${number(shown)} of ${number(all)}.` : `${number(all)} in all.`);

function sure(title, text, yes) {
  $("sure-title").textContent = title;
  $("sure-text").textContent = text;
  $("sure-yes").textContent = yes;
  $("sure").returnValue = "";
  $("sure").showModal();
  return new Promise((next) => $("sure").addEventListener("close", () => next($("sure").returnValue === "yes"), { once: true }));
}

let settings, models, newApps;

function showToday({ usage: { today }, gateway, alerts }) {
  const notes = [];
  for (const alert of alerts ?? []) {
    if (alert.kind === "dollars") notes.push(`Today's spending has reached ${money(alert.value)} of ${money(settings.dollars)}.`);
    else if (alert.kind === "questions") notes.push(`Today's questions have reached ${number(alert.value)} of ${number(settings.all)}.`);
  }
  $("alerts").hidden = !notes.length;
  $("alerts").textContent = notes.join(" ");
  $("spent").textContent = money(today.dollars);
  $("of").textContent = `of ${money(settings.dollars)}${settings.on ? "" : ". The site's model is off"}`;
  const share = settings.dollars ? Math.min(100, (today.dollars / settings.dollars) * 100) : 100;
  $("budget").ariaValueNow = Math.round(share);
  $("budget").ariaValueText = `${money(today.dollars)} of ${money(settings.dollars)}`;
  $("budget").classList.toggle("high", share >= 80);
  $("budget").firstElementChild.style.inlineSize = `${share}%`;
  const counts = [
    ["Questions", `${number(today.questions)} of ${number(settings.all)}`],
    ["Visitors who asked", number(today.visitors)],
    ["New apps", `${number(today.apps)} of ${number(newApps.all)}`],
  ];
  $("counts").replaceChildren(...counts.map(([name, value]) => make("div", {}, make("dt", { textContent: name }), make("dd", { textContent: value }))));
  // The gateway is Cloudflare's, and its limit is set there.
  $("gateway").hidden = !gateway;
  $("gateway").textContent = `The AI Gateway in Cloudflare has a limit of its own, ${money(gateway ?? 0)} a day. To spend more, raise it there too.`;
}

function showSettings() {
  $("on").checked = settings.on;
  for (const [id, name] of [["dollars", "dollars"], ["total", "all"], ["each", "each"]]) $(id).value = settings[name];
  showModels();
}
function showNewApps() {
  $("who").value = newApps.who;
  $("apps-total").value = newApps.all;
  $("apps-each").value = newApps.each;
}
function showModels() {
  const known = models?.models ?? [],
    list = known.some((one) => one.name === settings.model) ? known : [{ name: settings.model, price: settings.price }, ...known];
  $("model").replaceChildren(...list.map((one) => new Option(one.name.replace(/^@cf\//, ""), one.name, false, one.name === settings.model)));
  $("newer").hidden = !models?.newer;
  $("newer").firstElementChild.textContent = `A newer version is out: ${models?.newer?.replace(/^@cf\/[^/]+\//, "")}.`;
  showPrice();
}
function showPrice() {
  const name = $("model").value,
    one = models?.models.find((model) => model.name === name),
    [read, again, written] = one?.price ?? settings.price;
  const rate = (value) => `$${value.toFixed(Math.max(2, String(value).split(".")[1]?.length ?? 0))}`;
  $("price").textContent = `For a million tokens: ${rate(read)} read, ${rate(again)} read again from the cache, ${rate(written)} written.${one?.ends ? ` Cloudflare plans to retire it on ${date(one.ends)}.` : ""}${models && !one ? " Cloudflare doesn't list this model any more." : ""}`;
}
$("model").addEventListener("change", showPrice);
$("newer").querySelector("button").addEventListener("click", () => {
  $("model").value = models.newer;
  showPrice();
});

function showDays({ usage: { days, today } }) {
  const end = Date.parse(`${today.day}T00:00Z`),
    all = Array.from({ length: 30 }, (_, at) => {
      const name = new Date(end - (29 - at) * 86_400_000).toISOString().slice(0, 10);
      return { questions: 0, dollars: 0, ...days.find((one) => one.name === name), name };
    }),
    most = Math.max(...all.map((one) => one.dollars));
  $("chart").replaceChildren(
    ...all.map((one, at) => {
      const bar = make("i"),
        column = make("div", {}, bar, make("span", { className: "tip", textContent: `${day(one.name)}: ${money(one.dollars)}, ${number(one.questions)} questions` }));
      bar.style.blockSize = most ? `${(one.dollars / most) * 100}%` : "0";
      if (at === 29 || (one.dollars === most && most)) column.append(make("b", { textContent: at === 29 && one.dollars !== most ? "" : money(one.dollars) }));
      if (at % 7 === 1) column.append(make("small", { textContent: day(one.name) }));
      return column;
    }),
  );
  table("days", ["Day", "#Questions", "#Spent"], all.toReversed().map((one) => [day(one.name), number(one.questions), money(one.dollars)]));
}

function showPeople({ people, count, usage, user }) {
  const used = new Map(usage.people.map((one) => [one.name, one])),
    of = (id) => used.get(id) ?? { questions: 0, dollars: 0 },
    others = of("");
  $("people-note").textContent = `${cut(people.length, count.people)} Questions and spending are for the last 30 days, on the site's account.`;
  table(
    "people",
    ["Name", "Joined", "#Apps", "#Questions", "#Spent", "Admin"],
    [
      ...people.map((one) => {
        const change = make("button", { textContent: one.admin ? "Remove" : "Make admin", ariaLabel: one.admin ? `Remove ${one.name} as an admin` : `Make ${one.name} an admin` });
        change.addEventListener(
          "click",
          doing(change, async () => {
            // Names aren't unique, so this says which account it is.
            const which = `This account joined on ${date(one.at)} and has ${one.apps} saved ${one.apps === 1 ? "app" : "apps"}. Its id starts with ${one.id.slice(0, 8)}.`;
            const yes = one.admin
              ? await sure(`Remove ${one.name} as an admin?`, `${which} ${one.id === user.id ? "This is you. You will lose this page." : "They will lose this page."}`, "Remove")
              : await sure(`Make ${one.name} an admin?`, `${which} They will see every account and app, and can change budgets, the model and who is an admin.`, "Make admin");
            if (!yes) return;
            await call("admin-person", { person: one.id, admin: !one.admin });
            await load();
          }),
        );
        return [make("span", { title: one.id }, one.name, one.id === user.id ? " (you)" : ""), date(one.at), number(one.apps), number(of(one.id).questions), money(of(one.id).dollars), make("span", { className: "role" }, one.admin ? "Admin " : "", change)];
      }),
      ["Not signed in", "", "", number(others.questions), money(others.dollars), ""],
    ],
  );
}

function showAudit({ audit, people }) {
  const names = new Map(people.map((one) => [one.id, one.name]));
  table(
    "audit",
    ["When", "Who", "What", "Detail"],
    (audit ?? []).map((one) => [when(one.at), names.get(one.actor) ?? (one.actor ? one.actor.slice(0, 8) : "?"), one.action.replace(/[.-]/g, " "), one.detail || ""]),
    "Nothing yet",
  );
}

const linkTo = (id, home) => `${location.protocol}//${id === "home" ? "" : `${id}.`}${home}${location.port && `:${location.port}`}/`;
const KINDS = { version: "Version doesn't start", try: "Agent's try", live: "Live app", script: "Script in a page", model: "Model's answer" };
function showProblems({ problems, apps, home }) {
  const titles = new Map([["home", "Homepage"], ...apps.map((one) => [one.id, one.title])]);
  table(
    "problems",
    ["When", "App", "What", "Address", "Error", "#Times"],
    problems.map((one) => [
      when(one.at),
      make("a", { href: linkTo(one.app, home), title: one.app, textContent: titles.get(one.app) ?? `Draft ${one.app.slice(0, 6)}` }),
      KINDS[one.kind] ?? one.kind,
      one.path,
      make("span", { className: "error", textContent: one.message }),
      number(one.n),
    ]),
    "Nothing has failed",
  );
}

function showApps({ apps, drafts, count, people, usage, home }) {
  const used = new Map(usage.apps.map((one) => [one.name, one])),
    names = new Map(people.map((one) => [one.id, one.name]));
  $("apps-note").textContent = `${number(count.apps)} saved, and ${number(count.drafts)} ${count.drafts === 1 ? "draft" : "drafts"} from the last week. Drafts that nobody saves are deleted after 7 days.${apps.length < count.apps || drafts.length < count.drafts ? " Only the newest are here." : ""}`;
  table(
    "apps",
    ["App", "Owner", "Made or saved", "#Questions", "#Spent"],
    [...apps, ...drafts.map((one) => ({ ...one, draft: true }))]
      .sort((a, b) => b.at - a.at)
      .map((one) => [
        make("a", { href: linkTo(one.id, home), textContent: one.draft ? `Draft ${one.id.slice(0, 6)}` : one.title }),
        one.draft ? "Not saved" : (names.get(one.person) ?? one.person.slice(0, 8)),
        date(one.at),
        number(used.get(one.id)?.questions ?? 0),
        money(used.get(one.id)?.dollars ?? 0),
      ]),
    "No apps yet",
  );
}

async function showProject() {
  const { url, running, newest, keys } = await call("project"),
    same = running === newest;
  $("running").textContent = same
    ? `The newest version is live: ${running.slice(0, 7)}.`
    : `Version ${running.slice(0, 7)} is live. The newest in the repository is ${newest?.slice(0, 7) ?? "missing"}. It goes live when its build passes, which takes a few minutes.`;
  $("clone").textContent = `git clone ${url} selvedge`;
  table(
    "keys",
    ["Password for", "Made", "Last used", ""],
    keys.map((one) => {
      const button = make("button", { type: "button", textContent: "Revoke", ariaLabel: `Revoke ${one.name}` });
      button.addEventListener(
        "click",
        doing(button, async () => {
          if (!(await sure(`Revoke “${one.name}”?`, "Whatever uses this password can't push any more. Your other passwords go on working.", "Revoke"))) return;
          await call("project-key-drop", { id: one.id });
          await showProject();
          $("key").textContent = `“${one.name}” is revoked. It doesn't work any more.`;
        }),
      );
      return [one.name, date(one.at), one.used ? date(one.used) : "Not yet", button];
    }),
    "No passwords yet",
  );
}
$("new-key").addEventListener(
  "submit",
  doing($("new-key").querySelector("button"), async () => {
    const name = $("key-name").value.trim(),
      { key } = await call("project-key", { name });
    $("key").replaceChildren(`The password for “${name}”, which isn't shown again. Git asks for it when you push, and takes any user name: `, make("code", { textContent: key }));
    $("key-name").value = "";
    await showProject();
  }),
);

async function load() {
  let all;
  try {
    all = await call("admin");
  } catch (error) {
    $("all").hidden = true;
    $("signed-out").hidden = error.status !== 401;
    $("code-form").hidden = error.status !== 403;
    if (![401, 403].includes(error.status)) throw error;
    return;
  }
  settings = all.settings;
  newApps = all.newApps;
  $("signed-out").hidden = $("code-form").hidden = true;
  $("all").hidden = false;
  showToday(all);
  showSettings();
  showNewApps();
  showDays(all);
  showPeople(all);
  showApps(all);
  showAudit(all);
  showProblems(all);
  showProject().catch((error) => ($("running").textContent = `The repository didn't answer: ${error.message}`));
  if (models) return;
  try {
    models = await call("admin-models");
    const chosen = $("model").value; // Someone may be filling in the form already.
    showModels();
    $("model").value = chosen;
    showPrice();
  } catch (error) {
    $("price").textContent = `The list of models didn't load: ${error.message}`;
  }
}

const save = $("settings").querySelector(".save button");
$("settings").addEventListener(
  "submit",
  doing(save, async () => {
    // Only what was changed here, so that another admin's change isn't put back.
    const given = { on: $("on").checked, model: $("model").value, dollars: $("dollars").valueAsNumber, all: $("total").valueAsNumber, each: $("each").valueAsNumber },
      changes = Object.fromEntries(Object.entries(given).filter(([name, value]) => value !== settings[name]));
    if (!Object.keys(changes).length) return void ($("saved").textContent = "Nothing was changed.");
    if (changes.model) $("saved").textContent = "Asking the new model a test question…";
    try {
      await call("admin-settings", changes);
    } catch (error) {
      $("saved").textContent = "";
      throw error;
    }
    if (changes.model) models = undefined;
    await load();
    $("saved").textContent = "Saved. It applies from the next question.";
  }),
);
const saveApps = $("new-apps").querySelector(".save button");
$("new-apps").addEventListener(
  "submit",
  doing(saveApps, async () => {
    // Only what was changed here, so that another admin's change isn't put back.
    const given = { who: $("who").value, all: $("apps-total").valueAsNumber, each: $("apps-each").valueAsNumber },
      changes = Object.fromEntries(Object.entries(given).filter(([name, value]) => value !== newApps[name]));
    if (!Object.keys(changes).length) return void ($("apps-saved").textContent = "Nothing was changed.");
    await call("admin-new-apps", changes);
    await load();
    $("apps-saved").textContent = "Saved. It applies to the next new app.";
  }),
);
const become = $("code-form").querySelector("button");
$("code-form").addEventListener(
  "submit",
  doing(become, async () => {
    await call("admin-code", { code: $("code").value });
    $("code").value = "";
    await load();
    document.dispatchEvent(new Event("selvedge-who"));
  }),
);

await load().catch((error) => ($("problem").textContent = error.message));
// The sections were hidden when the browser looked for the one in the address.
if (/^#(people|apps|problems)-title$/.test(location.hash)) document.querySelector(location.hash).scrollIntoView();
