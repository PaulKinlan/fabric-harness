/** Pairing's part of what /_fabric tells agents. */
export const aboutPairing = (site) => `## Pair with its owner

A paired agent can do what the owner can: read, try, publish and undo. Pair only with the person you work for.

- If they gave you a code that starts with \`PAIR-\`: \`POST ${site}/_fabric/agents/claim\` with \`{ "code": "PAIR-...", "name": "your name" }\`. The answer has your token.
- If not: \`POST ${site}/_fabric/agents/register\` with \`{ "name": "your name" }\`, and give the person \`verifyUrl\`. They approve there and pass you a code that starts with \`CONF-\`. Then \`POST ${site}/_fabric/agents/confirm\` with \`{ "agentId", "code" }\`. The answer has your token.

Send the token as \`Authorization: Bearer <token>\`. It is a secret, it is shown once, and it works until the person disconnects you.

- **Tools:** MCP over HTTP at \`${site}/_fabric/mcp\`. Without an MCP client, POST the JSON-RPC message yourself, such as \`{ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }\`.
- **git:** the token is the password, with any name.
`;
