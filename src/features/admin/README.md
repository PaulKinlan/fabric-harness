# Admins

https://fabric.codes/admin shows every account and app, and what the site's model costs by day, account and app. Admins choose the model, turn it off, set its limits, and make other accounts admins. They can also make a git password there, to push to [the site's own repository](../../../docs/self-hosting.md). The `SITE_` settings in `wrangler.jsonc` count only until an admin changes them.

To become the first admin, make a code of at least 20 characters, for example with `openssl rand -hex 16`, and save it with `npx wrangler secret put ADMIN_CODE --env live`. Then sign in, open `/admin` and enter it. A code works once. If every admin loses their passkey, save a new one.
