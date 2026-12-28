// A stand-in for the part of Cloudflare's API that builds.js reads, for the tests.
import http from "node:http";

const branchOf = (build) => build.build_trigger_metadata.branch,
  idOf = (branch) => branch.replaceAll("/", "-"); // The id of a branch's Preview.
export async function startBuilds() {
  const given = {
    settings: { previews_enabled: true, production_settings: { build_token_uuid: "deploys" }, previews_base_config: { build_token_uuid: "reads", build_command: "npm run build:live" } },
    builds: [],
    logs: {},
    /** A build of this change. `outcome` is missing while it runs. */
    build({ name, commit }, outcome, command = "npm run build:live") {
      const build_uuid = `build-${given.builds.length}`;
      given.builds.push({ build_uuid, status: outcome ? "stopped" : "running", build_outcome: outcome ?? null, created_on: new Date(Date.now() + given.builds.length).toISOString(), build_trigger_metadata: { branch: name, commit_hash: commit, build_command: command } });
      return build_uuid;
    },
  };
  const server = http.createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, "http://localhost"),
      log = given.logs[/^\/accounts\/acc\/builds\/builds\/([^/]+)\/logs$/.exec(pathname)?.[1]],
      preview = /^\/accounts\/acc\/builds\/workers\/tag\/previews\/([^/]+)\/builds$/.exec(pathname)?.[1],
      page = Number(searchParams.get("cursor") ?? 0);
    const result =
      request.headers.authorization !== "Bearer a-token" ? null
      : pathname === "/accounts/acc/builds/workers/tag" ? given.settings
      : pathname === "/accounts/acc/builds/workers/tag/builds" ? given.builds.filter((one) => branchOf(one) === "main")
      : pathname === "/accounts/acc/builds/workers/tag/previews" ? [...new Set(given.builds.map(branchOf))].filter((branch) => branch !== "main").map((branch) => ({ preview_id: idOf(branch), branch }))
      : preview ? given.builds.filter((one) => idOf(branchOf(one)) === preview)
      : log ? { lines: [[0, log[page]]], truncated: page < log.length - 1, cursor: String(page + 1) }
      : null;
    response.writeHead(result ? 200 : 403, { "content-type": "application/json" });
    response.end(JSON.stringify(result ? { success: true, result } : { success: false, errors: [{ message: "Not allowed" }] }));
  });
  await new Promise((next) => server.listen(0, "127.0.0.1", next));
  return Object.assign(given, {
    env: { BUILDS_API: `http://127.0.0.1:${server.address().port}`, BUILDS_ACCOUNT: "acc", BUILDS_TOKEN: "a-token", BUILDS_WORKER: "tag", BUILDS_TEST_TOKEN: "reads" },
    stop: () => (server.closeAllConnections(), server.close()),
  });
}
