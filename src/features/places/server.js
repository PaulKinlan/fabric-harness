// The way around the site: the same places in the menu at the edge of an app, and in the bar on the site's own pages.
// Each feature says what its places are, in `links` (src/core/features.js).
import { unwrap } from "../../core/core.js";

/** Who is here, with `admin` only where that can be told. An app's own code can read what its menu gets, so an app learns that someone is an
 * admin only when it is their own. */
async function whoIsHere(visit, isOwner) {
  if (!visit.app) return visit.account();
  const who = await visit.who();
  if (!who || !(await isOwner())) return who;
  if (visit.id === "home") return { ...who, admin: true }; // Only admins are its owners.
  return visit.accounts.person(who.id); // Null for a draft, whose owner has no account yet.
}
const ownerOf = (visit) => async () => unwrap(await visit.app.state(await visit.me())).owner;

function placesFor(visit, user) {
  if (!visit.env.HOME) return [];
  const at = (href) => new URL(href, visit.home).href;
  return [{ href: at("/"), text: "Home" }, ...(user ? visit.site.linksFor(user) : []).map(({ href, under, ...link }) => ({ ...link, href: at(href), ...(under && { under: at(under) }) }))];
}
const places = async (visit) => placesFor(visit, await whoIsHere(visit, ownerOf(visit)));

/** How much waits at each place, by its address. It takes longer than the places, so it is asked for on its own. */
async function waiting(visit) {
  if (!visit.env.HOME) return {};
  const user = await whoIsHere(visit, ownerOf(visit));
  return Object.fromEntries((await visit.site.waitingFor(user, visit)).map(([href, n]) => [new URL(href, visit.home).href, n]));
}

const addresses = { "GET /_fabric/places": places, "GET /_fabric/places/waiting": waiting };
export default {
  site: addresses,
  app: addresses,
  state: async (visit, state) => ({ places: placesFor(visit, await whoIsHere(visit, () => state.owner)) }),
};
