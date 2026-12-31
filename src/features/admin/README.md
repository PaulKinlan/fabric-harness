# Admins

https://fabric.codes/admin shows every account and app, and what the site's model costs by day, account and app. Admins choose the model, turn it off, set its limits, and make other accounts admins. They also choose who can make new apps — anyone, only people with an account (a passkey), only people an admin approved (after verifying their email and name at `/_fabric/access`), or nobody for now — and how many new apps a day each account or visitor, and everyone together, can make; a limit of 0 turns them off, as nobody does. Access requests are reviewed at `/admin/access`. They can also make a git password there, to push to [the site's own repository](../../../docs/self-hosting.md). The `SITE_` and `NEW_APPS_` settings in `wrangler.jsonc` count only until an admin changes them, and `NEW_ACCOUNTS_EACH` there caps the new passkeys one visitor's address can make in a day.

To become the first admin, make a code of at least 20 characters, for example with `openssl rand -hex 16`, and save it with `npx wrangler secret put ADMIN_CODE --env live`. Then sign in, open `/admin` and enter it. A code works once. If every admin loses their passkey, save a new one.

**Errors in apps** lists what failed in people's apps, which [problems](../problems/README.md) keeps.

The page also shows **Recent actions**: changes to the model, limits, admins and git passwords, and apps that their owners deleted, kept for a year (the newest 500) in the `audit` table. When a day has used 80% of its dollars or questions, a note appears above today's spending once, from the `alerts` table.
