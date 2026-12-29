# Working on Selvedge

These rules let several people and agents work here at the same time without conflicts. [The design](docs/layout.md) says why.

An app's repository is a fork of this one, and its own rules are in `AGENTS.md`. This file is about Selvedge itself.

## Add a feature

Make a folder in `src/features/`. The build finds it, so no list has to change. It can have:

| File | What it is |
| --- | --- |
| `server.js` | Required. What the server gets from the feature. `src/core/features.js` lists every field |
| `edge.js` | Lines in the menu at the edge of an app. `src/core/edge/agent.js` says how |
| `page/` | Pages, scripts and styles. `page/x.html` is sent with `visit.page("feature/x")`. The others are at `/_fabric/page/feature/`, and each script is bundled |
| `objects.js` | Durable Object classes of its own, and entrypoints for them, and no other exports. The objects need a binding and a migration in `wrangler.jsonc` |
| `*.test.mjs` | Its tests. `npm test` finds them |
| `README.md` | What it needs to run, and what isn't clear from the code |

A small one:

    // src/features/stars/server.js
    const methods = {
      async star(secret, app) {
        const { id } = await this.who(secret);
        this.sql.exec("INSERT OR IGNORE INTO stars VALUES (?, ?)", id, app);
      },
    };

    export default {
      site: {
        "GET /stars": (visit) => visit.page("stars/stars"),
        "POST /api/star": async (visit) => (await visit.accounts.star(visit.secret, (await visit.body()).app), {}),
      },
      objects: { Accounts: { tables: "CREATE TABLE IF NOT EXISTS stars (person TEXT, app TEXT, PRIMARY KEY (person, app))", methods } },
      links: [{ place: 20, href: "/stars", text: "Stars" }],
    };

## Rules

- A feature imports from `src/core/`, and not from another feature. It can call another feature's methods on `App`, `Accounts` and `Meter`, hear what happens there with `on`, and read lists that others give with `gives`.
- Use your own tables, and don't change another feature's. The live site has data in them, so a table that exists already can only get new columns, and the old code has to work with them.
- Two features can't have the same address, method or table. The build stops and names both.
- In an app, every address is under `/_fabric/`. The others belong to the app's own code.
- A POST has to come from the site's own pages. For other programs, write `{ outside: true, run }`, and check who they are yourself.
- Change `src/core/` only for something that every feature needs. Do that in a small pull request of its own.
- Give settings a default in the feature. `wrangler.jsonc` is for bindings, and for what the live site has.
- Write a design in its own file in `docs/`, and notes on a feature in its folder.
- Don't put files in `app/` or `agent/` at the top, or an `AGENTS.md`. Those belong to each app, and every fork would conflict.

## Before a merge

Merging to `main` puts it live on fabric.codes, and only the tests that need no browser run by themselves. So merge `main` into your branch first and run `npm test`. The build packs up what is committed, so commit first too.
