// Selvedge's own repository in Artifacts. Every app's repository is a fork of it, or of another app's. The build packs up the
// repository that this server was built from, and the server brings the one in Artifacts up to date with that.
import { commit } from "../../dist/project.json";
import { HOME_FOLDER, UNCOMMITTED } from "./shared/home.js";
import { mergeFiles } from "./shared/merge.js";
import { createRepo, headOf, withRepo } from "./git.js";

export const PROJECT = "selvedge"; // An app's repository has its id for a name, which is longer.
export const projectCommit = commit;

export const projectPack = async (env) => new Uint8Array(await (await env.ASSETS.fetch("https://assets.invalid/project.pack")).arrayBuffer());

let brought = false;
/** Adds the commits that Artifacts doesn't have yet. An admin's changes to the homepage stay, and are merged with what was deployed.
 * When someone has pushed anything else there, that stays, and nothing is added. */
export async function bringProject(env) {
  if (brought) return;
  // Requests that come together may all do this. Those that push too late look again, and find it done.
  for (let tries = 3; (await headOf(env, PROJECT)) !== commit; ) {
    await createRepo(env, PROJECT);
    const pack = await projectPack(env);
    const done = await withRepo(env, PROJECT, async (repo) => {
      const head = await repo.head();
      if (head && (await repo.has(commit))) return true; // This server is older than what is there.
      await repo.takePack(pack);
      const force = Boolean(head) && (await repo.messageOf(head)) === UNCOMMITTED;
      if (!head || force || (await repo.comesAfter(commit, head))) await repo.startFrom(commit);
      else if (!(await mergeHome(repo, head))) {
        console.warn(`The repository ${PROJECT} has commits that this server wasn't built from`);
        return true;
      }
      return repo.push({ force });
    }, { folder: HOME_FOLDER });
    if (done) break;
    if (!--tries) throw new Error(`The repository ${PROJECT} changed while it was brought up to date`);
  }
  brought = true;
}

/** The deployed version with the homepage from both. When both changed the same lines, the admins' homepage stays whole. */
async function mergeHome(repo, head) {
  const parted = await repo.parting(head, commit);
  if (!parted || (await repo.differsOutside(parted, head))) return false;
  const [was, here, there] = await Promise.all([parted, head, commit].map(repo.files)),
    { files, conflicts } = mergeFiles(was, here, there);
  await repo.startFrom(commit);
  await repo.commit(there, conflicts.length ? here : files, conflicts.length ? "Deploy a new Selvedge, and keep the homepage as it was" : "Deploy a new Selvedge", [head, commit]);
  return true;
}
