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
| `src/page/` | Signing in, and `/_fabric/edit` |
| `src/shared/` | Merging files, and the log behind Undo |
| `templates/` | What a new app starts with. `common/` is in both, and `cordis/` and `pi/` hold each agent. `home/` is the start page, which is an app that anyone can copy |
| `docs/` | [The brief](docs/brief.md), [the questions](docs/open-questions.md) and [the design](docs/design.md) |

## The live site

It runs at https://fabric.codes, from the `live` part of `wrangler.jsonc`. Nothing deploys it by itself. To deploy: `npm run build && npx wrangler deploy --env live`. It needs:

- A proxied `AAAA` record for `*` to `100::`, because each app has a subdomain. Wrangler adds the routes.
- The Workers Paid plan, which running the apps' code needs.
- An AI Gateway called `selvedge` for people who start on the site's own account. The Worker stops at `SITE_DOLLARS` a day. To turn it off, set `SITE_MODEL` to `off`.

The build packs up this repository, and the site puts it into Cloudflare Artifacts as `selvedge`, where each app's repository is a fork of it. So commit before you deploy, and deploy from a full clone. `https://fabric.codes/_fabric/git` serves it.
