# Copies

Makes new apps: a blank one (`POST /_fabric/start`), a fork of the homepage or an app (`POST /_fabric/fork`), and a copy of an app on a site of its own (`POST /_fabric/copy`). A copy of an app on this site is made the same way, at `/_fabric/copy?app=<id>`, after someone signs in.

## Who can make one, and how many

These live in the Meter called `all` (`newApps` and `changeNewApps`), and admins change them at `/admin`. The `NEW_APPS_WHO`, `NEW_APPS_EACH` and `NEW_APPS_ALL` vars in `wrangler.jsonc` count only until an admin changes them.

- `who` is `anyone`, `account` (people need an account, made with a passkey), `approved` (people need a passkey, a verified email and admin approval via `src/features/access`), or `nobody`. When an account is needed and the visitor has none, the server refuses with 401 and `signIn`: the sign-in page, with `?back=` for the page to come back to. When approval is needed and the signed-in account isn't approved, the server refuses with 403 and `requestAccess` (`/_fabric/access`).
- `each` is how many new apps a day each account, or each visitor's address when nobody is signed in, can make. `all` is the same for everyone together. Both are counted in the Meter called `apps`, with the keys `acct:<id>`, `ip:<hash>` and `everyone`. Either being 0 turns new apps off, as `nobody` does, with a 403.

A guarded check runs before anything else the request would do: it reads the settings and the request's account, then the body, a copy, or another site. It is read once per request (`allowed`), and `makeApp` takes what it gave.

## Signing in on the way

The account cookie is for the main site's address only, so an app's page that asks for a new app is always refused when `who` is `account`, and sent to the sign-in page. The sign-in page:

- returns to `/_fabric/copy?app=<id>` (or `?from=<site>`) for a copy of an app, where the page then makes it;
- returns to the first page for a blank one. The wish goes with the person in the `#wish=` part of the address (a copy of the first page is another address, so this is what carries it), and for the first page itself also in `sessionStorage` as `{ flow: "start", text, files }`. `templates/home/app/home.mjs` fills the box and sends it again by itself. The homepage's own chat keeps `{ flow: "chat", … }` there, and `src/features/homepage/page/edge.js` takes it up again.

`src/features/sign-in/back.js` is the allow list for `back`: a path under `/_fabric/` only.

## A paired agent

A paired agent that makes an app for its person (`make_app`, `src/features/pairing/tools.js`) asks as if that person were signed in: a Visit of its own, with `account` set (`Visit.to`), with no session made. So the account gate and the account's `each` limit both count it.

New passkeys are counted by the Meter called `sign-in`: `NEW_ACCOUNTS_EACH` a day for each visitor's address, so that one visitor can't make account after account to go past `each`.
