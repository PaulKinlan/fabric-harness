// The main site's homepage is an app too. The admins own it together, in an object of its own (features/homepage).
export const HOMEPAGE = "home";
/** Whether an agent may change `app`. `also` has what its person added later. All of someone's apps don't include the homepage, because that isn't theirs alone. */
export const reaches = ({ app: only, also }, app) => only === app || also.includes(app) || (!only && app !== HOMEPAGE);
// A site with one app has everything at one address.
export const siteOf = (visit) => (visit.env.HOME ? visit.home : visit.url.origin);
export const addressOf = (visit, app) => (visit.env.HOME ? (app === HOMEPAGE ? visit.home : visit.appAt(app)) : visit.url.origin);
