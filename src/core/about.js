// What a person or an agent reads at /_fabric. A feature adds to it with `about`, a list of
//   { on: ["app", "site"], in: "read" or "sections", place, text: (visit, source) => markdown }
// "read" is the list of ways to read the code. The rest are sections, in the order of `place`.

/** `parts(name)` gives what the features add there. */
export function writeAbout({ app, env, url }, { title, version, files }, parts) {
  const site = url.origin,
    read = [
      `- \`GET ${site}/_fabric/source\` gives \`{ ${app ? "title, version, files" : "title, files"} }\`. \`files\` maps each path to its text.${app ? ` The live version is \`${version}\`.` : ""}`,
      ...parts("read"),
      app && `- The app is \`app/\`, \`agent/\` and \`AGENTS.md\`. The other files in the repository are Selvedge itself. They come along when you clone, and ${env.HOME ? "changing them has no effect here" : "changing them has an effect after the next deploy"}.`,
      "- `AGENTS.md` in its files says how the app is built.",
    ];
  return `# ${app ? title : "Selvedge"}

${app ? `This app can be read, forked and changed. It is at ${site}/` : `A blank page with an agent built in. Ask for an app, and the page becomes it. This first page is such an app too, so it can be read and forked. It is at ${site}/`}

## Read it

${read.filter(Boolean).join("\n")}

Its files: ${Object.keys(files)
    .map((path) => `\`${path}\``)
    .join(", ")}

${parts("sections").join("\n")}`;
}
