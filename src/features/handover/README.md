# Handing over

Lets an app's owner hand a request from the chat to an agent that is paired with them, and see how it goes. The design and its reasons are in [docs/chat-panel.md](../../../docs/chat-panel.md).

| File | What it does |
| --- | --- |
| `server.js` | The addresses for the owner, the requests in the `Accounts` object, and the tools `wait_for_request` and `finish_request` |
| `edge.js` | The agents on the shelf above the chat, "Send to", and what was handed over |

It needs no settings, and it needs the pairing feature.

**Rules to keep**

- A request reaches an agent that may run on the owner's computer, and an app's own code can hand one over in its owner's name. So each request comes with the note in `server.js` that says what it may be about.
- Hand over the id of what a stranger wrote, and never its text.
- An agent that is paired with all of someone's apps doesn't get requests for the homepage.
- `wait_for_request` answers within 60 seconds, because some agents give up then.
