# Selvedge

A blank page with an agent built in. Ask for an app, and the page becomes it. You can keep changing the app by talking to it, or by pushing to its git repository, and anyone can make a copy of their own.

The agent is made of plugins on [Cordis](https://github.com/cordiverse/cordis), the framework under DeepSeek Harness, with our own loop. A second one, on pi, was there until 28 December 2026. [The design](docs/design.md) compares the two.

It runs at https://fabric.codes, and on your own computer.

## Try it

You need Node 22 or newer.

    npm install
    npm run dev

Open http://localhost:8787, say what you want, and pair your own agent or connect a model account when it asks. Your key stays in [llmchannel.dev](https://llmchannel.dev/), which works with DeepSeek, OpenRouter and others. Each app gets an address such as `http://<id>.localhost:8787`. Chrome and Firefox find those by themselves.

`npm test` runs everything in local copies of Cloudflare's services, with a scripted model. The browser tests need Playwright and its Chromium.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/core/` | The Worker, one Durable Object for each app, and the tab at the edge of an app's pages |
| `src/features/` | Everything else that the server does, with a folder for each: its addresses, pages, tables and tests |
| `templates/` | What a new app starts with. `blank/` is a new app, with the agent in it. `home/` is the start page, which is an app that anyone can copy |
| `tests/` | The core's tests, and what all tests use |
| `docs/` | [The brief](docs/brief.md), [the questions](docs/open-questions.md) and the designs |

[CONTRIBUTING.md](CONTRIBUTING.md) says how to add a feature.

## The live site

It runs at https://fabric.codes, from the `live` part of `wrangler.jsonc`. It is built from its own repository, `selvedge` in Cloudflare Artifacts, and [hosts itself](docs/self-hosting.md): each push to `main` there is built and tested, and then goes live. A merge on GitHub is sent there within a minute or so. The tests that need a browser don't run in that build, so run `npm test` before a merge. The site needs:

- A proxied `AAAA` record for `*` to `100::`, because each app has a subdomain. Wrangler adds the routes.
- The Workers Paid plan, which running the apps' code needs.
- An AI Gateway called `selvedge` for people who start on the site's own account. The Worker stops at a number of dollars a day, which admins set.
- A secret called `ADMIN_CODE`, for the first admin.
- The domain set up for Email Sending in Cloudflare, for [answers by mail](src/features/inbox/README.md).
- On the live site, new apps and the site's model require an approved account: people create a passkey, verify their email address and name at `/_fabric/access`, and an admin approves them at `/admin/access`. `NEW_APPS_WHO`, `NEW_APPS_EACH` and `NEW_APPS_ALL` in `wrangler.jsonc` are where those start, `NEW_ACCOUNTS_EACH` limits new passkeys for each address, and [admins](src/features/admin/README.md) change the first three at `/admin`.

Each app's repository is a fork of `selvedge`. `https://fabric.codes/_fabric/git` serves it.

[Admins](src/features/admin/README.md) have a page of their own, and can change [the homepage](src/features/homepage/README.md).

## On your own Cloudflare

An app's repository is a whole site for that one app. You need Node 22 and a Cloudflare account on the Workers Paid plan. In the app's menu, choose “Move to your own Cloudflare”. It leads to Cloudflare's deploy button, which needs no command line, and gives you these commands with a code that brings the app's data:

    git clone https://<id>.fabric.codes/_fabric/git my-app
    cd my-app
    npm install
    npm run deploy -- --bring '<move code>'

The last one prints a link that makes you the owner. After that, `npm run deploy` puts a changed server live. To take what was changed on the site into your clone, `git pull` from `https://<your site>/_fabric/git` first. If you lose your passkey, save a new secret called `SETUP_CODE`, and open `/_fabric/sign-in?setup`. [The design](docs/own-infrastructure.md) has the details.

The button copies this repository to your GitHub or GitLab, and Cloudflare deploys that copy after each push. The app itself comes into the site's own repository in Artifacts, not into that copy.

A clone of this repository deploys in the same way, as a blank page. `npm run dev:one` runs such a site on your own computer. Self-hosted forks start private (`PRIVATE: "on"`): only the owner and approved accounts can open the app, read its source, or clone its git repo. The owner toggles privacy and approves requests from **Access & privacy** in the app's menu (`/_fabric/access/admin`). On a multi-app site, `NEW_APPS_WHO` defaults to `"approved"` and `PRIVATE` can be turned on at `/admin/access`.

## Licence

[Apache 2.0](LICENSE).
