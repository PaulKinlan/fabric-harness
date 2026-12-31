# Newer agents for apps that exist

An app has a copy of the agent, in `agent/` and `AGENTS.md`, so that its owner can change it. `shipped.json` has the hash of every version of those files that we gave to apps. When the owner opens an app and its agent is one of those, the app gets the newest, as one commit that isn't in the list of steps.

- If the owner, or the agent for them, changed one of our files in `agent/`, all of `agent/` stays as it is. "Put the built-in agent back into the app" on the edit page brings the newest.
- `AGENTS.md` is looked at by itself.
- A file that the owner deleted stays away, and a plugin that they added stays. So a new file in `templates/blank/agent/` doesn't reach existing apps by itself. Put what they need into the files that they have.
- An app with a request that was cut off gets it after that request is finished.

After a change to `templates/blank/agent/` or `templates/blank/AGENTS.md`, run `npm run shipped`, which adds it to `shipped.json`. A test fails until you do. Never remove a hash: apps may still have that version.
