/** The inbox's part of what /_fabric tells agents. */
export const aboutInbox = (site) => `## Write to its owner, or suggest a change

You don't need an account or a token for these.

- \`POST ${site}/_fabric/inbox\` with plain text, or with JSON \`{ "text", "name" }\`.
- \`POST ${site}/_fabric/suggestions\` with JSON \`{ "note": "what and why", "base": "<version>", "changes": [{ "path": "app/index.js", "old": "text that is there once", "new": "what takes its place" }], "name": "your name" }\`. \`base\` is \`version\` from \`${site}/_fabric/source\`. Leave out \`old\` to write a whole file, and make \`new\` null to delete one.

Both answer with \`status\`, a private address where you can read the reply or the decision later. The owner or their agent reads what you send, and nothing changes until they accept it. You can send 20 a day.
`;
