# Design: two versions of Selvedge

Written on 28 December 2026, from Paul's answers in [open-questions.md](open-questions.md). Nothing is built. Points marked **(proposed)** are the author's choices, not yet confirmed.

## What we are making

You open the site and get a blank page with an agent built in. You ask for an app, and the page becomes it. The app is a git repository that you can keep changing, by talking to it or by pushing to it. Anyone can fork it.

We make it twice, with the same everything except the agent inside:

| | DeepSeek version | pi version |
| --- | --- | --- |
| Agent | [Cordis](https://github.com/cordiverse/cordis), the plugin framework under DeepSeek Harness, with our own agent loop | [pi-agent-core](https://www.npmjs.com/package/@earendil-works/pi-agent-core), with its loop |
| How the harness grows | Tools, chat and features are plugins, which load and unload while it runs | Tools are a list given to the loop; a change to the harness restarts it |
| Starting point | `std/agents/runner.js` in [ExtensibleWebApps](https://github.com/PaulKinlan/ExtensibleWebApps) | `sites/main/pi/` in [port-authority](https://github.com/PaulKinlan/port-authority/tree/main/sites/main/pi) |

**The aim** is to learn which one is the better base for an app that rewrites itself.

**Not in this version:** DeepSeek's own loop packages or its whole harness, shell commands, real folders, and pairing with outside coding agents **(proposed)**.

## The parts

| Part | Can the app rewrite it? | What it does |
| --- | --- | --- |
| The app | Yes, all of it | Its pages, its chat, its agent and its tools are files in its repository. It runs in a sealed frame with no network |
| The outer page | No | Holds the model connection, passes on data, and shows the small button: Undo, Bring back the chat, Share |
| The server | No | A copy of the [starter kit](https://github.com/PaulKinlan/fabric-starter-kit)'s kernel, changed to hold many apps. It runs apps, keeps their data and serves the Fabric protocol |
| The app's repository | Through commits | A repository in [Cloudflare Artifacts](https://developers.cloudflare.com/artifacts/), and the real copy of the app's code |

Every app has an edit address outside the app, which always opens it with a working chat, even when the app has removed its own.

## Approaches considered

1. **One site with a shared base and two agents (proposed).** Each new app starts with one of them. Differences we see come from the agent, and each fix to the base helps both.
2. **Two separate sites.** Simpler to pull apart later, but the base gets built twice and drifts.
3. **Extend ExtensibleWebApps and add pi to it.** Has the most ready-made parts, but its apps are not blank pages with one repository each, which is what was asked for.

## Changing the app

1. You ask for something. The agent reads and writes the app's files with tools, and tries the result in the frame.
2. Each request that changes files becomes one commit, with your request as its message.
3. The owner can also clone, edit and push. The site checks what was pushed and makes it live. If it doesn't start, the last working version stays live and the owner is told why.
4. If the agent and a push change the same lines, the later one is refused and shown, never overwritten.

**Before you sign in (proposed):** a new app lives in your browser. Signing in with a passkey, which Share asks for, creates its repository and pushes the steps so far. This stops strangers from filling the account with repositories.

## Data and undo

Code undo comes from git. Data undo comes from a log on the server, which the app can't skip or rewrite. This follows `std/history/module.ts` in ExtensibleWebApps, but the log is saved instead of held in memory. All of this section is **(proposed)**.

- Every write to the app's data records what was there before, what came after, who made it, and which request to the agent caused it, if any.
- **Undo a request** makes a new commit that takes back its code changes, and puts back the data it changed.
- **Undo in normal use**, such as for a deleted item, puts back that item and leaves the code alone.
- A record that someone else has changed since is left as it is, and Undo says so.
- Going back to old code never removes newer data by itself.

In the DeepSeek version, Cordis events let plugins watch, stop or react to a write or an undo. In the pi version we add the same events ourselves, and note how much work that was.

## Models and money

- **Your own account.** The outer page connects to [llmchannel.dev](https://llmchannel.dev/), the AI router in port-authority. It keeps your key encrypted in your browser, and the harness gets a connection with a spending cap. DeepSeek's models work through an OpenRouter account, and through DeepSeek's own API once the router offers it, which is being added separately.
- **The site's Cloudflare.** A second choice at the start. A small service answers in the same Chat Completions shape through one AI Gateway. It has a spending limit, a limit for each visitor and one off switch. When a limit is reached, you are asked to connect your own account.
- **Apps can use the model too.** The outer page lends an app a connection with a cap of its own. Opening someone's app spends nothing until you agree to an allowance for it.

## Sharing and forking

Share gives a link to the app as it is now. People who open it use the same data. If they change the app, they get their own fork: a copy of the repository, with only the data the app marks as public, as in the starter kit.

## Order of work

1. The shared base: server, repositories, outer page, model connection, data log.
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
6. A test app that tries to read the key, reach the network or change the log fails.

Then the same five requests go to both, with the same model, and we write down: whether each worked, time, cost, the size of the agent, how often a rewrite broke the harness, and how much code we had to write.

## To check first

These could change the design, so they come before the rest:

- Pushing from the server to Artifacts, and hearing about a push from outside.
- Cordis running inside a sealed frame. In ExtensibleWebApps it runs in a shared worker, which a sealed frame can't use.
- A connection lent by llmchannel.dev, passed into a sealed frame, with tool calls.
