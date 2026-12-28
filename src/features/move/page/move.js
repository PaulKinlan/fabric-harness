// Moves an app with Cloudflare's deploy button. The codes are after the # in this page's address, so no server sees them, and a reload keeps them.
const SOURCE = "https://github.com/PaulKinlan/fabric-harness"; // The button takes only public repositories on GitHub and GitLab.
const $ = (id) => document.querySelector(`#${id}`),
  codes = new URLSearchParams(location.hash.slice(1)),
  move = codes.get("code") ?? "";

if (!URL.canParse(move) || !new URL(move).hash) $("nothing").hidden = false;
else {
  if (!codes.get("setup")) {
    codes.set("setup", Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => byte.toString(16).padStart(2, "0")).join(""));
    history.replaceState(null, "", `#${codes}`);
  }
  $("setup-code").value = codes.get("setup");
  $("deploy").href = `https://deploy.workers.cloudflare.com/?url=${encodeURIComponent(SOURCE)}`;
  $("steps").hidden = false;
}
$("setup-code").addEventListener("focus", () => $("setup-code").select());
$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(codes.get("setup"));
    $("copy").textContent = "Copied";
  } catch {
    $("setup-code").focus(); // It is selected then, to copy by hand.
  }
});
$("finish").addEventListener("submit", (event) => {
  event.preventDefault();
  const typed = $("site").value.trim(),
    address = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`,
    site = URL.canParse(address) ? new URL(address) : null;
  // The codes go there, so not over a connection that others can read.
  if (!site || (site.protocol !== "https:" && location.protocol === "https:")) return void ($("problem").textContent = "That isn't the address of a site. Cloudflare shows it when the site is deployed, and it often ends in workers.dev.");
  if (site.hostname === location.hostname && site.port === location.port) return void ($("problem").textContent = "That is this site. Use the address of the new one.");
  location.assign(`${site.origin}/_fabric/sign-in?setup#${new URLSearchParams({ code: codes.get("setup"), bring: move })}`);
});
