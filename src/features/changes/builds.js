// What Cloudflare's builds say about a commit: whether its tests ran, and what came out. This only reads.
import { Refused } from "../../core/core.js";

const TESTS = /\bbuild:live\b/, // The command that runs the tests (scripts/live.mjs).
  PAGES = 10;

async function ask({ BUILDS_API = "https://api.cloudflare.com/client/v4", BUILDS_ACCOUNT, BUILDS_TOKEN }, path) {
  const response = await fetch(`${BUILDS_API}/accounts/${BUILDS_ACCOUNT}/builds/${path}`, { headers: { authorization: `Bearer ${BUILDS_TOKEN}` }, signal: AbortSignal.timeout(15_000) }),
    answer = await response.json().catch(() => ({}));
  if (!response.ok || !answer.success) throw new Refused(502, `Cloudflare's builds didn't answer (${response.status}). ${answer.errors?.[0]?.message ?? ""}`.trim());
  return answer.result;
}

/** Whether the site was given what it needs to ask Cloudflare. */
export const canSee = (env) => Boolean(env.BUILDS_ACCOUNT && env.BUILDS_TOKEN && env.BUILDS_WORKER);

/** Why a branch can't be tested now, or null. A build runs the branch's own scripts, so nothing is pushed unless such a build
 * gets the one token that someone checked can't deploy, BUILDS_TEST_TOKEN. Cloudflare doesn't tell what a token may do, and those that it
 * makes for builds can deploy. */
export async function whyNoTests(env) {
  if (!canSee(env)) return "The setup isn't finished, so the site can't see how the tests of a change go. An admin finds the steps at /admin/changes";
  const { previews_enabled: on, previews_base_config: branches, production_settings: live } = await ask(env, `workers/${env.BUILDS_WORKER}`);
  if (!branches) return "In Cloudflare, Previews Base has no settings yet";
  const token = branches.build_token_uuid;
  if (!token || !live?.build_token_uuid || token === live.build_token_uuid) return "In Cloudflare, the token under Previews Base is still the one that deploys this site. Make a new one there, as in step 3";
  if (token !== env.BUILDS_TEST_TOKEN) return `In Cloudflare, Previews Base has a token that nobody has confirmed yet. Check that it can only read, as in step 4, and then do step 5 with its id, ${token}`;
  if (!TESTS.test(branches.build_command)) return "In Cloudflare, the build command under Previews Base doesn't run the tests. It has to be npm run build:live";
  if (!on) return "“Builds for Preview branches” is off in Cloudflare, so nothing would test a change. Everything else is right, so turn it on";
  return null;
}

/** Gives, for each { name, commit }, one of "waiting", "running", "passed" and "failed", with the build's id. */
export async function testsOf(env, changes) {
  // The Worker's own list has only the builds of main. Each other branch has a Preview, with its builds.
  const previews = changes.length ? await ask(env, `workers/${env.BUILDS_WORKER}/previews?per_page=200`) : [];
  const buildsOf = async (name) => {
    const of = previews.filter((one) => one.branch === name).map((one) => ask(env, `workers/${env.BUILDS_WORKER}/previews/${one.preview_id}/builds`));
    return (await Promise.all(of)).flat();
  };
  return Promise.all(
    changes.map(async ({ name, commit }) => {
      const build = (await buildsOf(name))
        .filter(({ build_trigger_metadata: about }) => about?.commit_hash === commit && about.branch === name && TESTS.test(about.build_command))
        .sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on))[0];
      if (!build) return { state: "waiting" };
      return { state: build.status !== "stopped" ? "running" : build.build_outcome === "success" ? "passed" : "failed", build: build.build_uuid };
    }),
  );
}

/** The end of a build's log. */
export async function logOf(env, build) {
  const lines = [];
  let cursor;
  for (let page = 0; page < PAGES; page++) {
    const got = await ask(env, `builds/${build}/logs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    lines.push(...got.lines.map(([, text]) => text));
    if (!got.truncated || !got.cursor || got.cursor === cursor) break;
    cursor = got.cursor;
  }
  return lines.join("\n").slice(-8000);
}
