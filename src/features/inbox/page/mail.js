// The page that the mail to a Reply-To address links to. Opening it decides nothing, because mail programs open links by themselves.
const $ = (id) => document.querySelector(`#${id}`);
const key = new URLSearchParams(location.search).get("key") ?? "";
async function call(address, given) {
  const response = await fetch(address, given),
    answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}
const say = (yes) => async () => {
  $("problem").textContent = "";
  $("yes").disabled = $("no").disabled = true;
  try {
    await call("/_fabric/inbox/mail", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, yes }) });
    $("said").textContent = yes ? "Answers from this app now come by mail. Each one has a link to stop them." : "You get no more mail from here.";
    $("ask").hidden = true;
  } catch (error) {
    $("problem").textContent = error.message;
  }
  $("yes").disabled = $("no").disabled = false;
};
$("yes").addEventListener("click", say(true));
$("no").addEventListener("click", say(false));
try {
  $("mail").textContent = (await call(`/_fabric/inbox/mail/asked?${new URLSearchParams({ key })}`)).mail;
  $("ask").hidden = false;
} catch (error) {
  $("problem").textContent = error.message;
}
