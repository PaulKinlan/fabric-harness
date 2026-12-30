// Confirms an email verification link only after the person clicks the button (mail scanners open GET links automatically).
const $ = (id) => document.querySelector(`#${id}`),
  key = new URLSearchParams(location.search).get("key") ?? "";

if (key) history.replaceState(null, "", location.pathname);

async function call(address, given) {
  const response = await fetch(address, given),
    answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error ?? `The server answered ${response.status}`);
  return answer;
}

$("confirm").addEventListener("click", async () => {
  $("problem").textContent = "";
  $("confirm").disabled = true;
  try {
    const { email, status } = await call("/_fabric/access/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key }),
    });
    $("ask").hidden = true;
    $("said").textContent =
      status === "approved"
        ? `Your email (${email}) is verified. Your account already has access.`
        : `Your email (${email}) is verified. An admin can now review your request and grant you access.`;
    $("next").hidden = false;
  } catch (error) {
    $("problem").textContent = error.message;
    $("confirm").disabled = false;
  }
});

try {
  const { email } = await call(`/_fabric/access/verify/check?${new URLSearchParams({ key })}`);
  $("mail").textContent = email;
  $("ask").hidden = false;
} catch (error) {
  $("problem").textContent = error.message;
  $("next").hidden = false;
}
