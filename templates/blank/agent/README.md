# The agent

It is made of plugins for [Cordis](https://github.com/cordiverse/cordis), the framework under DeepSeek Harness. Each file in `plugins/` is one. `main.js` loads them all, and loads one again when its file changes, while the talk goes on.

A plugin exports `apply(ctx, agent)`. What it adds with `ctx.effect(() => { ...; return () => undo })` is taken back when it unloads.

- `agent.tool({ name, description, parameters, run })` gives the model a tool. `run(args)` returns text, or something that becomes JSON.
- `agent.instruct(text)` adds to what the model is told.
- `agent.api` is what the server's script gives: files, data, the model and the talk.

Events, with `ctx.on(name, listener)`:

| Event | When |
| --- | --- |
| `talk/changed` | A message was added, or its text grew |
| `turn/start`, `turn/end` | Around one request. `turn/end` gets `{ ok, changed, error }` |
| `tool/before` | Before a tool runs, with `{ name, args }`. Return a text to stop it, and the model hears the text |
| `tool/after` | After it, with `{ name, args, result }` |
| `data/changed` | The agent changed a record, with `{ key }` |
| `files/changed` | The agent changed a file, with `{ path }` |

The loop goes on by itself when an answer was cut off or empty, when it wrote a tool call as text (DeepSeek's DSML) instead of calling the tool, when the app doesn't start, when an address that it tried still fails, and when the page shows an error after its change. It stops when the same trouble came back three times.

A plugin that throws while it loads is reported, and the one before it stays.
