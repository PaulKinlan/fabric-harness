# The dashboard

`/_fabric/dashboard` shows someone who signed in what they have here. Paul chose on 28 December 2026 what it covers: apps, usage and account.

- **Apps:** open, edit, rename and delete. Each says how many views its pages had in the last 7 days. Deleting takes the app's repository, versions and data, for good. Copies of it stay, because a fork in Artifacts is a repository of its own.
- **Usage:** today's free questions, out of the limit for each account, and each app's questions in the last 30 days. It reads what the site's model counts and keeps no numbers of its own. Someone who is signed in is counted by account, also in an app that they started and haven't saved. Only people who aren't signed in are counted by IP address, and their questions aren't on the page. The page also says that a copy can't use the site's model. What goes through someone's own account at llmchannel.dev isn't known here.
- **Account:** passkeys. Losing the only one loses the account, so people can add more. Removing one also signs out the person's other devices, on the main site and in their own apps. The last one can't be removed.

- **Paired agents:** a list, and Disconnect. They come from `/_fabric/agents`, which pairing owns. On a site without that address, the section is hidden.

The passkey methods are in `sign-in/passkeys.js`, because the passkeys are its table.

Visits and errors are kept by each app (`App.noteVisit` and `App.noteFailure` in `src/core/app.js`), not here: the owner sees them in the app's menu, and visitors are only counted, not known. A site with one app has no dashboard yet, so its owner can't add a passkey there. The setup code gets them back in.
