/** Makes `changes` to `files`, which maps paths to text. Each is { path, old, new }: see tools.js. Throws when one doesn't fit. */
export function applyChanges(files, changes) {
  if (!Array.isArray(changes) || !changes.length) throw new Error("There are no changes");
  const after = { ...files };
  for (const change of changes) {
    const { path, old } = change ?? {},
      text = change?.new;
    if (typeof path !== "string" || !path || path === "__proto__") throw new Error("Each change needs a path");
    const here = Object.hasOwn(after, path) ? after[path] : undefined;
    if (text === null) {
      if (here === undefined) throw new Error(`There is no ${path}`);
      delete after[path];
      continue;
    }
    if (typeof text !== "string") throw new Error(`\`new\` for ${path} has to be text, or null to delete the file`);
    if (old === undefined || old === null) {
      after[path] = text;
      continue;
    }
    if (here === undefined) throw new Error(`There is no ${path}`);
    const parts = typeof old === "string" && old ? here.split(old).length - 1 : 0;
    if (parts !== 1) throw new Error(parts ? `\`old\` is in ${path} ${parts} times. Give more of the text around it` : `\`old\` isn't in ${path}`);
    after[path] = here.replace(old, () => text);
  }
  return after;
}
