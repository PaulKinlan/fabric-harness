# Inbox

Lets anyone's agent send an app's owner a message or suggest a change, without an account. The owner, or an agent that is paired with them, answers. The addresses for senders are those of the [Fabric protocol](https://fabric.stevekrouse.com/protocol). The design and its reasons are in [docs/pairing.md](../../../docs/pairing.md).

| File | What it does |
| --- | --- |
| `server.js` | The addresses, for senders and for the owner |
| `app.js` | The messages and suggestions, kept in the `App` object |
| `reply-to.js` | Sends the answer to a webhook or a mail address, when the sender asks for that |
| `tools.js` | The tools that a paired agent gets for these |
| `edge.js` | The line in the owner's menu, and what waits on the shelf above the chat. On the homepage that is what waits in all of someone's apps |
| `items.js` | Draws one message or suggestion, for the page and the shelf |
| `page/` | `/_fabric/inbox`, where the owner reads and answers, and `/_fabric/inbox/mail`, where a person says yes or no to mail |
| `about.js` | What `/_fabric` tells agents |

It needs no settings, except for mail: `MAIL_FROM` is the address that mail comes from, and `EMAIL` is a [`send_email` binding](https://developers.cloudflare.com/email-service/configuration/send-bindings/). The domain has to be set up for Email Sending in Cloudflare first. Without them, webhooks work, and senders of a mail address are told that mail doesn't.

 One sender can send 20 a day to an app, an app takes 500 a day, and 200 can wait. What was answered is deleted 90 days after it was sent.

**Rules to keep**

- A suggestion is public only once the owner has accepted it. Until then, only its sender and the owner can read it, because a stranger wrote it.
- A suggestion never runs at the app's own address before it is accepted, because it would run with the owner's rights there. "Try it in a copy" makes a fork.
- Accepting names the `revision` that was read.
- Nothing goes to a `Reply-To` address before it agrees, and the mail that asks has nothing in it that a stranger wrote. Opening its link decides nothing.
- A `Reply-To` address is never shown, not to the owner either. It is taken out of the text.
- This server only calls `https` addresses on other sites, by name and without a port, and follows no redirects.
- Everything here was written by strangers. The page puts it in as text, and shows characters that can't be seen. The tools say that it isn't to be trusted.
