// The bar at the top of the site's own pages. The server puts its place into each page (Visit.page), so nothing moves when it comes.
import { make } from "../../../core/edge/ui.js";

const bar = document.querySelector("#places"),
  get = async (path) => {
    const answer = await fetch(path);
    if (!answer.ok) throw new Error(`The server answered ${answer.status}`);
    return answer.json();
  };
let places = [{ href: new URL("/", location.origin).href, text: "Home" }],
  waiting = {};

const isHere = (href) => href === location.href || (!location.hash && href === location.origin + location.pathname);
// The longest address that this page is at or under. An app's pages are under none of them.
const isIn = ({ href }) => new URL(href).pathname !== "/" && `${location.origin}${location.pathname}/`.startsWith(`${href}/`);

function link({ href, text, short }, current, n) {
  return make("a", { href, "aria-current": current }, short ?? text, n > 0 && make("span", { class: "count", "aria-label": `${n} waiting` }, n));
}
function draw() {
  const top = places.filter((one) => !one.under),
    now = top.find(isIn),
    under = now ? places.filter((one) => one.under === now.href) : [],
    all = (href) => places.filter((one) => one.href === href || one.under === href).reduce((sum, one) => sum + (waiting[one.href] ?? 0), 0);
  bar.replaceChildren(
    make("div", {}, top.map((one) => link(one, one === now && (under.length ? "true" : "page"), all(one.href)))),
    ...(under.length ? [make("div", { class: "under" }, under.map((one) => link(one, isHere(one.href) && "page", waiting[one.href])))] : []),
  );
}
async function count() {
  if (!places.some((one) => one.counts)) return;
  waiting = await get("/_fabric/places/waiting");
  draw();
}
addEventListener("hashchange", draw);
document.addEventListener("selvedge-waiting", () => count().catch(() => {})); // A page dispatches this when something there was done.
// Signing in or becoming an admin on this page brings more places.
async function load() {
  places = await get("/_fabric/places");
  draw();
  await count();
}
document.addEventListener("selvedge-who", () => load().catch(() => {}));
await load().catch(() => draw());
