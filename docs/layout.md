# Design: a folder for each feature

Written on 28 December 2026. Paul chose the approach and approved the design that day. The code moved the same day. [CONTRIBUTING.md](../CONTRIBUTING.md) says how to add a feature.

## Why

Several people and agents change Selvedge at the same time. Each feature has to edit the same few files, so their branches conflict. When the admin area met the homepage that visitors can copy, the conflicts were in `worker.js`, `README.md` and `tests/model-worker.js`. The dashboard, pairing, editing the homepage and moving an app all need `worker.js` as well, and most need `accounts.js` or `app.js`.

Every app is a git fork of this repository. So the layout also decides how easily an app that was moved out can take in a newer Selvedge.

**Goal:** a new feature adds a folder and edits no file that another feature edits. **Not a goal:** any change to what the site does, to its addresses, or to what is stored.

## The layout

    src/
      core/                 what every feature uses, and rarely changes
        worker.js           finds the site or app, and hands the request to a feature
        features.js         puts the features together, and stops when two clash
        visit.js            one request: who is here, cookies, addresses and pages
        routes.js           the core's own addresses
        app.js              an app: its files, versions, working copy and undo
        accounts.js         people and sessions
        meter.js            counts for limits
        edge/               the tab at the edge of an app, and its menu
      features/
        admin/              /admin, admins, what is shown there
        sign-in/            passkeys, and going from the site into an app
        site-model/         the site's own model, its limits and its costs
        copies/             new apps, forks and copies from other sites
        git/                /_fabric/git and git passwords
        homepage/           the first page, and admins changing it
        move/               moving an app to another site
        own-site/           a site with one app
    templates/              what a new app starts with, and the homepage

A feature's folder holds what it needs of these, and nothing else has to know that it exists:

| File | What it gives |
| --- | --- |
| `server.js` | Its addresses, its methods and tables in the `App`, `Accounts` and `Meter` objects, and its part of what `/_fabric` tells agents |
| `edge.js` | Its lines in the menu of an app, and what it offers before a model account |
| `page/` | Its pages, scripts and styles |
| `objects.js` | Durable Object classes of its own |
| `README.md` | What running it needs |
| `*.test.mjs` | Its tests |

## Rules

- **The build finds the folders** and writes the list to `dist/`, which isn't in git. Nobody edits a list.
- **Two features can't claim the same address, method or table.** The build stops and names both. So a clash that git can't see is found before a deploy.
- **The core does the checks.** A POST from another site's page is refused before a feature gets it, unless the feature says that the address is for outside agents. An app's own code never gets an address under `/_fabric`.
- **A feature uses the core and other features' methods**, and doesn't import another feature's files. It can also hear what happens in an object (`on`), and give lists for another feature (`gives`).
- **Order never matters.** Where it shows, as in the menu, a feature gives a number for its place.
- **Each feature has its own tables.** One feature doesn't change another's.

## Shared files that stay

| File | What keeps conflicts small |
| --- | --- |
| `README.md` | Says what Selvedge is and how to run it. The rest goes to the features |
| `docs/` | One file for each design. `design.md` gets no new sections |
| `wrangler.jsonc` | A feature's own settings have defaults in its folder. Only bindings and the live site's values are here |
| `package.json` | Rarely changes. After a conflict in the lock file, run `npm install` again |
| `tests/` | The core's tests, and what all tests use. Each site in a test gets a free port, so the files run at the same time |

An `AGENTS.md` at the top would tell agents these rules, but every app replaces that file with its own. So they go into `CONTRIBUTING.md`.

## Forks and updates

- A fork that changes the server adds a folder in `src/features/`. An update from Selvedge doesn't touch that folder, so it merges without conflicts there.
- `app/`, `agent/` and `AGENTS.md` at the top belong to the fork. Selvedge itself has no files there, so an update never changes them.
- So the homepage stays in `templates/home/`. This differs from `own-infrastructure.md`, which moves it to `app/` and `agent/`. In a simulation with git, every fork then conflicted when it took in a later change to the homepage. In `templates/home/` the same merge was clean.
- A better agent in `templates/` doesn't reach a fork's own `agent/` by itself, as today.

## Approaches considered

1. **A folder for each feature, found by the build (chosen by Paul).** Most work to set up, and a reader has to know how features are found.
2. **Smaller files with one list of addresses, kept by hand.** Simpler to follow, but two new features still meet in the list.
3. **Keep the layout and take turns.** No work, but everything lands one after the other.

## How it lands

1. After the pull request that lets admins change the homepage, because it is nearly done and edits the same files.
2. As one pull request that only moves code, merged quickly, while no other branch has unmerged changes to these files.
3. Work that started before it moves its new files into a folder of its own, and drops its lines in the shared files.

## Ready when

1. All tests that passed before the move pass after it. Only imports and file places in them change.
2. Every address answers as before, and existing accounts and apps still open.
3. Two trial branches that each add a feature with an address, a table, a menu line and a page merge with each other without a conflict, and both work.
4. A fork with a feature of its own takes in a newer Selvedge without a conflict.
5. Two features with the same address stop the build.
