# The harness that becomes the app

Written on 28 December 2026.

This is the brief for a new project, separate from the Fabric starter kit. Everyone starts with the same small LLM harness. It rewrites itself as you talk until it is the app you wanted, and anyone can fork the result and carry on. The draft recommends building it on pi, with DeepSeek as one of the models. Nothing is built.

> **Later the same day:** the project made both versions, and then kept only the DeepSeek one, so [design.md](design.md) replaces the recommendation here. DeepSeek Harness also has an [experimental runtime for a browser worker](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/experimental/webworker-runtime), which this brief missed when it said that it has to run on a computer or server.

## What people would see

1. You open the site and get a copy of your own, with a chat that asks what you want to make.
2. You connect a model and say “a packing list my family can share”. The harness writes the code, and the page changes in front of you.
3. Each request changes the app again. The chat can shrink to a button, move or go away, because it is part of the app.
4. You press Share. Whoever opens the link gets the app as it is now. If they change it, they get their own copy and yours stays the same.

## Which harness

pi fits better, because it can run inside the page that it changes. DeepSeek Harness is a program that has to run on a computer or server.

|  | pi | DeepSeek Harness |
| --- | --- | --- |
| What you build on | Small libraries: an agent loop and a model layer | A whole agent application made of plugins |
| Where it runs | In a browser or in Node | Node 24 or 26. Its own web page talks to that process |
| How it changes itself | You give it tools that edit the app’s files | It can install and reload its own plugins while it runs |
| Models | Many, with DeepSeek and OpenRouter among them | DeepSeek by default, others through adapters |
| Forking and sharing | A copy is a set of files, as Fabric expects | Each copy would need a server process of its own |
| Safety with strangers’ code | No permission system, but the browser’s sealed frame can hold it | Its safety notes say not to rely on it alone for untrusted work |
| Maturity | Version 1.12.0 | Developer preview, 0.4.0-rc.1, with breaking changes announced |
| Licence | MIT | MIT |

A test with pi 1.12.0 ran its agent loop in Chromium, in a sealed frame with no network. A scripted stand-in for a model called a tool that replaced the page’s content, and it worked. The test didn’t use a real model.

The loop alone is 75 KB, or 22 KB compressed, so it fits inside an app. With the OpenRouter and DeepSeek connections it is 1.1 MB, or 220 KB compressed. Those belong in the page around the app.

DeepSeek Harness is the better choice if the harness should also run shell commands and work on real folders. The new project would then be about hosting a machine for each person.

## How it would fit together on pi

| Part | Can the app rewrite it? | What it does |
| --- | --- | --- |
| The app and its chat | Yes | Starts as the harness: chat, instructions and tools |
| pi’s agent loop | Yes, it ships as a file of the app | Runs the conversation and calls the tools |
| The outer page | No | Holds the model connection and its key. Keeps every step, with Undo, Bring back the chat, and Share |
| Fabric | No | Publishes the source and history, runs forks and takes changes back |

The app asks the outer page for a model answer and never sees the key. Opening someone’s app spends nothing until you agree to an allowance for that copy.

## What to take from Fabric

- Take the protocol, and from the starter kit the sealed browser fork, share links, forks and version history.
- Leave out pairing with outside coding agents, claim codes and the agent skill. The harness is the agent here.
- Build new: saving code changes in the browser with undo, and the link between the app and the outer page.

## First version

1. The outer page, with a sealed frame and a model connection.
2. The starting harness on pi, with tools to read, write and undo files.
3. Steps kept in the browser, with Undo and Bring back the chat.
4. Share and fork through Fabric.

It is ready when someone can turn the harness into a packing list and share it, and a second person can change their copy without touching the first. A test app that tries to read the key has to fail.

## Still to decide

See [open-questions.md](open-questions.md).

## Sources

- [pi’s repository](https://github.com/badlogic/pi-mono), and the documentation inside its npm packages [pi-agent-core](https://www.npmjs.com/package/@earendil-works/pi-agent-core) and [pi-ai](https://www.npmjs.com/package/@earendil-works/pi-ai)
- [DeepSeek Harness’s repository](https://github.com/deepseek-ai/deepseek-harness), its [safety notes](https://github.com/deepseek-ai/deepseek-harness/blob/master/SAFETY.md) and its [quick start](https://deepseek-harness.github.io/deepseek-harness/en/guide/quickstart)
- [DeepSeek’s API documentation](https://api-docs.deepseek.com/)
- [OpenRouter: signing in people with their own account](https://openrouter.ai/docs/guides/overview/auth/oauth)
- [The starter kit’s own rules](https://github.com/PaulKinlan/fabric-starter-kit/blob/main/AGENTS.md)
