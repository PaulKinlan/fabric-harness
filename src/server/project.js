// Selvedge's own repository in Artifacts. Every app's repository is a fork of it, or of another app's. The build packs up the
// repository that this server was built from, and the server brings the one in Artifacts up to date with that.
import { commit } from "../../dist/project.json";
import { createRepo, headOf, withRepo } from "./git.js";

export const PROJECT = "selvedge"; // An app's repository has its id for a name, which is longer.
export const projectCommit = commit;

export const projectPack = async (env) => new Uint8Array(await (await env.ASSETS.fetch("https://assets.invalid/project.pack")).arrayBuffer());

let brought = false;
/** Adds the commits that Artifacts doesn't have yet. When someone has pushed something else there, that stays, and nothing is added. */
export async function bringProject(env) {
  if (brought) return;
  if ((await headOf(env, PROJECT)) !== commit) {
    await createRepo(env, PROJECT);
    const pack = await projectPack(env);
    await withRepo(env, PROJECT, async (repo) => {
      const head = await repo.head();
      if (head && (await repo.has(commit))) return; // This server is older than what is there.
      await repo.takePack(pack);
      if (head && !(await repo.comesAfter(commit, head))) return console.warn(`The repository ${PROJECT} has commits that this server wasn't built from`);
      await repo.startFrom(commit);
      if (!(await repo.push())) console.warn(`The repository ${PROJECT} changed while it was brought up to date`);
    });
  }
  brought = true;
}
