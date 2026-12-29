// The site's own agent prepares changes to Selvedge's code, and an admin approves them at /admin/changes. How it is set up, and why it is
// safe to run the tests of a change that nobody approved, is in docs/self-hosting.md.
import { Refused, unwrap } from "../../core/core.js";
import { whyNoBranch } from "./builds.js";
import { approve, countChanges, drop, filesOf, listChanges, propose } from "./repository.js";

const forAdmins = (work) => async (visit) => {
  unwrap(await visit.accounts.mustBeAdmin(visit.secret));
  return work(visit);
};
const which = async (visit) => {
  const { name, commit } = await visit.body(5000);
  return { name: String(name), commit: String(commit) };
};
// The tests of a commit run in a container of its own (objects.js).
const testsOf = (env, commit) => env.TESTS.get(env.TESTS.idFromName(commit));
/** Why no change can come in now, or null. */
async function whyNot(env) {
  if (!env.TESTS || !(await testsOf(env, "any").ready())) return "This site has no container to run tests in";
  return whyNoBranch(env);
}

async function list({ env }) {
  const changes = await listChanges(env);
  let problem;
  try {
    problem = await whyNot(env);
  } catch (error) {
    if (!(error instanceof Refused) && error.name !== "TimeoutError") console.error("changes", error);
    problem = `Cloudflare's builds didn't answer. ${error.message}`;
  }
  // The tests start here too, for a branch that came in some other way.
  const tests = await Promise.all(changes.map(({ commit }) => (problem ? testsOf(env, commit).look() : testsOf(env, commit).start(commit))));
  return { problem, changes: changes.map((change, at) => ({ ...change, tests: tests[at] })) };
}
async function add(visit) {
  const { env } = visit,
    problem = await whyNot(env);
  if (problem) throw new Refused(503, problem);
  const { name, base, title, files } = await visit.body(),
    sent = await propose(env, { name: name ? String(name) : undefined, base: String(base), title, files });
  await testsOf(env, sent.commit).start(sent.commit);
  if (name) await testsOf(env, String(base)).forget();
  return sent;
}
async function again(visit) {
  const { env } = visit,
    change = await which(visit);
  if (!(await listChanges(env)).some((one) => one.name === change.name && one.commit === change.commit)) throw new Refused(409, "This changed since you opened the page. Look at it again");
  return testsOf(env, change.commit).start(change.commit, { again: true });
}
async function accept(visit) {
  const change = await which(visit),
    tests = testsOf(visit.env, change.commit);
  if ((await tests.look()).state !== "passed") throw new Refused(409, "Its tests haven't passed, so it can't go live");
  const done = await approve(visit.env, change);
  await tests.forget();
  return done;
}
async function discard(visit) {
  const change = await which(visit),
    done = await drop(visit.env, change);
  await testsOf(visit.env, change.commit).forget();
  return done;
}

export default {
  links: [{ place: 12, href: "/admin/changes", under: "/admin", text: "Changes to approve", short: "Changes", show: (user) => user.admin, waiting: ({ env }) => countChanges(env) }],
  site: {
    "GET /admin/changes": (visit) => visit.page("changes/changes"),
    "GET /api/changes": forAdmins(list),
    "POST /api/changes": forAdmins(add),
    "GET /api/changes/files": forAdmins(({ env, url }) => filesOf(env, url.searchParams.get("name"))),
    "POST /api/changes/approve": forAdmins(accept),
    "POST /api/changes/drop": forAdmins(discard),
    "POST /api/changes/test": forAdmins(again),
  },
};
