// The files as they are on the page, beside the version they came from. It draws nothing.
import { changedPaths, checkFiles, isAppFile, mergeFiles } from "../../core/shared/merge.js";

export class Workspace {
  /** Which version `saved` is, as the server names it. */
  at = null;
  saved = {};
  now = {};
  /** Files that changed here and in what is saved, on the same lines. Someone has to choose. */
  clashes = new Set();

  get unsaved() {
    return changedPaths(this.saved, this.now);
  }
  /** What the server needs: each changed file, and null for one that is gone. */
  get changes() {
    return Object.fromEntries(this.unsaved.map((path) => [path, this.now[path] ?? null]));
  }
  /** Throws when a file can't have this name. */
  checkName(path) {
    if (path in this.now) throw new Error(`There is a ${path} already`);
    if (!isAppFile(path)) throw new Error("Put it in app/ or agent/");
    checkFiles({ [path]: "" });
  }
  add(path, text = "") {
    this.checkName(path);
    this.now[path] = text;
  }
  rename(from, to) {
    this.add(to, this.now[from]);
    this.remove(from);
  }
  remove(path) {
    delete this.now[path];
    this.clashes.delete(path);
  }
  /** Back to the saved version of one file. */
  revert(path) {
    if (path in this.saved) this.now[path] = this.saved[path];
    else delete this.now[path];
    this.clashes.delete(path);
  }
  /**
   * Takes in a newer version, and keeps what isn't saved. `sent` is what was just saved of this, when that is where the version
   * comes from: someone may have typed on since. Gives the paths whose text here is another one now.
   */
  take({ at, files }, sent = this.saved) {
    const before = this.now,
      { files: merged, conflicts } = mergeFiles(sent, files, before);
    for (const path of conflicts) {
      if (path in before) merged[path] = before[path];
      else delete merged[path];
      this.clashes.add(path);
    }
    this.at = at;
    this.saved = { ...files };
    this.now = merged;
    for (const path of this.clashes) if (merged[path] === files[path]) this.clashes.delete(path);
    return changedPaths(before, merged);
  }
}
