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

Paul decided on 28 December 2026 that the site's own agent may change the server's code, and that each change goes live only after an admin approves it. This is the next pull request, and isn't built yet. The plan:

1. An admin asks the agent for a change to Selvedge itself. It works in a branch of the repository, and not in `main`.
2. The tests run on that branch.
3. The admin sees what changed and whether the tests passed, and approves it or not. Approving puts it on `main`, which is then built like any other push.

A build runs the repository's own scripts with a token that can deploy. So a branch that nobody approved must not be built with that token.

## Not tried yet

- A build from Artifacts, and whether every push to it starts one, also a commit by the Worker itself.
- The tests inside Cloudflare's build.
- The action on GitHub. GitHub doesn't let it bring in changes to files in `.github/workflows/`, so make those on GitHub.
