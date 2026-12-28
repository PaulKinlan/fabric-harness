# Design: two versions of Selvedge

Written on 28 December 2026, from Paul's answers in [open-questions.md](open-questions.md). **Changed the same day:** Paul asked for no iframe, so the app is now an ordinary page. Points marked **(proposed)** are the author's choices, not yet confirmed.

> **Later the same day:** Paul decided to go with the DeepSeek version only. New apps get that agent, and there is no choice. An app that was made with pi gets it when its owner opens it (`src/features/from-pi/`). The rest of this page is from when there were two.

## What we are making

You open the site and get a blank page with an agent built in. You ask for an app, and the page becomes it. The app is a git repository that you can keep changing, by talking to it or by pushing to it. Anyone can fork it.

We make it twice, with the same everything except the agent inside:

| | DeepSeek version | pi version |
| --- | --- | --- |
| Agent | [Cordis](https://github.com/cordiverse/cordis), the plugin framework under DeepSeek Harness, with our own agent loop | [pi-agent-core](https://www.npmjs.com/package/@earendil-works/pi-agent-core), with its loop |
| How the harness grows | Tools, chat and features are plugins, which load and unload while it runs | Tools are a list given to the loop; a change to the harness restarts it |
| Starting point | `std/agents/runner.js` in [ExtensibleWebApps](https://github.com/PaulKinlan/ExtensibleWebApps) | `sites/main/pi/` in [port-authority](https://github.com/PaulKinlan/port-authority/tree/main/sites/main/pi) |

**The aim** is to learn which one is the better base for an app that rewrites itself.

**Not in this version:** DeepSeek's own loop packages or its whole harness, shell commands and real folders.

## The parts

There is no iframe around the app. The server runs the app's code and sends its pages, as the starter kit does.

| Part | Can the app rewrite it? | What it does |
| --- | --- | --- |
| The app | Yes, all of it | Its pages, its chat, its agent and its tools are files in its repository |
| The agent's script | Its contents, yes. Whether it is there, no | The server adds one script to each page the owner opens. It loads after the app, and draws the agent on top in a shadow root, which the app's styles don't reach |
| `/_fabric/` on every app | No | The server's own pages. `/_fabric/edit` is an editor for the app's files with the built-in agent beside it, so there is always a way back ([more](../src/features/editor/README.md)). `/_fabric` tells people and outside agents how to read, fork and change the app |
| The server | No | Runs apps with no network, keeps their data and the undo log. It is written new, and not a copy of the starter kit's kernel, which holds one app. The app's shape is the same: `fetch`, `share`, `seed`, `store` and `mine`. The kit's `tell`, pull requests and pairing aren't there |
| The app's repository | Through commits | A repository in [Cloudflare Artifacts](https://developers.cloudflare.com/artifacts/), and the real copy of the app's code |

**Each app has an address of its own**, such as `packing.example.com`. A browser keeps addresses apart, so an app can't reach another app, or the site where you sign in. Locally that is `packing.localhost:8787`. Going live needs a domain with a wildcard, because `workers.dev` has no addresses under a Worker's own.

**What we give up.** The agent shares a page with the app's code, so that code could use the model connection up to its cap, or change that one app. It could also send what it shows to another site, by sending the browser there. It never gets the key, which stays with the router. Paul chose this over an agent that is only at `/_fabric/edit`.

## Approaches considered

1. **One site with a shared base and two agents (proposed).** Each new app starts with one of them. Differences we see come from the agent, and each fix to the base helps both.
2. **Two separate sites.** Simpler to pull apart later, but the base gets built twice and drifts.
3. **Extend ExtensibleWebApps and add pi to it.** Has the most ready-made parts, but its apps are not blank pages with one repository each, which is what was asked for.

## Changing the app

1. You ask for something. The agent reads and writes a working copy with tools, and tries it on the server before anyone sees it.
2. Each request that changes files becomes one commit, with your request as its message, and the page loads again with the agent still open.
3. The owner can also clone, edit and push. The site checks what was pushed and makes it live. If it doesn't start, the last working version stays live and the owner is told why.
4. If the agent and a push change the same lines, the later one is refused and shown, never overwritten.

**Before you sign in (proposed):** a new app gets an address at once, and only your browser can change it. It has no repository yet, and is deleted after seven days. Signing in with a passkey, which Share asks for, makes the repository and pushes the steps so far. The repository is a git fork of Selvedge's own, or of the app that this one was copied from, so it has their history and the server's code too. On this site only `app/`, `agent/` and `AGENTS.md` have an effect. This stops strangers from filling the account with repositories.

## Data and undo

Code undo comes from git. Data undo comes from a log on the server, which the app can't skip or rewrite. This follows `std/history/module.ts` in ExtensibleWebApps, but the log is saved instead of held in memory. All of this section is **(proposed)**.

- Every write to the app's data records what was there before, what came after, who made it, and which request to the agent caused it, if any.
- **Undo a request** makes a new commit that takes back its code changes, and puts back the data it changed.
- **Undo in normal use**, such as for a deleted item, puts back that item and leaves the code alone.
- A record that someone else has changed since is left as it is, and Undo says so.
- Going back to old code never removes newer data by itself.

In the DeepSeek version, Cordis events let the agent's plugins stop a tool, and hear about a file or a record that the agent changed. They don't hear what visitors do in the app, because that happens on the server. pi has one function that can stop a tool.

## Models and money

- **Your own agent.** Offered before a model account: you pair an agent that you have, such as Claude Code, and it works on the app through Fabric ([pairing.md](pairing.md)).
- **Your own account.** The agent in the page connects to [llmchannel.dev](https://llmchannel.dev/), the AI router in port-authority. It keeps your key encrypted in your browser, and the harness gets a connection with a spending cap. DeepSeek's models work through DeepSeek's own API, which the router now offers, or through an OpenRouter account.
- **The site's Cloudflare.** A second choice at the start. A small service answers in the same Chat Completions shape through one AI Gateway. It has a spending limit, a limit for each visitor and one off switch. It is for new apps only. Paul decided on 28 December 2026 that whoever forks connects an account of their own, so a fork never uses the site's. When a limit is reached, you are asked to pair your own agent or connect your own account.
- **Apps can use the model too.** The app asks the agent's script, which lends it a connection with a cap of its own. Opening someone's app spends nothing until you agree to an allowance for it.

## Sharing and forking

Share gives a link to the app as it is now. People who open it use the same data. If they change the app, they get their own fork: a copy of the repository, with only the data the app marks as public, as in the starter kit.

**The homepage is an app too.** Paul asked for this on 28 December 2026. Its files are in `templates/home/`, and a visitor can read them, copy them and ask its agent for a change. The request goes along to a copy of their own, where the agent does it, and the homepage stays as it is. The sign-in link and the list of someone's apps are added by the server, and aren't in a copy.

Paul also decided that only admins may change the real homepage by talking to its agent. The admins own it together. Only its `app/` can change, and the agent there is always the one that came with the server, because people sign in at that address. For the same reason its scripts have to be files. [Its README](../src/features/homepage/README.md) says what a deploy does with the admins' changes.

## Order of work

1. The shared base: server, repositories, `/_fabric`, model connection, data log.
2. The DeepSeek version.
3. The pi version.
4. The comparison.

## Ready when

For each version, with a real model:

1. Someone turns the blank page into a packing list and shares it.
2. A second person changes their fork, and the first app stays the same.
3. The app removes its own chat, and the edit address brings it back.
4. The owner pushes a change with git, and it goes live. A broken push does not.
5. Undoing one request takes back its code and its data, and leaves a record that someone else changed since.
6. A test app that tries to read the key, reach another app or change the log fails.

Then the same five requests go to both, with the same model, and we write down: whether each worked, time, cost, the size of the agent, how often a rewrite broke the harness, and how much code we had to write.

## State on 28 December 2026

Both versions are built, and run on one computer. These pass with a scripted model, in a real browser: 1 to 5 of "Ready when" for both agents, a broken agent being replaced by the built-in one, and the connection to a local copy of the router. Of 6, tests cover the network and the owner's cookie. That a new plugin works in the same request is tested for the DeepSeek version.

It is live at https://fabric.codes since that day. On the live site, these passed for both agents: making an app with a real model, saving it with a passkey, copying it as someone else, cloning and pushing with git, and `/_fabric/edit`. A connection to someone's own account on the live site isn't tested, nor is a real phone.

## The comparison

The same five requests to each agent, three times, on the live site with DeepSeek V4.1 Flash: make a packing list, group it by person, add three things, change your own chat, and add a button that asks the model.

| | DeepSeek version (Cordis) | pi version |
| --- | --- | --- |
| Requests that ended with a working app | 15 of 15 | 15 of 15 |
| Time for all five | 190, 125 and 124 seconds | 157, 148 and 119 seconds |
| Cost for all five | $0.076, $0.054 and $0.046 | $0.076, $0.058 and $0.040 |
| Code of ours in the agent, besides what both share | 236 lines | 177 lines |
| Library that the browser loads | 37 KB | 77 KB |

"Working" means that the agent finished and the page showed what was asked. In the first two rounds, each agent once put the last button in its chat and not on the page. The instructions now say what "the app" means, and in the third round both put it on the page. Three rounds are too few to call a winner on time or cost.

The AI Gateway's spending limit didn't stop questions within a few minutes of being lowered, so the Worker counts the dollars itself. That limit was seen to work on the live site.

## Checked first

Run on 28 December 2026 against local copies of Artifacts and the router, with a scripted model, before it was live.

- A Worker can commit and push to Artifacts. A push from outside goes through our own address for git, so the server knows about it at once and needs no event subscription.
- Cordis runs in a browser page, and loads and unloads a plugin that arrives as text.
- A connection lent by the router works with tool calls, for our own loop and for pi's.
- The router stopped an answer at 4,000 tokens on that day. That limit is gone since, and the agent asks for no limit. The agent can still change part of a file.
