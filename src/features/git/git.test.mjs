import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { promisify } from "node:util";
import { at, useSite } from "../../../tests/app.mjs";

const run = promisify(execFile);
useSite();

test("Selvedge itself can be cloned, with its history, and not pushed to without a password", async () => {
  const folder = await mkdtemp(`${tmpdir()}/selvedge-git-`),
    git = async (...args) => (await run("git", ["-c", "http.proxy=", ...args], { cwd: folder, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*" } })).stdout.trim();
  try {
    await git("clone", "-q", `${at.site}/_fabric/git`, ".");
    const { commit } = JSON.parse(await readFile(new URL("../../../dist/project.json", import.meta.url), "utf8"));
    assert.equal(await git("rev-parse", "HEAD"), commit);
    assert.match(await readFile(`${folder}/src/core/worker.js`, "utf8"), /export default/);
    await writeFile(`${folder}/README.md`, "Mine");
    await git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "-qam", "Mine");
    await assert.rejects(git("push", "-q", "origin", "HEAD:main"));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
