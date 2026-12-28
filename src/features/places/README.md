# The way around

The menu at the edge of an app, and the bar on the site's own pages, show the same places. A feature adds one with `links` in its `server.js`. `src/core/features.js` lists the fields.

- The server puts the bar into every page of our own that `visit.page()` sends, except for the edit page, which has the menu.
- An app's own code can read what its menu gets. So Admin is in an app's menu only for an admin who owns that app.
- A page that changes what waits dispatches `selvedge-waiting` on `document`, and one that changes who is here `selvedge-who`. The bar then asks again.
- A site with one app has no places, and no bar.
