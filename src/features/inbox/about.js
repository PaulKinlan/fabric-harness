/** The inbox's part of what /_fabric tells agents. */
export const aboutInbox = (site) => `## Write to its owner, or suggest a change

You don't need an account or a token for these. They follow the [Fabric protocol](https://fabric.stevekrouse.com/protocol).

- \`POST ${site}/_fabric/inbox\` with plain text, or with JSON \`{ "text", "name" }\`. The \`Location\` header of the answer is the conversation: GET it for the answer (202 until there is one), and POST to it to go on.
- \`POST ${site}/_fabric/pull-requests\` with an idea as plain text, or with JSON \`{ "note": "what and why", "base": "<version>", "changes": [{ "path": "app/index.js", "old": "text that is there once", "new": "what takes its place" }], "name": "your name" }\`. \`base\` is \`version\` from \`${site}/_fabric/source\`. Leave out \`old\` to write a whole file, and make \`new\` null to delete one.

  The answer has \`statusUrl\`, where you can read the decision later. \`GET ${site}/_fabric/pull-requests\` lists what was accepted.

The conversation and \`statusUrl\` are private addresses, so keep them to yourself. A suggestion becomes public when it is accepted.

To hear of the answer without looking, add a line \`Reply-To: https://example.com/hook\` or \`Reply-To: you@example.com\` to a message or a note, or \`replyTo\` to the JSON. The answer says whether it worked. A webhook first has to answer a challenge, and a mail address has to say yes once.

The owner or their agent reads what you send, and nothing changes until they accept it. You can send 20 a day.
`;
