import { diff3Merge } from "node-diff3";

const lines = (text) => text.split("\n");

/**
 * Puts the changes from `base` to `theirs` onto `ours`. Each is a map from path to text.
 * A path in `conflicts` keeps the text from `ours`.
 */
export function mergeFiles(base, ours, theirs) {
  const files = { ...ours },
    conflicts = [];
  for (const path of new Set([...Object.keys(base), ...Object.keys(theirs)])) {
    const was = base[path],
      here = ours[path],
      there = theirs[path];
    if (there === was || there === here) continue;
    if (here === was) {
      if (there === undefined) delete files[path];
      else files[path] = there;
      continue;
    }
    if (here === undefined || there === undefined || was === undefined) {
      conflicts.push(path);
      continue;
    }
    const parts = diff3Merge(lines(here), lines(was), lines(there), { excludeFalseConflicts: true });
    if (parts.some((part) => part.conflict)) conflicts.push(path);
    else files[path] = parts.flatMap((part) => part.ok).join("\n");
  }
  return { files, conflicts: conflicts.sort() };
}

/** The paths that differ between two maps. */
export const changedPaths = (before, after) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => before[path] !== after[path]).sort();

const PATH = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!\.git(?:\/|$))[A-Za-z0-9_.-][A-Za-z0-9_./ -]{0,199}$/;

/** Which files in a repository are the app. The others are Selvedge itself. */
export const isAppFile = (path) => path === "AGENTS.md" || path.startsWith("app/") || path.startsWith("agent/");

/** Throws when an app's files aren't something that can be kept. */
export function checkFiles(files) {
  const entries = Object.entries(files ?? {});
  if (!entries.length) throw new Error("There are no files");
  if (entries.length > 300) throw new Error("An app can have up to 300 files");
  let size = 0;
  for (const [path, text] of entries) {
    if (!PATH.test(path) || path.includes("//") || path.endsWith("/")) throw new Error(`"${path.slice(0, 80)}" can't be a file name`);
    if (typeof text !== "string") throw new Error(`${path} isn't text`);
    size += text.length;
  }
  if (size > 1_500_000) throw new Error("An app's files can hold up to 1.5 MB together");
  return files;
}
