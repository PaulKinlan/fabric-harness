# Design: every app is a fork of Selvedge, and can move to your own Cloudflare

Written on 28 December 2026, and approved by Paul the same day. Points marked **(proposed)** are the author's choices. [Where it stands](#where-it-stands) says what is built.

## What Paul asked for

- People can fork an app on fabric.codes, and then easily move it to their own infrastructure.
- They take their one app, because "each app should be itself a clone and fork of the Selvedge site".
- "When a new project is created it should be built fully on top of the main project as a set of changes and a fork of the git."
- "The artifacts are the github": Cloudflare Artifacts is where the repositories live and are forked.
- "At some point this project needs to be entirely self hosting off the Cloudflare artifact for the project", with the GitHub repository as a clone of that, "or at least it pulls it all in".
- Two ways to move: a button, and `git clone` with one command. The licence is Apache 2.0.

## Today

An app's repository starts empty, and gets only `app/`, `agent/` and `AGENTS.md`. It shares no history with Selvedge or with the app it was copied from, and it doesn't have the server. So a clone of it can't run by itself. Selvedge's own repository is on GitHub and not in Artifacts.

## The repositories

    selvedge            the project: server, templates, and the homepage in templates/home/
      ├─ packing-list   a fork: the same history, then "A blank page", "Make a packing list", ...
      │    └─ camping   a fork of that fork
      └─ poll           another fork

- **The project's repository** is `selvedge` in Artifacts. `https://fabric.codes/_fabric/git` serves it, for anyone to clone.
- **The homepage is the project's own app.** Its files stay in `templates/home/`, because a fork that takes in a later homepage change would conflict if they were in `app/`. When an admin changes the homepage through its agent, that is a commit in the project's repository.
- **A new app** is an Artifacts fork of `selvedge`. Its first commit puts the blank page and the chosen agent in `app/` and `agent/`. Each request to the agent is a commit on top.
- **A copy of an app** is an Artifacts fork of that app's repository, at the version that was live.
- **Drafts (proposed).** Until someone saves an app, it stays without a repository, as now, so that strangers can't fill the account. It keeps the repository and the commit that it started from. Saving makes the fork and puts the draft's steps on top of that commit.
- **Updates.** Because the history is shared, an app can take in a newer Selvedge with `git merge`. A button for that can come later.

### What in the repository is the app

| Files | On fabric.codes | On your own Cloudflare |
| --- | --- | --- |
| `app/`, `agent/`, `AGENTS.md` | The app. The agent and the owner change them | The same |
| Everything else: `src/`, `templates/`, `scripts/`, settings | Kept and cloned, but never run. All apps share the one server | The server. A change to it works after a deploy |

The agent sees and changes only the first row (proposed). A push may change the second, which has no effect on fabric.codes, so an app can't rewrite the checks that protect it or its neighbours.

## Moving an app

The app has to be saved first. Its owner's menu gets **Move to your own Cloudflare**, which gives a move code and shows both ways. The code works once, for 24 hours. It is an address on the old site with a secret after the `#`.

**With git clone**, for developers and agents:

    git clone https://<id>.fabric.codes/_fabric/git my-app
    cd my-app && npm install
    npm run deploy -- --bring <move code>

The command deploys the Worker, makes the setup code, and prints a link that makes you the owner with a passkey.

**With the button**, without a command line:

1. **Use the button** opens `https://fabric.codes/move`, which makes a setup code to copy.
2. Press **Deploy to Cloudflare**. Cloudflare copies Selvedge from GitHub, because the button takes only GitHub and GitLab, and asks for the setup code.
3. Give our page the new site's address. It opens the new site with both codes filled in. Make a passkey there, and the app replaces the blank page.

Both codes stay after the `#` in the address, which browsers don't send to a server.

**What comes along:** the code with its whole git history, the list of steps, the data that everyone shares, and the owner's own private data. Two things stay behind (proposed): other people's private data, which the owner can't see today either, and the log for undoing data. So a step from before the move can have its code undone, but not its data.

**The app on fabric.codes stays** as it was. The two are separate from then on. Its owner makes a new passkey and connects their model account again, because browsers tie both to the address.

### The site they get

- One Worker for one app, at `<name>.<account>.workers.dev`. No domain is needed. They need the Workers Paid plan, from $5 a month, because running an app's code needs it.
- The same server with a setting for one app: `/` is the app, and signing in moves under `/_fabric/`. The agent, Undo, `/_fabric/edit` and git all work. It has the same accounts, so people can sign in to the app.
- Its repository is in their own Artifacts. A change to `app/` or `agent/` goes live at once. A change to the server needs `npm run deploy`, or connecting that repository to Cloudflare's own builds.
- A deploy never replaces an app that was changed on the site.
- The site's own model account is off. The owner connects theirs through llmchannel.dev.
- **Private by default.** `PRIVATE` starts as `"on"` at the top of `wrangler.jsonc`, so only the owner and accounts they approve can open the app, read `/_fabric/source`, or clone `/_fabric/git` (unless using a git password or paired agent token). Without `EMAIL`/`MAIL_FROM`, access requests skip email verification and appear in **Access & privacy** (`/_fabric/access/admin`) marked unverified; the owner can also toggle privacy off there.
- **When a visitor makes a copy (proposed),** the copy runs on fabric.codes, which imports it from the site's git address. One Worker on `workers.dev` has no more addresses to give out. The visitor can then move their copy in the same way. A setting turns this off.

## Self-hosting the project

1. **GitHub leads (first).** The project's repository goes into Artifacts, and each deploy brings it up to date from GitHub. Apps fork from it.
2. **Artifacts leads.** Pushes and the homepage's agent change the Artifacts repository. Cloudflare's builds can deploy from an Artifacts repository on each push, so fabric.codes is then built from its own repository. GitHub pulls the changes in, and stays public because the button needs it.

Until step 2, a deploy merges what admins changed on the homepage with what comes from GitHub. When both changed the same lines, the admins' homepage stays. GitHub takes in their changes through an action. [The design for step 2](self-hosting.md) has the details.

## Approaches considered

1. **Real forks of one repository (chosen, Paul's words).** Complete, can take updates, and history shows where an app came from. Every repository also holds the server, about 0.25 MB today.
2. **Add the server only when someone moves.** Smaller repositories, but an app isn't a fork, and can't take updates by merging.
3. **Copy the server's files into each app without history.** Complete, but each copy goes stale with no way to merge.

## Order of work

After PR 3, which makes the homepage an app:

1. The project's repository in Artifacts, and every new app and copy as a fork of it.
2. The setting for one app, `npm run deploy`, and the move code.
3. The button.
4. Artifacts leads, and GitHub pulls.

Each is a pull request of its own. Apps saved before step 1 keep working, but have no shared history and can't be moved. There are two, both from testing.

## Where it stands

On 28 December 2026, steps 1 to 3 are built and tested on one computer, with local copies of Cloudflare's services. For the button, the test starts the new site itself, in place of Cloudflare. The tests move an app from a site with many apps to its own, change it there, deploy a changed server, and copy it back to the first site. A site with one app is what the settings at the top of `wrangler.jsonc` make, because there is no `HOME` there. `npm run dev:one` runs one locally.

How a deploy and the app's repository go together:

- The deploy has the commits of the clone. If they go on from what is in the site's repository, they are added to it, and the app changes too.
- If the site has commits that the clone doesn't, the site's repository and app stay as they are, and only the server is replaced. `git pull` from the site first brings both together.
- A deploy refuses changes that aren't committed, and a name that another Worker in the account already has.

Bringing an app works on a site that is still blank, or that was deployed from a clone of the same app, and that has no data yet.

## To check on Cloudflare

None of these has been tried.

- `fork()` in Artifacts keeps the whole history, as it does in the local copy that the tests use, and a forced push works.
- `npm run deploy` on an empty account: what wrangler says when there is no Worker with that name yet, and the address it gives.
- The button works with the `artifacts` and `worker_loaders` settings. Cloudflare's list of what it sets up names neither. An example of its own uses `worker_loaders` with the button, and Artifacts makes a namespace the first time it is used.
- The deploy after the button may put things in Artifacts and use `worker_loaders`: Cloudflare's list of what its builds' own token may do names neither. The setup code is there when the site starts.
- llmchannel.dev accepts a site at a `workers.dev` address.
- A real move from fabric.codes to a second Cloudflare account, by both ways.

## Ready when

1. A new app's `git log` shows Selvedge's history and then its own steps, and a copy shows both and its parent's.
2. A clone of an app deploys to an empty Cloudflare account, and has its code, history and data.
3. The same works with the button, without a command line.
4. A changed server file in an app has no effect on fabric.codes, and works on the person's own site.
5. An app that was moved can be copied, and that copy can be moved.
