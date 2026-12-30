# Design: Selvedge hosts itself

Written on 28 December 2026. Paul asked for it that day: "the homepage and the infra should be managed through an artifact and updated and deployed via it". It is step 4 of [the design for forks](own-infrastructure.md).

## How it works

    push with an admin's git password ─┐
    the homepage's agent ──────────────┼─> selvedge in Artifacts ─> Cloudflare's build and tests ─> fabric.codes
    a merge on GitHub ─────────────────┘            │
                                                    └─> GitHub, within about 15 minutes

- **The repository** is `selvedge` in Cloudflare Artifacts. `https://fabric.codes/_fabric/git` serves it, and anyone can clone it.
- **Admins push to it** with a git password from `/admin`. An admin can have several, each with a name, such as one for each agent or program, and can revoke one without touching the others. The page shows when each was made and last used, but never the password again. None of them work once their admin isn't one.
- **Cloudflare builds it** after each change of `main`, with `npm run build:live` and then `npx wrangler deploy --env live`. When a test fails, the live version stays, and `/admin` shows that the newest version isn't live yet.
- **The tests there** are the ones that need no browser. The others run before a push, with `npm test`.
- **The homepage's agent** commits to the same repository. Its changes are live at once, as before, and the build that follows brings the server to the same commit.
- **GitHub is a copy, and still takes pull requests.** The action in `.github/workflows/sync.yml` runs after each merge and every 15 minutes. It sends what is new on GitHub to the site, and takes in what is new on the site. When both changed the same lines it stops, and someone has to merge them by hand.

## Switching over

Paul switched fabric.codes over on 28 December 2026. For another site, the order matters, because a push to Artifacts that GitHub doesn't have would keep the next build from GitHub out of the repository.

1. Deploy a version that has this.
2. At `/admin`, make a git password for GitHub. Save it in the GitHub repository as an Actions secret called `SELVEDGE_GIT_PASSWORD`.
3. Check that the action ran, and that both repositories have the same newest commit.
4. In Cloudflare, open the Worker `selvedge`, then Settings and Builds. Disconnect GitHub. Connect the Artifacts repository `selvedge` in the namespace `selvedge`, with `npm run build:live` as the build command and `npx wrangler deploy --env live` as the deploy command.
5. Push a small change to the site's repository, and see it go live and arrive on GitHub.

To go back, disconnect Artifacts and connect GitHub again.

## When something breaks

- **A bad version is live.** In Cloudflare, roll the Worker back to the version before. Then push a fix.
- **The site's own git address doesn't answer,** so nobody can push through it. Make a token for the repository in Cloudflare Artifacts, and push to its address there.
- **A build fails.** Its log is in Cloudflare, under the Worker's builds. Push a fix on top.

## The agent and the server's code

Paul decided on 28 December 2026 that the site's own agent may change the server's code, that each change goes live only after an admin approves it, and that the tests of a change run on Cloudflare. On 29 December Paul chose a container for them, because Cloudflare's builds refuse a token that can only read the repository. The code is in `src/features/changes/`.

1. An admin asks for a change to Selvedge itself under **Change this app** on the homepage. The box in the middle of that page makes a new app, whose agent has only that app's files, and says so. The agent works on a copy in the browser, and sends it to a branch `change/…` of the site's repository.
2. The Durable Object `Tests`, one for each commit, starts a container, which clones the repository and runs `npm run build:live` on that commit. That runs the tests that need no browser. It keeps whether they passed, and the end of the log.
3. At `/admin/changes` the admin sees each file that changed and how the tests went. **Approve** is there only when they passed for exactly that version. It merges the branch into `main`, which is then tested again and deployed like any other push. **Discard** deletes the branch.

Anyone who can clone the repository can read the branches.

### What keeps it safe

- The container gets no token, no secret and none of the site's bindings, so a harmful change finds nothing there to deploy with.
- It has no network, except for two made-up hosts that the Worker answers (`Reach` in `objects.js`): Selvedge's repository, only to read, and packages from npm. The packages of the live version are in the image, so npm is asked only when a change has others.
- It is thrown away after each run, and after 10 minutes at most.
- Cloudflare's builds would run a branch's scripts with a token. So before each push the server asks Cloudflare, and refuses while **Builds for Preview branches** is on. The one exception is a build token that someone checked can't deploy (`BUILDS_TEST_TOKEN`).
- The agent has no tool to approve. Approving needs an admin's session and a press on the page.
- A change could weaken its own tests, or say that they passed. The page says so when a change touches tests, `scripts/`, `package.json` or `wrangler.jsonc`, and an admin has to read those.
- An approved change can do whatever the server can. The tests don't show that it is harmless, so read it.

### Apps and forks are never built

Paul decided on 28 December 2026 that this is for Selvedge's own code only. Cloudflare builds just the repository `selvedge`, which is the one that the Worker is connected to. An app's repository is a separate one, also when it is a fork, so a push there starts no build and runs no tests, and the Worker has no code that would start one. Don't connect an app's repository to a build in this account: anyone can make an app, and a build would run whatever is in it.

### Setting it up

A deploy of the live site builds the container's image (`src/features/changes/container/`), so it needs Docker, which Cloudflare's builds have. The Workers Paid plan has some use of containers in it, and more costs a little. A run takes under a minute of a container with 2 processors.

The site also needs to see whether Cloudflare would build a branch. Until then the agent is told so, and pushes nothing.

1. In Cloudflare, under My Profile, API Tokens, make a custom token for this account with only **Workers Builds Configuration: Read**. It must be a token of a person, because the builds don't take an account's own tokens.
2. In the Worker's settings, under Variables and Secrets, add two secrets: `BUILDS_TOKEN` with that token, and `BUILDS_ACCOUNT` with the account's id. `BUILDS_WORKER` in `wrangler.jsonc` is the Worker's tag.
3. Under Settings, Builds, turn off **Builds for Preview branches**.

## Not tried yet

- Whether a commit by the Worker itself starts a build, as a push through the site does.
- The action on GitHub with a change that GitHub doesn't have yet. GitHub doesn't let it bring in changes to files in `.github/workflows/`, so make those on GitHub.
- The container on Cloudflare itself. On a computer with Docker, a good change passed, a bad one failed, and one with other packages installed them.
