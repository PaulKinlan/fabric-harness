const $ = (id) => document.querySelector(`#${id}`);

let state = null,
  editing = false;

async function call(address, body) {
  const response = await fetch(address, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.error ?? `The server answered ${response.status}`), { status: response.status });
  return answer;
}

function markStep(name, { badge, stateClass = "", current = false }) {
  const li = $(`step-${name}`),
    tag = $(`badge-${name}`);
  li.className = stateClass ? `step ${stateClass}` : "step";
  if (current) li.setAttribute("aria-current", "step");
  else li.removeAttribute("aria-current");
  tag.textContent = badge;
}

function render() {
  const { required, private: isPrivate, one, signedIn, user, approved, request, canMail } = state;
  const approver = one ? "the owner" : "an admin";

  $("passkey-link").href = one ? "/_fabric/sign-in?back=/_fabric/access" : "/sign-in?back=/_fabric/access";
  $("go-home").textContent = one ? "Go to app" : "Go to Selvedge";

  if (isPrivate) {
    $("intro").textContent = `This site is private. Create a passkey and request access so ${approver} can let you in.`;
  } else if (!required && approved) {
    $("intro").textContent = "This site is open right now, and your account already has access.";
  } else if (!required) {
    $("intro").textContent = "New apps don't currently require approval, though you can still request approval below.";
  } else {
    $("intro").textContent = `To keep this site safe and within budget, ${approver} approves each account before it can make apps or use the site's model.`;
  }

  // Step 1: Passkey
  if (!signedIn) {
    markStep("passkey", { badge: "Next", current: true });
    $("passkey-note").textContent = `Create a passkey or sign in so ${approver} can approve your account.`;
    $("passkey-action").hidden = false;
  } else {
    markStep("passkey", { badge: "Done", stateClass: "done" });
    $("passkey-note").textContent = `Signed in as ${user.name}.`;
    $("passkey-action").hidden = true;
  }

  // Step 2: Email & Name
  if (!signedIn) {
    markStep("email", { badge: "Waiting" });
    $("email-note").textContent = canMail
      ? "After you sign in with a passkey, enter your name and email address to verify it."
      : `After you sign in with a passkey, enter your name and email address so ${approver} knows who you are.`;
    $("request").hidden = true;
    $("email-actions").hidden = true;
  } else if (approved) {
    markStep("email", { badge: request?.verified ? "Done" : "Skipped", stateClass: "done" });
    $("email-note").textContent = request?.email
      ? `${request.name} (${request.email})`
      : user.admin
        ? "Admins always have access."
        : state.owner
          ? "You own this app."
          : `Your account was approved by ${approver}.`;
    $("request").hidden = true;
    $("email-actions").hidden = true;
  } else if (request?.verified && request.status === "pending" && !editing) {
    markStep("email", { badge: "Done", stateClass: "done" });
    $("email-note").textContent = `Verified ${request.email} as ${request.name}.`;
    $("request").hidden = true;
    $("email-actions").hidden = false;
    $("edit-email").textContent = "Change email or resend";
  } else if (request && !request.verified && request.status === "pending" && !editing && !canMail) {
    markStep("email", { badge: "Done", stateClass: "done" });
    $("email-note").textContent = `Submitted ${request.email} as ${request.name} (email verification isn't configured on this site).`;
    $("request").hidden = true;
    $("email-actions").hidden = false;
    $("edit-email").textContent = "Update details";
  } else if (request && !request.verified && request.status === "pending" && !editing) {
    markStep("email", { badge: "Check email", current: true });
    $("email-note").textContent = `We sent a verification link to ${request.email}. Open it and click "Verify my email". Check your spam folder if you don't see it.`;
    $("request").hidden = true;
    $("email-actions").hidden = false;
    $("edit-email").textContent = "Change email or resend";
  } else {
    markStep("email", { badge: "Next", current: true });
    if (request?.status === "declined") $("email-note").textContent = "Your previous request was declined. You can update your details and request access again if you'd like.";
    else if (request?.status === "revoked") $("email-note").textContent = "Your access was revoked. You can request access again below.";
    else if (canMail) $("email-note").textContent = "Enter your name and email address. We'll send a one-time link to confirm it's yours.";
    else $("email-note").textContent = `Enter your name and email address so ${approver} knows who you are.`;
    $("send").textContent = canMail ? "Send verification email" : "Request access";
    $("request").hidden = false;
    $("email-actions").hidden = true;
    $("cancel-edit").hidden = !editing;
    if (!$("name").value) $("name").value = request?.name || user.name || "";
    if (!$("email").value && request?.email) $("email").value = request.email;
  }

  // Step 3: Approval
  const readyForReview = signedIn && request?.status === "pending" && (request.verified || !canMail);
  if (approved) {
    markStep("approval", { badge: "Approved", stateClass: "done" });
    $("approval-note").textContent = isPrivate
      ? "You have access. You can open and use this site."
      : "You have access. You can make new apps and use the site's model.";
    $("approval-actions").hidden = false;
    $("refresh").hidden = true;
    $("go-home").hidden = false;
  } else if (request?.status === "declined") {
    markStep("approval", { badge: "Declined", stateClass: "warn" });
    $("approval-note").textContent = `${one ? "The owner" : "An admin"} declined this request.`;
    $("approval-actions").hidden = true;
  } else if (request?.status === "revoked") {
    markStep("approval", { badge: "Revoked", stateClass: "warn" });
    $("approval-note").textContent = `${one ? "The owner" : "An admin"} revoked access for this account.`;
    $("approval-actions").hidden = true;
  } else if (readyForReview) {
    markStep("approval", { badge: "Waiting", current: true });
    $("approval-note").textContent = canMail
      ? `Your email is verified. ${one ? "The owner" : "An admin"} can now review your request and grant you access. We'll email you once it's approved.`
      : `Your request has been submitted. ${one ? "The owner" : "An admin"} can now review it and grant you access.`;
    $("approval-actions").hidden = false;
    $("refresh").hidden = false;
    $("go-home").hidden = true;
  } else {
    markStep("approval", { badge: "Waiting" });
    $("approval-note").textContent = canMail
      ? `Once your email is verified, ${approver} can grant you access.`
      : `Once you submit your details, ${approver} can grant you access.`;
    $("approval-actions").hidden = true;
  }
}

async function load(message = "") {
  $("problem").textContent = "";
  $("done").textContent = message;
  state = await call("/_fabric/access/status");
  render();
}

$("request").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("problem").textContent = $("done").textContent = "";
  const button = $("send");
  button.disabled = true;
  try {
    const answer = await call("/_fabric/access/request", { name: $("name").value, email: $("email").value });
    editing = false;
    if (answer.alreadyApproved) await load("Your account already has access.");
    else if (answer.sent) await load(`Verification email sent to ${answer.email}.`);
    else await load(`Access request submitted for ${answer.email}.`);
  } catch (error) {
    $("problem").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("edit-email").addEventListener("click", () => {
  editing = true;
  $("done").textContent = $("problem").textContent = "";
  render();
  $("email").focus();
});
$("cancel-edit").addEventListener("click", () => {
  editing = false;
  render();
});
$("refresh").addEventListener("click", async () => {
  const button = $("refresh");
  button.disabled = true;
  try {
    await load("Status updated.");
  } catch (error) {
    $("problem").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

try {
  await load();
} catch (error) {
  $("problem").textContent = error.message;
}
