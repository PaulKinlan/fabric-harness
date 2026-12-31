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
- With one agent paired, or one that was used lately, "Send to" chooses it, unless the person chose another one in this app. The choice is kept in this address's storage, so a pairing made in its own window on the main site can't set it for an app's page; that is why the agent is chosen there again.
- Two agents can have the same name. "Send to" then says what each can change (all your apps, or this app only), so that they can be told apart.

**Interrupted waits.** If Accounts reports a retryable failure, the Worker tries the wait once on a new stub, within the original 50 seconds. It never retries an overload or a tool that changes an app. A second transient interruption returns an empty poll so the agent can ask again. Search the Worker logs for `handover_wait`: `recovered` means the second call returned normally, `ended` means the budget ran out or the client left during backoff, and `interrupted` means both calls were interrupted.

Delivery is at least once. Until `finish_request`, the same request ID can come back with `resumed: true`. Check the app before repeating work: the previous reply may have been lost or another listener may still be working. Use one listener per pairing.
