// Stand-ins for the tests: the part of Cloudflare's API that builds.js reads, and the container that runs the tests of a change.
import http from "node:http";

export async function startBuilds() {
  const waiting = new Map(); // The commits whose tests run, with what ends each.
  const given = {
    settings: { previews_enabled: false, production_settings: { build_token_uuid: "deploys" }, previews_base_config: { build_token_uuid: "deploys" } },
    /** Ends the tests of this commit, as soon as they run. */
    async finish(commit, code, log = "") {
      for (let i = 0; !waiting.has(commit); i++) {
        if (i > 200) throw new Error(`The tests of ${commit} didn't start`);
        await new Promise((next) => setTimeout(next, 50));
      }
      waiting.get(commit)(JSON.stringify({ code, log }));
      waiting.delete(commit);
    },
  };
  const server = http.createServer((request, response) => {
    const commit = /^\/tests\/([0-9a-f]{40})$/.exec(request.url)?.[1];
    if (commit) return void waiting.set(commit, (text) => response.end(text));
    const result = request.headers.authorization === "Bearer a-token" && request.url === "/accounts/acc/builds/workers/tag" && given.settings;
    response.writeHead(result ? 200 : 403, { "content-type": "application/json" });
    response.end(JSON.stringify(result ? { success: true, result } : { success: false, errors: [{ message: "Not allowed" }] }));
  });
  await new Promise((next) => server.listen(0, "127.0.0.1", next));
  const address = `http://127.0.0.1:${server.address().port}`;
  return Object.assign(given, {
    env: { BUILDS_API: address, BUILDS_ACCOUNT: "acc", BUILDS_TOKEN: "a-token", BUILDS_WORKER: "tag", BUILDS_TEST_TOKEN: "reads", TESTS_AT: `${address}/tests` },
    stop: () => (server.closeAllConnections(), server.close()),
  });
}
