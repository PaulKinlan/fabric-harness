# Design: Selvedge hosts itself

Written on 28 December 2026. Paul asked for it that day: "the homepage and the infra should be managed through an artifact and updated and deployed via it". It is step 4 of [the design for forks](own-infrastructure.md).

## How it works

    push with an admin's git password ─┐
    the homepage's agent ──────────────┼─> selvedge in Artifacts ─> Cloudflare's build and tests ─> fabric.codes
    a merge on GitHub ─────────────────┘            │
                                                    └─> GitHub, within about 15 minutes

- **The repository** is `selvedge` in Cloudflare Artifacts. `https://fabric.codes/_fabric/git` serves it, and anyone can clone it.
- **Admins push to it** with a git password of their own, from `/admin`. The password ends when someone removes it, or is no longer an admin.
- **Cloudflare builds it** after each change of `main`, with `npm run build:live` and then `npx wrangler deploy --env live`. When a test fails, the live version stays, and `/admin` shows that the newest version isn't live yet.
- **The tests there** are the ones that need no browser. The others run before a push, with `npm test`.
- **The homepage's agent** commits to the same repository. Its changes are live at once, as before, and the build that follows brings the server to the same commit.
- **GitHub is a copy, and still takes pull requests.** The action in `.github/workflows/sync.yml` runs after each merge and every 15 minutes. It sends what is new on GitHub to the site, and takes in what is new on the site. When both changed the same lines it stops, and someone has to merge them by hand.

## Switching over

Paul switched fabric.codes over on 28 December 2026. For another site, the order matters, because a push to Artifacts that GitHub doesn't have would keep the next build from GitHub out of the repository.

1. Deploy a version that has this.
2. At `/admin`, make a git password. Save it in the GitHub repository as an Actions secret called `SELVEDGE_GIT_PASSWORD`.
3. Check that the action ran, and that both repositories have the same newest commit.
4. In Cloudflare, open the Worker `selvedge`, then Settings and Builds. Disconnect GitHub. Connect the Artifacts repository `selvedge` in the namespace `selvedge`, with `npm run build:live` as the build command and `npx wrangler deploy --env live` as the deploy command.
5. Push a small change to the site's repository, and see it go live and arrive on GitHub.

To go back, disconnect Artifacts and connect GitHub again.

## When something breaks

- **A bad version is live.** In Cloudflare, roll the Worker back to the version before. Then push a fix.
- **The site's own git address doesn't answer,** so nobody can push through it. Make a token for the repository in Cloudflare Artifacts, and push to its address there.
- **A build fails.** Its log is in Cloudflare, under the Worker's builds. Push a fix on top.

## The agent and the server's code

Paul decided on 28 December 2026 that the site's own agent may change the server's code, that each change goes live only after an admin approves it, and that the tests of a change run on Cloudflare. The code is in `src/features/changes/`.

1. An admin asks for a change to Selvedge itself under **Change this app** on the homepage. The box in the middle of that page makes a new app, whose agent has only that app's files, and says so. The agent works on a copy in the browser, and sends it to a branch `change/…` of the site's repository.
2. Cloudflare builds that branch with `npm run build:live`, which runs the tests that need no browser.
3. At `/admin/changes` the admin sees each file that changed and how the tests went. **Approve** is there only when they passed for exactly that version. It merges the branch into `main`, which is then tested again and deployed like any other push. **Discard** deletes the branch.

The branches are all that is kept. Anyone who can clone the repository can read them.

### What keeps it safe

- A build runs the branch's own scripts. So the server asks Cloudflare before each push, and refuses when a branch would be built with any token but the one that an admin checked (`BUILDS_TEST_TOKEN`), when branches aren't built, or when their build doesn't run the tests.
- The build of a branch first looks at what it was given, and stops when its token can see the account's Workers, can make tokens for the repositories, or its clone can push to `main` (`scripts/powers.mjs`). This finds a wrong setup with the first harmless change. It is no guard against a harmful one, which could take the check out.
- The agent has no tool to approve. Approving needs an admin's session and a press on the page.
- A change could weaken its own tests. The page says so when a change touches tests, `scripts/`, `package.json` or `wrangler.jsonc`, and an admin has to read those.
- An approved change can do whatever the server can. The tests don't show that it is harmless, so read it.

### Apps and forks are never built

Paul decided on 28 December 2026 that this is for Selvedge's own code only. Cloudflare builds just the repository `selvedge`, which is the one that the Worker is connected to. An app's repository is a separate one, also when it is a fork, so a push there starts no build and runs no tests, and the Worker has no code that would start one. Don't connect an app's repository to a build in this account: anyone can make an app, and a build would run whatever is in it.

### Setting it up

Until this is done, the agent is told that changes can't be tested, and pushes nothing.

1. In Cloudflare, under My Profile, API Tokens, make a custom token for this account with only **Workers Builds Configuration: Read**. It must be a token of a person, because the builds don't take an account's own tokens.
2. In the Worker's settings, under Variables and Secrets, add two secrets: `BUILDS_TOKEN` with that token, and `BUILDS_ACCOUNT` with the account's id.
3. Under Settings, Builds, Previews Base, choose **Create new token** as the API token, `npm run build:live` as the build command, and `echo Tested` as the Preview command. Cloudflare has a list of its own for the tokens of builds. The one from step 1 isn't in it, and those that are there can deploy.
4. The new token can deploy too, at first. Under My Profile, API Tokens, edit it, remove all its permissions, and add only **Workers Builds Configuration: Read** and **Artifacts: Read**. Without the second, Cloudflare stops the build before it starts ("cannot authenticate with Cloudflare Artifacts", seen on 28 December 2026). **Artifacts: Edit** must not be there, because it makes tokens that push to `main`.
5. Put its id in `wrangler.jsonc`, under `env.live.vars`, as `BUILDS_TEST_TOKEN`. `/admin/changes` shows the id. The site can't ask Cloudflare what a token may do, so this says that someone looked.
6. Only then turn on **Builds for Preview branches**. A branch keeps the settings from when it was first built, so the order matters.

A change's code can read the token of step 3 while it is built. With it, someone can read the build settings and logs of the account, and change nothing.

## Not tried yet

- Whether a commit by the Worker itself starts a build, as a push through the site does.
- The action on GitHub with a change that GitHub doesn't have yet. GitHub doesn't let it bring in changes to files in `.github/workflows/`, so make those on GitHub.
- A build of a branch with a token that can only read. The first one should be of a harmless change, to see that `scripts/powers.mjs` finds nothing.
