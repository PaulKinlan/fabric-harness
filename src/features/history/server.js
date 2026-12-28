// The versions of an app, its git repository, and where it came from, at /_fabric/history. Anyone can read a saved app's versions,
// because anyone can clone its repository, and its commits say the same.
import { outcome, Refused, unwrap } from "../../core/core.js";
import { changedPaths } from "../../core/shared/merge.js";
import { ID } from "../../core/visit.js";

const PAGE = 50;

/** What this app was copied from: { title, url }, without a url when it can't be opened. Null when it started blank. */
async function originOf(visit, from) {
  const { env, home } = visit;
  if (!from) return null;
  if (/^https?:/.test(from)) return { title: new URL(from).host, url: from };
  if (!env.HOME) return { title: null };
  if (from === "home") return { title: "Selvedge's homepage", url: `${home}/` };
  const { ok } = ID.test(from) ? await env.APPS.getByName(from).state(null) : {};
  return ok && !ok.draft ? { title: ok.title, url: `${visit.appAt(from)}/` } : { title: null };
}
const numberIn = (value) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new Refused(404, "There is no such version");
  return n;
};

async function data(visit) {
  const { app, url, site } = visit,
    me = await visit.me(),
    before = url.searchParams.get("before"),
    // First, because the homepage takes in a new deploy there.
    { id, title, from, draft, owner, problem, git, one, copyAt } = await site.state(visit, unwrap(await app.state(me)));
  return {
    ...{ title, draft, owner, problem: problem ?? null },
    from: await originOf(visit, from),
    clone: draft ? null : `${url.origin}/_fabric/git`,
    push: owner && !draft && id !== "home", // Nobody can push to the homepage, which is in Selvedge's own repository.
    hasKey: Boolean(git),
    copyAt: one ? copyAt : "here",
    ...unwrap(await app.versions(me, before ? numberIn(before) : null)),
  };
}

const methods = {
  /** The newest versions, or those before number `before`. Only the owner sees steps that changed data and no code, as those aren't in git. */
  versions(who, before) {
    return outcome(async () => {
      const { owner, draft } = this.need(),
        yours = owner === who;
      if (draft && !yours) return { versions: [], more: false, head: null, live: null };
      const rows = this.steps("n < ? AND (oid IS NOT NULL OR ?) ORDER BY n DESC LIMIT ?", before ?? Number.MAX_SAFE_INTEGER, yours ? 1 : 0, PAGE + 1),
        shown = ({ turn: _, records, undoable, ...step }) => ({ ...step, ...(yours && { records, undoable }) });
      return { versions: rows.slice(0, PAGE).map(shown), more: rows.length > PAGE, head: this.read("head"), live: this.read("live") };
    });
  },
  versionAt(who, n) {
    const { owner, draft } = this.need(),
      step = this.sql.exec("SELECT n, oid, message FROM steps WHERE n = ? AND oid IS NOT NULL", n).toArray()[0];
    if (!step || (draft && owner !== who)) throw new Refused(404, "There is no such version");
    return step;
  },
  /** What one version changed since the version before it. A push can bring several commits, and is one version. */
  changesIn(who, n) {
    return outcome(async () => {
      const { oid } = this.versionAt(who, n),
        last = this.sql.exec("SELECT oid FROM steps WHERE n < ? AND oid IS NOT NULL ORDER BY n DESC LIMIT 1", n).toArray()[0]?.oid;
      return this.repo(async (repo) => {
        if (!(await repo.has(oid))) throw new Refused(404, "That version is gone from the repository");
        const from = last && (await repo.has(last)) ? last : await repo.parentOf(oid),
          after = await repo.files(oid),
          paths = Object.keys(after).sort();
        // In a repository, everything that changed: a push or a deploy can change the server and not the app.
        if (repo.changes) return { oid, paths, commits: from === last ? await repo.commitsSince(from, oid) : [], changes: await repo.changes(from, oid) };
        const before = from ? await repo.files(from) : {};
        return { oid, paths, commits: [], changes: changedPaths(before, after).map((path) => ({ path, before: before[path] ?? null, after: after[path] ?? null })) };
      });
    });
  },
  /** What this person last saved by using the app, which undoLast() takes back. */
  lastSave(who) {
    return outcome(async () => {
      this.need();
      const run = who && this.log.lastRun(who),
        entries = run ? this.log.db.group("run", run).filter((entry) => entry.active) : [];
      return entries.length ? { at: entries[0].at, keys: [...new Set(entries.map((entry) => entry.key))] } : null;
    });
  },
  /** Makes the code what it was in version `n`, as a new version. The data stays. */
  goBack(who, n) {
    return outcome(async () => {
      this.need(who);
      const { oid, message } = this.versionAt(who, n);
      return this.inTurn(async () => {
        const { same, problem } = await this.change(async (repo, head) => {
          if (!(await repo.has(oid))) throw new Refused(404, "That version is gone from the repository");
          const files = await repo.files(oid);
          this.check(files);
          return { was: await repo.files(head), files, conflicts: [], step: { message: `Go back to: ${message}`.slice(0, 200), by: who } };
        });
        return { same: Boolean(same), problem };
      });
    });
  },
};

export default {
  app: {
    "GET /_fabric/history": (visit) => visit.page("history/history"),
    "GET /_fabric/history/data": data,
    "GET /_fabric/history/version": async (visit) => unwrap(await visit.app.changesIn(await visit.me(), numberIn(visit.url.searchParams.get("n")))),
    "GET /_fabric/history/last-save": async (visit) => unwrap(await visit.app.lastSave(await visit.me())),
    "POST /_fabric/history/go-back": async (visit) => unwrap(await visit.app.goBack(await visit.me(), numberIn((await visit.body(1000)).n))),
  },
  objects: { App: { methods } },
  gives: {
    editor: [
      { place: 10, href: "/_fabric/history", text: "History" },
      { place: 20, href: "/_fabric/history#git", text: "Git" },
    ],
  },
  about: [
    {
      on: ["app", "site"],
      in: "read",
      place: 15,
      text: ({ url }) => `- \`${url.origin}/_fabric/history\` is a page with every version. \`GET /_fabric/history/data\` is the same in JSON, and \`/_fabric/history/version?n=<n>\` is what one of them changed.`,
    },
  ],
};
