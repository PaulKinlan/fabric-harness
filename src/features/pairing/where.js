// A site with one app has everything at one address.
export const siteOf = (visit) => (visit.env.HOME ? visit.home : visit.url.origin);
export const addressOf = (visit, app) => (visit.env.HOME ? visit.appAt(app) : visit.url.origin);
