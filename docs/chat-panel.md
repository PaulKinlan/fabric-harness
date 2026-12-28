# Design: agents and inbox in the chat panel

Written on 28 December 2026. Paul picked the shelf from three drawings that day, and said yes to the rest as it was put to them. Points marked **(chosen while building)** are the author's.

## What Paul asked for

From the chat, hand a request to an agent. See which agents are paired, pair another and see it connect. See suggested changes and messages, and act on them. All without leaving the page.

## What people see

- **A shelf above the chat**, with one line for the paired agents and one for what waits. Each opens in place.
- **Agents:** who is waiting for work, who is at something, and when the others were last here. "Pair another" opens the pairing page in a small window, and the shelf shows the agent once it has paired. Disconnect is there too.
- **What waits:** messages to answer, and suggested changes to read, accept or decline. Each can go to an agent instead.
- **Send to**, above the text field: the agent in this page, or a paired one. It is there once an agent is paired. What was handed over is listed below the talk, with how it goes and the agent's answer.
- **On the homepage**, admins see what waits in all their own apps, and the changes to Selvedge that need approval.

## How it works

**The queue.** Nothing can wake a paired agent: MCP over HTTP only answers, and Claude Code's channels need a program on the person's computer. So a request waits in the `Accounts` object, and an agent asks for it with `wait_for_request`. That answers at once when there is something, and otherwise after 50 seconds, because Codex gives up on a tool after 60. `finish_request` ends it with an answer. An agent that calls `wait_for_request` again before it has finished gets the same request again, so one that was cut off can go on.

**Where the shelf is drawn.** The chat is one of the app's own files, so a change to it would only reach new apps. The server's script puts the shelf into the chat instead (`src/core/edge/shelf.js`), by the names `.dock`, `.talk` and `form`. An app that has drawn its own chat, without those, keeps its menu with the same links. Features add lines with `in: "shelf"` and `in: "send"` in their `edge.js`.

## Safety

- **Pairing stays on the main site**, because an app's code could otherwise pair an agent as its owner. That is why it is a window.
- **An app's code shares the owner's address, so it could hand over a request too.** Such a request would reach an agent that may run on the owner's computer. So each one comes with a note: it is about this app, to be done with these tools, and anything else needs a yes from the person first. This lowers the risk and doesn't remove it.
- An agent only gets requests that were handed to it, for apps that it can change. The homepage is only for agents paired with it.
- Handing over a stranger's message or suggestion sends its id and not its text. The agent reads it with the inbox's tools, which mark it as untrusted.

## Not in this version

- Waking an agent that isn't running. The shelf gives a prompt to paste into it.
- On the homepage, handing over what waits in another app. The item links to that app.
