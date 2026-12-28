// The smallest file system that isomorphic-git needs. A repository lives here for one commit, and is then gone.
const clean = (path) => {
  const parts = [];
  for (const part of path.split("/"))
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  return `/${parts.join("/")}`;
};
const fail = (code, path) => Object.assign(new Error(`${code} ${path}`), { code });

export class MemFS {
  constructor() {
    const kept = new Map([["/", null]]); // null is a folder.
    const children = new Map([["/", new Set()]]);
    const parentOf = (path) => path.slice(0, path.lastIndexOf("/")) || "/";
    const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
    const remove = (path) => {
      kept.delete(path);
      children.delete(path);
      children.get(parentOf(path))?.delete(nameOf(path));
    };
    const stat = async (path) => {
      path = clean(path);
      if (!kept.has(path)) throw fail("ENOENT", path);
      const bytes = kept.get(path),
        folder = bytes === null;
      return {
        type: folder ? "dir" : "file",
        mode: folder ? 0o40000 : 0o100644,
        size: folder ? 0 : bytes.length,
        ino: 0,
        mtimeMs: 0,
        ctimeMs: 0,
        uid: 0,
        gid: 0,
        dev: 0,
        isFile: () => !folder,
        isDirectory: () => folder,
        isSymbolicLink: () => false,
      };
    };
    this.promises = {
      stat,
      lstat: stat,
      async readFile(path, options) {
        path = clean(path);
        const bytes = kept.get(path);
        if (bytes == null) throw fail(kept.has(path) ? "EISDIR" : "ENOENT", path);
        return (typeof options === "string" ? options : options?.encoding) ? new TextDecoder().decode(bytes) : bytes;
      },
      async writeFile(path, data) {
        path = clean(path);
        if (!children.has(parentOf(path))) throw fail("ENOENT", path);
        kept.set(path, typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data));
        children.get(parentOf(path)).add(nameOf(path));
      },
      async unlink(path) {
        path = clean(path);
        if (kept.get(path) == null) throw fail("ENOENT", path);
        remove(path);
      },
      async readdir(path) {
        path = clean(path);
        if (!children.has(path)) throw fail(kept.has(path) ? "ENOTDIR" : "ENOENT", path);
        return [...children.get(path)];
      },
      async mkdir(path) {
        path = clean(path);
        if (kept.has(path)) throw fail("EEXIST", path);
        if (!children.has(parentOf(path))) throw fail("ENOENT", parentOf(path));
        kept.set(path, null);
        children.set(path, new Set());
        children.get(parentOf(path)).add(nameOf(path));
      },
      async rmdir(path) {
        path = clean(path);
        if (children.get(path)?.size) throw fail("ENOTEMPTY", path);
        remove(path);
      },
      async readlink(path) {
        throw fail("EINVAL", path);
      },
      async symlink(_target, path) {
        throw fail("EINVAL", path);
      },
      async chmod() {},
    };
  }
}
