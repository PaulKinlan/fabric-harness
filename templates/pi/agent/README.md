# The agent

It runs on [pi-agent-core](https://www.npmjs.com/package/@earendil-works/pi-agent-core), which brings the loop. `main.js` makes the agent, `model.js` connects its loop to the model, and `chat.js` draws the talk.

- A tool is `{ name, description, parameters, run }` in the list that `tools.js` makes. Add yours there.
- `prompt.js` holds what the model is told.
- `main.js` hears `beforeTool({ name, args })`. Return a text to stop a tool, and the model hears the text.

A change to these files starts the agent again when the request is done. The talk is kept.
