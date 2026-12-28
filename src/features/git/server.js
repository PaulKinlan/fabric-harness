// Git over https, at /_fabric/git: for each app, and for Selvedge's own repository on the main site.
import { outcome, random, Refused, sha256, unwrap } from "../../core/core.js";
import { passGit } from "../../core/git.js";
import { bringProject, PROJECT } from "../../core/project.js";
import { checkFiles } from "../../core/shared/merge.js";

const PLACE = "/_fabric/git/",
  writesTo = (path, url) => path === "git-receive-pack" || url.searchParams.get("service") === "git-receive-pack";

/** Selvedge's own repository. Anyone can clone it, and nobody can push here. */
async function project({ request, env, url, path: address }) {
  const path = address.slice(PLACE.length);
  if (writesTo(path, url)) throw new Refused(403, "This repository can be cloned, and not pushed to");
  if (!["info/refs", "git-upload-pack"].includes(path)) throw new Refused(404, "Not found");
  if (path === "info/refs") await bringProject(env);
  return (await passGit(env, PROJECT, path, request)).response;
}

function repository({ request, url, path: address, app }) {
  const path = address.slice(PLACE.length);
  if (!["info/refs", "git-upload-pack", "git-receive-pack"].includes(path)) throw new Refused(404, "Not found");
  const given = /^Basic (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  let key = null;
  try {
    key = given ? atob(given).split(":").slice(1).join(":") : null;
  } catch {
    // Not a password.
  }
  if (Number(request.headers.get("content-length")) > 20_000_000) throw new Refused(413, "That is too large");
  return app.git(key, writesTo(path, url), path, request);
}

const methods = {
  newKey(who) {
    return outcome(async () => {
      if (this.need(who).draft) throw new Refused(409, "Save the app first. It then gets a repository");
      const key = random(24);
      this.write("key", await sha256(key));
      return key;
    });
  },
  // Anyone can clone, as anyone can read an app's source. Only its owner has the password to push. Another feature can take other
  // passwords with on.gitKey({ key }), and says there who has it, which the step then names.
  async git(key, writes, path, request) {
    if (!this.read("about")) return new Response("There is no app here", { status: 404 });
    const { id, draft } = this.need();
    if (draft) return new Response("This app is a draft, and has no repository yet", { status: 404 });
    let from;
    if (writes) {
      const own = key && (await sha256(key)) === this.read("key");
      if (key && !own) from = (await Promise.all(this.tell("gitKey", { key }))).find(Boolean);
      if (!own && !from)
        return new Response("This needs the app's git password", { status: 401, headers: { "www-authenticate": 'Basic realm="Selvedge"' } });
    }
    if (path !== "git-receive-pack") return (await passGit(this.env, id, path, request)).response;
    return this.inTurn(async () => {
      const { pushed, response } = await passGit(this.env, id, path, request);
      if (pushed) await this.afterPush(from);
      return response;
    });
  },
  async afterPush(from) {
    const { owner } = this.need();
    await this.repo(async (repo) => {
      const head = await repo.head();
      if (!head || head === this.read("head")) return;
      const files = await repo.files(head);
      let problem;
      try {
        checkFiles(files);
      } catch (error) {
        problem = error.message;
      }
      this.step({ oid: head, message: `Pushed with git${from ? ` (${from})` : ""}`, by: owner });
      if (!problem) return void (await this.settle(head, files));
      this.write("head", head);
      this.write("problem", problem);
    });
  },
};

export default {
  site: { "GET /_fabric/git/*": project, "POST /_fabric/git/*": { outside: true, run: project } },
  app: {
    "GET /_fabric/git/*": repository,
    "POST /_fabric/git/*": { outside: true, run: repository },
    "POST /_fabric/api/git-key": async (visit) => ({ key: unwrap(await visit.app.newKey(await visit.me())), url: `${visit.url.origin}/_fabric/git` }),
  },
  objects: {
    App: {
      methods,
      state({ yours }) {
        return yours && { git: Boolean(this.read("key")) };
      },
    },
  },
  about: [
    {
      on: ["app"],
      in: "read",
      place: 10,
      text: ({ url }) => `- \`git clone ${url.origin}/_fabric/git app\` works once the app is saved. The repository is a fork of Selvedge's, or of the app that this one was copied from, so it has their history too.`,
    },
    {
      on: ["site"],
      in: "read",
      place: 10,
      text: ({ url }) => `- \`git clone ${url.origin}/_fabric/git selvedge\` gives the whole project, with the server. An app's repository is a fork of it.`,
    },
    {
      on: ["app"],
      in: "sections",
      place: 30,
      text: ({ url }) => `## Change this app

Its owner can make a git password from the app's menu. Then:

    git push ${url.origin}/_fabric/git main

A push goes live if the app still answers its first page. If it doesn't, the last version that worked stays live.
The owner can also open ${url.origin}/_fabric/edit, which always has a working agent.
`,
    },
  ],
};
