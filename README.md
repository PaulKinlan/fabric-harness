# Selvedge

A blank page with an agent built in. Ask for an app, and the page becomes it. You can keep changing the app by talking to it, or by pushing to its git repository, and anyone can make a copy of their own.

There are two versions of the agent, on the same base, to find out which is the better one for an app that rewrites itself:

- **DeepSeek:** plugins on [Cordis](https://github.com/cordiverse/cordis), the framework under DeepSeek Harness, with our own loop.
- **pi:** [pi-agent-core](https://www.npmjs.com/package/@earendil-works/pi-agent-core), with its loop.

It runs at https://fabric.codes, and on your own computer.

## Try it

You need Node 22 or newer.

    npm install
    npm run dev

Open http://localhost:8787, say what you want, and connect a model when it asks. Your key stays in [llmchannel.dev](https://llmchannel.dev/), which works with DeepSeek, OpenRouter and others. Each app gets an address such as `http://<id>.localhost:8787`. Chrome and Firefox find those by themselves.

`npm test` runs everything in local copies of Cloudflare's services, with a scripted model. The browser tests need Playwright and its Chromium.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/server/` | The Worker, and one Durable Object for each app |
| `src/browser/` | The script that the server adds to an app's pages: the tab at the edge, the model connection, and the start of the agent |
| `src/page/` | Signing in, `/admin`, and `/_fabric/edit` |
| `src/shared/` | Merging files, and the log behind Undo |
| `templates/` | What a new app starts with. `common/` is in both, and `cordis/` and `pi/` hold each agent. `home/` is the start page, which is an app that anyone can copy |
| `docs/` | [The brief](docs/brief.md), [the questions](docs/open-questions.md) and [the design](docs/design.md) |

## The live site

It runs at https://fabric.codes, from the `live` part of `wrangler.jsonc`. Nothing deploys it by itself. To deploy: `npm run build && npx wrangler deploy --env live`. It needs:

- A proxied `AAAA` record for `*` to `100::`, because each app has a subdomain. Wrangler adds the routes.
- The Workers Paid plan, which running the apps' code needs.
- An AI Gateway called `selvedge` for people who start on the site's own account. The Worker stops at a number of dollars a day, which admins set.
- A secret called `ADMIN_CODE`, for the first admin.

The build packs up this repository, and the site puts it into Cloudflare Artifacts as `selvedge`, where each app's repository is a fork of it. So commit before you deploy, and deploy from a full clone. `https://fabric.codes/_fabric/git` serves it.

### Admins

https://fabric.codes/admin shows every account and app, and what the site's model costs by day, account and app. Admins choose the model, turn it off, set its limits, and make other accounts admins. The `SITE_` settings in `wrangler.jsonc` count only until an admin changes them.

Admins also change the homepage itself, by talking to its agent there. Everyone gets the change at once, and Undo takes it back. Each change is a commit to `templates/home/` in the site's own repository. A deploy keeps those changes and adds its own. When both changed the same lines, or lines next to each other, the admins' homepage stays as it is, and the homepage changes in that deploy aren't shown. To bring the admins' changes into your clone:

    git pull https://fabric.codes/_fabric/git main

To become the first admin, make a code of at least 20 characters, for example with `openssl rand -hex 16`, and save it with `npx wrangler secret put ADMIN_CODE --env live`. Then sign in, open `/admin` and enter it. A code works once. If every admin loses their passkey, save a new one.

## On your own Cloudflare

An app's repository is a whole site for that one app. You need Node 22 and a Cloudflare account on the Workers Paid plan. In the app's menu, choose “Move to your own Cloudflare”, and it gives you these commands with a code that brings the app's data:

    git clone https://<id>.fabric.codes/_fabric/git my-app
    cd my-app
    npm install
    npm run deploy -- --bring '<move code>'

The last one prints a link that makes you the owner. After that, `npm run deploy` puts a changed server live. To take what was changed on the site into your clone, `git pull` from `https://<your site>/_fabric/git` first. If you lose your passkey, save a new secret called `SETUP_CODE`, and open `/_fabric/sign-in?setup`. [The design](docs/own-infrastructure.md) has the details.

A clone of this repository deploys in the same way, as a blank page. `npm run dev:one` runs such a site on your own computer.

## Licence

[Apache 2.0](LICENSE).
