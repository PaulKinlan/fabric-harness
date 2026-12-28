// The site's places, at the top of the menu.
function places({ state, make }) {
  const shown = state.places.filter((one) => !one.bar);
  if (!shown.length) return;
  const links = new Map(shown.map((one) => [one.href, make("a", { href: one.href, class: one.under && "under", "aria-current": one.href === location.href && "page" }, one.text)]));
  if (shown.some((one) => one.counts))
    fetch("/_fabric/places/waiting")
      .then((answer) => answer.json())
      .then((waiting) => {
        for (const [href, n] of Object.entries(waiting)) if (n) links.get(href)?.append(" ", make("span", { class: "count" }, n));
      })
      .catch(() => {}); // The links work without the numbers.
  return make("nav", { "aria-label": "Site", class: "places" }, ...links.values());
}
export default [{ home: true, for: "both", in: "places", place: 10, show: places }];
