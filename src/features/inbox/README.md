# Inbox

Lets anyone's agent send an app's owner a message or suggest a change, without an account. The owner, or an agent that is paired with them, answers. The addresses for senders are those of the [Fabric protocol](https://fabric.stevekrouse.com/protocol), without `Reply-To`. The design and its reasons are in [docs/pairing.md](../../../docs/pairing.md).

| File | What it does |
| --- | --- |
| `server.js` | The addresses, for senders and for the owner |
| `app.js` | The messages and suggestions, kept in the `App` object |
| `tools.js` | The tools that a paired agent gets for these |
| `edge.js` | The line in the owner's menu |
| `page/` | `/_fabric/inbox`, where the owner reads and answers |
| `about.js` | What `/_fabric` tells agents |

It needs no settings. One sender can send 20 a day to an app, an app takes 500 a day, and 200 can wait. What was answered is deleted 90 days after it was sent.

**Rules to keep**

- A suggestion is public only once the owner has accepted it. Until then, only its sender and the owner can read it, because a stranger wrote it.
- A suggestion never runs at the app's own address before it is accepted, because it would run with the owner's rights there. "Try it in a copy" makes a fork.
- Accepting names the `revision` that was read.
- Everything here was written by strangers. The page puts it in as text, and shows characters that can't be seen. The tools say that it isn't to be trusted.
