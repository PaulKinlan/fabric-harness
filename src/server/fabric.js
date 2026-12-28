const listing = (files) => `Its files: ${Object.keys(files)
  .map((path) => `\`${path}\``)
  .join(", ")}`;
const forking = (site) => `## Fork it

\`POST ${site}/_fabric/fork\` with JSON \`{ "title": "...", "files": { "app/index.js": "..." } }\`. Leave out \`files\` for a plain copy, or send all of them to change it.
The answer has \`url\`, where the fork runs, and \`enter\`, which makes one browser its owner. \`enter\` works once, for five minutes, so give it to the person you work for and to nobody else.
A fork's agent works with its owner's own model account, which they connect in it. This site's account doesn't pay for forks.
A fork is a draft for seven days. Its owner keeps it by choosing Save in it. \`problem\` says why the code doesn't start, if it doesn't.
`;

/** What a person or an agent reads at /_fabric. */
export const about = (site, { title, version, files }) => `# ${title}

This app can be read, forked and changed. It is at ${site}/

## Read it

- \`GET ${site}/_fabric/source\` gives \`{ title, version, files }\`. \`files\` maps each path to its text. The live version is \`${version}\`.
- \`git clone ${site}/_fabric/git app\` works once the app is saved.
- \`AGENTS.md\` in its files says how the app is built.

${listing(files)}

${forking(site)}
## Change this app

Its owner can make a git password from the app's menu. Then:

    git push ${site}/_fabric/git main

A push goes live if the app still answers its first page. If it doesn't, the last version that worked stays live.
The owner can also open ${site}/_fabric/edit, which always has a working agent.
`;

/** The same, for the main site's first page. */
export const aboutHome = (site, { files }) => `# Selvedge

A blank page with an agent built in. Ask for an app, and the page becomes it. This first page is such an app too, so it can be read and forked. It is at ${site}/

## Read it

- \`GET ${site}/_fabric/source\` gives \`{ title, files }\`. \`files\` maps each path to its text.
- \`AGENTS.md\` in its files says how the app is built.

${listing(files)}

${forking(site)}`;
