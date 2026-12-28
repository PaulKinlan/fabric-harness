// The site's own agent prepares changes to Selvedge's code, and an admin approves them at /admin/changes. How it is set up, and why it is
// safe to run the tests of a change that nobody approved, is in docs/self-hosting.md.
import { Refused, unwrap } from "../../core/core.js";
import { canSee, logOf, testsOf, whyNoTests } from "./builds.js";
import { approve, countChanges, drop, filesOf, listChanges, propose } from "./repository.js";

const forAdmins = (work) => async (visit) => {
  unwrap(await visit.accounts.mustBeAdmin(visit.secret));
  return work(visit);
};
const which = async (visit) => {
  const { name, commit } = await visit.body(5000);
  return { name: String(name), commit: String(commit) };
};
/** The tests of these changes. Without an answer from Cloudflare they are "unknown", and nothing can be approved. */
async function tested(env, changes) {
  try {
    const problem = await whyNoTests(env);
    if (!canSee(env)) return { problem, tests: changes.map(() => ({ state: "unknown" })) };
    const tests = await testsOf(env, changes);
    for (const one of tests) if (one.state === "failed") one.log = await logOf(env, one.build).catch((error) => `The log didn't come: ${error.message}`);
    return { problem, tests };
  } catch (error) {
    if (!(error instanceof Refused) && error.name !== "TimeoutError") console.error("builds", error);
    return { problem: `Cloudflare's builds didn't answer. ${error.message}`, tests: changes.map(() => ({ state: "unknown" })) };
  }
}

async function list({ env }) {
  const changes = await listChanges(env),
    { problem, tests } = await tested(env, changes);
  return { problem, connected: canSee(env), changes: changes.map((change, at) => ({ ...change, tests: tests[at] })) };
}
async function add(visit) {
  const problem = await whyNoTests(visit.env);
  if (problem) throw new Refused(503, problem);
  const { name, base, title, files } = await visit.body();
  return propose(visit.env, { name: name ? String(name) : undefined, base: String(base), title, files });
}
async function accept(visit) {
  const change = await which(visit),
    [{ state }] = await testsOf(visit.env, [change]);
  if (state !== "passed") throw new Refused(409, "Its tests haven't passed, so it can't go live");
  return approve(visit.env, change);
}

export default {
  links: [{ place: 12, href: "/admin/changes", under: "/admin", text: "Changes to approve", short: "Changes", show: (user) => user.admin, waiting: ({ env }) => countChanges(env) }],
  site: {
    "GET /admin/changes": (visit) => visit.page("changes/changes"),
    "GET /api/changes": forAdmins(list),
    "POST /api/changes": forAdmins(add),
    "GET /api/changes/files": forAdmins(({ env, url }) => filesOf(env, url.searchParams.get("name"))),
    "POST /api/changes/approve": forAdmins(accept),
    "POST /api/changes/drop": forAdmins(async (visit) => drop(visit.env, await which(visit))),
  },
};
