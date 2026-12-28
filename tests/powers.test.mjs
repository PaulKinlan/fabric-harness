// What the build of a change that nobody approved must not be able to do.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import { powers } from "../scripts/powers.mjs";

let folder, server, api, status, root,
  tokens = 403;
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd: root, stdio: "pipe" });
before(async () => {
  folder = await mkdtemp(`${tmpdir()}/selvedge-powers-`);
  root = `${folder}/clone`;
  execFileSync("git", ["init", "-q", "--bare", `${folder}/hub.git`]);
  execFileSync("git", ["init", "-q", "-b", "change/x", root]);
  git("commit", "-q", "--allow-empty", "-m", "One");
  server = http.createServer((request, response) => {
    response.writeHead(request.url === "/accounts" ? 200 : request.method === "POST" ? tokens : status, { "content-type": "application/json" });
    response.end(JSON.stringify({ result: [{ id: "acc" }] }));
  });
  await new Promise((next) => server.listen(0, "127.0.0.1", next));
  api = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.closeAllConnections();
  server?.close();
  if (folder) await rm(folder, { recursive: true, force: true });
});

test("a build says when its token or its clone could change the live site", async () => {
  const env = { ...process.env, no_proxy: "*", NO_PROXY: "*" };
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.CLOUDFLARE_ACCOUNT_ID;
  const found = (more) => powers({ env: { ...env, ...more }, root, api });
  git("remote", "add", "origin", `${folder}/nothing.git`);
  assert.match((await found({})).join(), /didn't say whether/);
  git("remote", "set-url", "origin", `${folder}/hub.git`);
  assert.deepEqual(await found({}), ["its clone can push to main"]);
  assert.equal(execFileSync("git", ["for-each-ref"], { cwd: `${folder}/hub.git`, encoding: "utf8" }), ""); // It only asked.
  const token = async (given, more) => {
    status = given;
    return (await found({ CLOUDFLARE_API_TOKEN: "t", ...more })).filter((one) => !one.includes("clone"));
  };
  assert.deepEqual(await token(403), []);
  assert.deepEqual(await token(403, { CLOUDFLARE_ACCOUNT_ID: "acc" }), []);
  assert.deepEqual(await token(200), ["its token can do more than read builds"]);
  assert.match((await token(500)).join(), /answered 500/);
  tokens = 404; // It may make them, but there is no such repository.
  assert.deepEqual(await token(403), ["its token may be able to make one that pushes to main (404)"]);
});
