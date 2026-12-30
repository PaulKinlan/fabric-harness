const $ = (id) => document.querySelector(`#${id}`);
const make = (tag, given = {}, ...inside) => {
  const one = Object.assign(document.createElement(tag), given);
  one.append(...inside);
  return one;
};
const date = (time) => (time ? new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const when = (time) => (time ? new Date(time).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

const oneSite = location.pathname.startsWith("/_fabric/");
const endpoints = oneSite
  ? {
      data: "/_fabric/access/admin/data",
      decide: "/_fabric/access/admin/decide",
      privacy: "/_fabric/access/admin/privacy",
      signIn: "/_fabric/sign-in?back=/_fabric/access/admin",
    }
  : {
      data: "/api/admin-access",
      decide: "/api/admin-access",
      privacy: "/api/admin-privacy",
      signIn: "/sign-in?to=admin",
    };

$("sign-in-link").href = endpoints.signIn;
if (oneSite) {
  $("back-app").hidden = false;
  $("not-admin").textContent = "Only this app's owner can manage access.";
}

async function call(address, body) {
  const response = await fetch(address, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.error ?? `The server answered ${response.status}`), { status: response.status });
  return answer;
}

function table(id, heads, rows, none) {
  if (!rows.length) return $(id).replaceChildren(make("tbody", {}, make("tr", {}, make("td", { textContent: none }))));
  const kind = (at) => (heads[at].startsWith("#") ? "number" : "");
  $(id).replaceChildren(
    make("thead", {}, make("tr", {}, ...heads.map((head, at) => make("th", { scope: "col", textContent: head.replace("#", ""), className: kind(at) })))),
    make("tbody", {}, ...rows.map((row) => make("tr", {}, ...row.map((cell, at) => make("td", { className: kind(at) }, cell))))),
  );
}

function sure(title, text, yes) {
  $("sure-title").textContent = title;
  $("sure-text").textContent = text;
  $("sure-yes").textContent = yes;
  $("sure").returnValue = "";
  $("sure").showModal();
  return new Promise((next) =>
    $("sure").addEventListener(
      "close",
      () => {
        const picked = $("sure").returnValue;
        $("sure").returnValue = "";
        next(picked === "yes");
      },
      { once: true },
    ),
  );
}

const nameCell = (one) => {
  const span = make("span", { title: one.id }, one.name);
  if (one.accountName && one.accountName !== one.name) span.append(" ", make("span", { className: "subtle", textContent: `(passkey: ${one.accountName})` }));
  return span;
};

const statusLabel = (one) => {
  if (one.status === "declined") return make("span", { className: "status-badge warn", textContent: "Declined" });
  if (one.status === "revoked") return make("span", { className: "status-badge warn", textContent: "Revoked" });
  if (one.status === "pending" && !one.verified) return make("span", { className: "status-badge", textContent: "Unverified email" });
  return make("span", { className: "status-badge", textContent: "No request" });
};

function actionButton(one, decision, label, { primary = false, confirmTitle, confirmText } = {}) {
  const button = make("button", { type: "button", className: primary ? "primary" : "", textContent: label, ariaLabel: `${label} for ${one.name}` });
  button.addEventListener("click", async () => {
    $("problem").textContent = $("done").textContent = $("privacy-saved").textContent = "";
    if (confirmTitle && !(await sure(confirmTitle, confirmText, label))) return;
    button.disabled = true;
    try {
      const answer = await call(endpoints.decide, { person: one.id, decision });
      const message =
        decision === "approve"
          ? `${one.name} now has access.${answer.emailed ? " An email was sent." : ""}`
          : decision === "decline"
            ? `Declined ${one.name}.`
            : `Revoked access for ${one.name}.`;
      await load(message);
      document.dispatchEvent(new Event("selvedge-waiting"));
    } catch (error) {
      $("problem").textContent = error.message;
      button.disabled = false;
    }
  });
  return button;
}

async function load(message = "") {
  let data;
  try {
    data = await call(endpoints.data);
  } catch (error) {
    $("all").hidden = true;
    $("signed-out").hidden = error.status !== 401;
    $("not-admin").hidden = error.status !== 403;
    if (![401, 403].includes(error.status)) throw error;
    return;
  }
  $("signed-out").hidden = $("not-admin").hidden = true;
  $("all").hidden = false;
  $("private").checked = Boolean(data.private);
  $("mode-note").hidden = data.one || data.private || data.who === "approved";
  $("waiting-note").textContent = data.canMail
    ? "Accounts with a verified email address waiting for you to grant or decline access."
    : "Email sending isn't configured on this site, so requests appear here unverified for you to review.";
  $("approved-note").textContent = data.one
    ? "The owner and people you have approved can open and use this app."
    : "Admins and people you have approved can make new apps and use the site's model.";
  $("done").textContent = message;

  table(
    "waiting",
    ["Name", "Email", data.canMail ? "Verified" : "Email status", "Actions"],
    data.waiting.map((one) => [
      nameCell(one),
      one.email,
      one.verified ? when(one.verifiedAt) : make("span", { className: "status-badge", textContent: "Unverified (no mail)" }),
      make(
        "div",
        { className: "actions" },
        actionButton(one, "approve", "Grant access", { primary: true }),
        actionButton(one, "decline", "Decline", {
          confirmTitle: `Decline ${one.name}?`,
          confirmText: `They won't be able to ${data.one ? "access this app" : "make new apps or use the site's model"}. Account: ${one.email}.`,
        }),
      ),
    ]),
    data.canMail ? "No verified requests waiting." : "No access requests waiting.",
  );

  table(
    "approved",
    ["Name", "Email", "Access", "Since", ""],
    data.approved.map((one) => [
      nameCell(one),
      one.email || make("span", { className: "subtle", textContent: "—" }),
      one.owner
        ? make("span", { className: "status-badge ok", textContent: "Owner" })
        : one.admin
          ? make("span", { className: "status-badge ok", textContent: "Admin" })
          : make("span", { className: "status-badge ok", textContent: "Approved" }),
      date(one.decidedAt ?? one.joinedAt),
      one.owner
        ? make("span", { className: "subtle", textContent: "Owner" })
        : one.admin
          ? make("span", { className: "subtle", textContent: "Admin" })
          : actionButton(one, "revoke", "Revoke", {
              confirmTitle: `Revoke access for ${one.name}?`,
              confirmText: `They won't be able to ${data.one ? "access this app" : "make new apps or use the site's model"} until approved again.${one.email ? ` Email: ${one.email}.` : ""}`,
            }),
    ]),
    "No approved accounts yet.",
  );

  table(
    "other",
    ["Name", "Email", "Status", "Joined", ""],
    data.other.map((one) => [
      nameCell(one),
      one.email || make("span", { className: "subtle", textContent: "—" }),
      statusLabel(one),
      date(one.joinedAt),
      actionButton(one, "approve", "Grant access", {
        confirmTitle: `Grant access to ${one.name}?`,
        confirmText: one.verified
          ? `Their email (${one.email}) is verified. They will be granted access immediately.`
          : `Their email isn't verified yet. Granting access lets them in immediately.`,
      }),
    ]),
    "None.",
  );
}

$("privacy-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("problem").textContent = $("done").textContent = $("privacy-saved").textContent = "";
  const button = $("privacy-save");
  button.disabled = true;
  try {
    const answer = await call(endpoints.privacy, { private: $("private").checked });
    await load();
    $("privacy-saved").textContent = answer.private ? "Saved. This site is now private." : "Saved. This site is now public.";
  } catch (error) {
    $("problem").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

await load().catch((error) => ($("problem").textContent = error.message));
