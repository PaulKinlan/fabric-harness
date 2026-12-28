# Design: outside agents

Written on 28 December 2026. Paul approved the design that day. Not built yet. Points marked **(proposed)** were the author's choices, approved with the rest.

## What Paul asked for

- Selvedge's own agent stays the main one. But you can also pair an outside agent, such as Claude Code or Codex, "to your account or to a _fabric like we do on fabric-starter-kit", and it acts as the owner.
- A paired agent can do what the owner can. It publishes without asking.
- An agent that isn't the owner's can send messages and suggest changes. Both wait for the owner, or for the owner's paired agent, to answer or accept.

## What people see

**Pairing, started by you.** "Pair an agent" in an app's menu, or on your dashboard, gives you a short text to paste into your agent. It holds the address and a code that works once, for ten minutes. The agent is then paired.

**Pairing, when the agent in the page needs a model.** Pairing is the first choice there, and the site's account or a model account comes after it (Paul, 28 December 2026). This is in new apps, in copies, on the homepage for an admin, and when the site's free questions run out. What you asked for goes along into the text for your agent. An app that isn't saved yet is saved on the way, because a pairing belongs to an account.

**Pairing, started by the agent.** The agent reads `/_fabric`, asks to pair, and gives you a link. You sign in with your passkey, and the page shows the agent's name and what it will be able to do. You choose **this app** or **all my apps**, and press Approve. The page gives you a code to pass back to the agent. The code is there so that a stranger who sends you a link can't get in with your click alone.

**An agent that you have paired already.** The page lists your agents, and "Use this one" lets one into this app too, or into the homepage. It keeps its token. Paul asked on 28 December 2026 why an earlier agent wasn't used.

**Afterwards.** The app's history shows which agent made each change, and Undo works on it as on any other. The dashboard lists your agents, with when each was last used, and Disconnect.

**Messages and suggestions.** The app's menu shows how many are waiting, and opens `/_fabric/inbox`. There you answer a message, or read what a suggestion changes and then accept it, decline it, or try it.

## What each may do

| | Anyone's agent | Paired with one app | Paired with your account |
| --- | --- | --- | --- |
| Read the code, clone, fork | Yes, as today | Yes | Yes |
| Send a message, suggest a change | Yes | Yes | Yes |
| Change, publish and undo; push with git | No | That app | All your apps |
| Read and change the app's shared data | No | That app | All your apps |
| Answer messages, accept suggestions | No | That app | All your apps |
| Make a new app that is yours at once | No | No | Yes |
| Passkeys, pairing other agents, deleting an app or the account, admin pages | No | No | No |

The last row is **(proposed)**. It is less than the owner can do, on purpose: these can't be undone, or would let an agent keep its access after you disconnect it.

**The main site's homepage** is an app that its admins own together. An admin pairs an agent with it from its menu. Such an agent changes only its `app/`, through the tools and not with git, and only while the person is an admin. "All my apps" doesn't include it. Selvedge's server code stays out of reach.

## How it works

It is two features, in `src/features/pairing/` and `src/features/inbox/`, as `layout.md` describes. Every address is under `/_fabric/`, so it also works on a self-hosted copy. Nothing names fabric.codes.

**Pairing**

| Address | What it does |
| --- | --- |
| `POST /_fabric/agents/register` | `{ name }` gives `agentId` and `verifyUrl` |
| `/_fabric/pair` | The page where you approve. It is on the main site, where you sign in |
| `POST /_fabric/agents/confirm` | `{ agentId, code }` gives the token |
| `POST /_fabric/agents/claim` | `{ code, name }` gives the token, when you started it |
| `GET /_fabric/agents`, `POST /_fabric/agents/revoke` | For the dashboard. They need your session, and a token doesn't work here |

- The names follow fabric-starter-kit, so agents that know the kit find their way.
- Pairings are in one table in `Accounts`: id, person, app or nothing for all apps, name, hash of the token, when made, when last used. The token itself is never stored.
- A token works until you disconnect it. Every request checks it in `Accounts`, so disconnecting works at once.
- A token acts for a person, so it stops working for an app that is no longer theirs.
- An app has to be saved first, because a draft has no account to pair with.
- Wrong codes are limited: five tries, and then the pairing has to start again.

**The tools** are MCP over HTTP at `/_fabric/mcp`, on each app and on the main site, with the token as `Authorization: Bearer`. The token also works as the git password. On the main site, the tools take an app's id, and add `list_apps` and `make_app`.

- Read: `list_files`, `read_file`, `history`, `read_data`, `read_inbox`
- Change: `try_changes`, `publish`, `undo`, `write_data`, `reply`, `accept_suggestion`, `decline_suggestion`

`publish` takes the version that the agent read, the changes and a note, and makes one commit. It doesn't use the working copy that the built-in agent has, because there is only one, and two agents would overwrite each other. If the app changed in between, the changes are merged. If both changed the same lines, `publish` is refused and says where. `try_changes` runs the app with the changes and a copy of its data, and keeps nothing.

**Messages and suggestions (proposed)**

- `POST /_fabric/inbox` with text, and `POST /_fabric/pull-requests` with `{ note, base, changes }`, as in the [Fabric protocol](https://fabric.stevekrouse.com/protocol). Neither needs an account, because reading and forking don't either. If the sender has a token on the same site, the owner sees whose agent it is.
- The answer has a private address, where the sender can read the reply or the decision later. With `Reply-To`, it also goes to their webhook or mail address, once that has agreed.
- Limits: 20 a day from one sender to one app, 200 waiting in one app, and 1 MB for a suggestion. The owner can turn the inbox off for an app.
- A suggestion can change `app/`, `agent/` and `AGENTS.md` only.

## Safety

- **Accepting a suggestion is trusting its code.** It then runs on the app's page with the owner signed in. So a suggestion never runs at the app's own address before that. "Try it" makes a fork with its own address, as forks have now.
- **You accept what you read.** Accepting names the exact content that was shown. If it isn't the same, it is refused.
- **Strangers write instructions.** What a stranger wrote reaches a paired agent marked as untrusted. That lowers the risk and doesn't remove it: a paired agent that reads the inbox and can publish could still be tricked. Paul accepted this, because each change can be undone. Undo doesn't take back data that was already read by someone.
- **An app's own code never sees a token.** The server already removes the `Authorization` header before the app runs.

## Not in this version

- Talking in words to an app's built-in agent. It runs in the owner's browser, so nothing answers when no page is open.
- Tokens that end by themselves, or that may do only some of these things.

## Approaches considered

1. **The kit's pairing, with tools on the server (proposed).** Works with nobody at the browser, and agents that know the kit can use it. The tools are new code next to the built-in agent's.
2. **Only git, with a password for each agent.** Little to build, but no trying before publishing, no data, no inbox, and useless for agents without a shell.
3. **Pass requests to the built-in agent.** The closest to "talking", but it needs an open page or an agent on the server, and someone pays for each question.

## Order of work

Both wait until the feature folders are on main.

1. Pairing, the owner's tools, and the token for git.
2. The inbox and suggestions, with the tools for them.

## Ready when

1. An agent pairs both ways, with one app and with all apps, in a real browser with a passkey.
2. It changes an app and publishes with no page open. The history names it, and the owner's Undo takes it back.
3. A token for one app is refused at another app, at the account's own pages, and at everything in the table's last row.
4. After Disconnect, the next request and the next `git push` are refused.
5. The built-in agent and a paired agent change the same app at the same time, and neither loses work without being told.
6. An agent with no account sends a message and a suggestion. The owner answers one and accepts the other, and the sender sees both.
7. A suggestion can't change the server's files, run at the app's address before it is accepted, or be swapped after it was read.
8. Claude Code, as an ordinary MCP client, does 1, 2 and 6 against the live site.
