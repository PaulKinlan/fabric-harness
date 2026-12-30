# Access requests & private mode

Core access control for both multi-app sites (`env.HOME`) and self-hosted single-app forks (`!env.HOME`).

- **Single-app forks** default to `PRIVATE: "on"` in `wrangler.jsonc`: only the owner and approved accounts can open the app, read `/_fabric/source`, copy `/_fabric/copy`, or clone `/_fabric/git` (unless using a git password or paired agent token). The owner manages privacy and requests at `/_fabric/access/admin` (linked from **Access & privacy** in the edge menu).
- **Multi-app sites** default to `NEW_APPS_WHO: "approved"` (viewing stays public; making apps, claiming drafts, and using the site's paid model require approval). Setting `PRIVATE: "on"` (via `wrangler.jsonc` or the toggle at `/admin/access`) gates the whole site, app subdomains, `/_fabric/source`, and `/_fabric/git` too. On `fabric.codes` (`env.live`), `PRIVATE` is `"off"` and `NEW_APPS_WHO` is `"approved"`.

## How people request access

1. Create a passkey (or sign in with an existing one).
2. Submit their name and email address at `/_fabric/access`.
   - When `EMAIL` (`send_email` binding) and `MAIL_FROM` are configured, the server sends a one-time 24-hour verification link. The request appears in **Waiting for approval** only after the user clicks **Verify my email** at `/_fabric/access/verify`.
   - When email sending isn't configured (e.g. a `*.workers.dev` fork without a custom domain), the request goes straight to **Waiting for approval** marked **Unverified (no mail)**.
3. An admin (at `/admin/access`) or single-app owner (at `/_fabric/access/admin`) grants, declines, or later revokes access.

| File | What it does |
| --- | --- |
| `server.js` | `before` private gate, routes (`site` and `one`), `Accounts` tables (`access_requests`, `access_email_checks`), `Meter` privacy setting, email verification, and manager decisions |
| `edge.js` | Adds **Access & privacy** to the owner menu on single-app sites |
| `page/access.*` | The 3-step request page at `/_fabric/access` |
| `page/verify.*` | One-time email confirmation page at `/_fabric/access/verify` |
| `page/admin.*` | Privacy toggle and approval page at `/admin/access` and `/_fabric/access/admin` |
| `access.test.mjs` | Multi-app approval flow, email verification, rate limits, audit trail, and billing-gate tests |
| `private.test.mjs` | Private-by-default single-app fork (no-email fallback + privacy toggle) and private multi-app site tests |

## Notes

- Verification emails contain no user-supplied text (such as the entered name), so the form cannot be used as a spam relay.
- Opening `/_fabric/access/verify?key=...` only reads the pending check; the user must click **Verify my email** (`POST`) to consume the link, so mail scanners cannot verify an address automatically.
- Decisions and privacy changes are recorded in the `audit` table (`access.approve`, `access.decline`, `access.revoke`, `access.privacy`).
- Rate limits are tracked in the `access-mail` meter (with email: 3/account, 3/email, 5/IP, 100/day; without email: 5/account, 10/IP, 100/day).
