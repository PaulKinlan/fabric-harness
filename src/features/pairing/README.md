# Pairing

Lets an outside agent, such as Claude Code or Codex, act as the owner of one app or of all of someone's apps. The design and its reasons are in [docs/pairing.md](../../../docs/pairing.md).

| File | What it does |
| --- | --- |
| `server.js` | The addresses, for agents and for signed-in people |
| `accounts.js` | The pairings, kept in the `Accounts` object. Only hashes of tokens and codes are stored |
| `app.js` | What a paired agent does in the `App` object |
| `tools.js` | The tools, as MCP over HTTP. Another feature adds to them with `gives: { tools: [{ name, description, inputSchema, run }] }`. One with `anywhere: true` isn't about one app, so it needs no `app` on the main site |
| `where.js` | The addresses of the main site and of an app |
| `changes.js` | Puts an agent's changes into an app's files |
| `edge.js` | The line in the owner's menu, the small window that the chat opens, and the offer to pair before the agent in the page asks for a model account |
| `page/` | `/_fabric/pair`, where a person approves an agent or makes a code for one. It counts down until the code runs out, and says when the agent has paired. The flow is after fabric-starter-kit's account page (Apache-2.0) |
| `about.js` | What `/_fabric` tells agents |

It needs no settings.

**Rules to keep**

- An agent that is paired with all of someone's apps doesn't get the homepage, because that isn't theirs alone. They can let it in on `/_fabric/pair`, as they can let one for a single app into another (`paired_also`). `reaches()` in `where.js` decides, so use it for every check.
- A token never works for an address that a signed-in person uses, so an agent can't pair another one or stay after Disconnect.
- Pairing starts on the main site and not in an app, because an app's own code could otherwise pair an agent in its owner's name. On a site with one app, both share an address, so there the app's code can do that. The owner sees every pairing in `GET /_fabric/agents`.
- A paired agent doesn't use the working copy. There is one, and the built-in agent has it.
- Pairing offered by the chat ("Pair my own agent", where a model is chosen) tells the agent to wait for requests from the chat with `wait_for_request`, after what it was asked to do first. The `wait=yes` goes after the `#`, through the sign-in page when a draft is saved on the way, and the sign-in page keeps everything after the `#` except the claim. The "Pair an agent" line in the menu doesn't ask it to wait.
- Paired while they were in an app, the page after pairs leads back to that app, also when the agent can change all of someone's apps. Until 31 December 2026 it only did so when the pairing was for that one app.
- An app that has no name yet takes one from what the person asked the agent to do first (up to 60 characters), as it does when the agent in the page starts on it.
