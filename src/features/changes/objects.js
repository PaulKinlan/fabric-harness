// Runs the tests of a change that nobody approved, in a container without a token or a secret. There is one object for each commit.
// docs/self-hosting.md says what keeps this safe.
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { passGit } from "../../core/git.js";
import { PROJECT } from "../../core/project.js";

const LONGEST = 10 * 60_000, // An alarm can take 15 minutes.
  TRIES = 3, // Only for when the container itself fails, or a deploy stops it.
  LOG = 8000;

export class Tests extends DurableObject {
  /** Whether this site can run tests. */
  ready() {
    return Boolean(this.ctx.container || this.env.TESTS_AT);
  }
  /** Gives { state: "waiting", "running", "passed" or "failed", log }. */
  async look() {
    const { state = "waiting", log } = (await this.ctx.storage.get("run")) ?? {};
    return { state, log };
  }
  /** Runs the tests of this commit, once. With `again`, also when they failed. */
  async start(commit, { again = false } = {}) {
    const run = await this.ctx.storage.get("run");
    if (!run || (again && run.state === "failed")) {
      await this.ctx.storage.put("run", { commit, state: "waiting", tries: 0 });
      await this.ctx.storage.setAlarm(Date.now());
    }
    return this.look();
  }
  async forget() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    if (this.ctx.container?.running) await this.ctx.container.destroy();
  }

  // The tests run inside the alarm: it keeps the object awake, and Cloudflare calls it again when a deploy stopped it.
  async alarm() {
    const run = await this.ctx.storage.get("run");
    if (!run || run.state === "passed" || run.state === "failed") return;
    const { commit } = run,
      tries = run.tries + 1;
    if (tries > TRIES) return this.end(commit, { state: "failed", log: "The tests were stopped each time before they ended." });
    await this.ctx.storage.put("run", { commit, state: "running", tries });
    let result;
    try {
      const { code, log } = this.env.TESTS_AT ? await (await fetch(`${this.env.TESTS_AT}/${commit}`)).json() : await this.run(commit);
      result = { state: code === 0 ? "passed" : "failed", log };
    } catch (error) {
      console.error("tests", commit, error);
      const log = `The tests couldn't run: ${error.message}`;
      if (tries >= TRIES) result = { state: "failed", log };
      else if (await this.ctx.storage.get("run")) {
        await this.ctx.storage.put("run", { commit, state: "waiting", tries, log });
        await this.ctx.storage.setAlarm(Date.now() + 30_000);
      }
    }
    if (result) await this.end(commit, result);
  }
  /** Keeps how it went, unless the change was discarded in the meantime. */
  async end(commit, result) {
    if (await this.ctx.storage.get("run")) await this.ctx.storage.put("run", { commit, ...result });
  }

  async run(commit) {
    const { container } = this.ctx;
    if (!container) throw new Error("This site has no container for tests");
    if (container.running) await container.destroy();
    container.start({ image: container.images.base, instance: "standard-3", enableInternet: false });
    const stopped = container.monitor().then(
      () => Promise.reject(new Error("The container stopped")),
      (error) => Promise.reject(error),
    );
    stopped.catch(() => {});
    let timer;
    const late = new Promise((done) => (timer = setTimeout(done, LONGEST, "late")));
    const lines = new Tail(LOG);
    try {
      const reach = this.ctx.exports.Reach({ props: {} });
      for (const host of ["selvedge.internal", "npm.internal"]) await container.interceptOutboundHttp(host, reach);
      const started = container.exec(["sh", "/test.sh", commit], { stderr: "combined", env: { HOME: "/root", CI: "1" } });
      const process = await Promise.race([started, stopped, late]);
      if (process === "late") throw new Error("The container didn't start in time");
      const read = lines.take(process.stdout),
        code = await Promise.race([process.exitCode, stopped, late]);
      if (code === "late") return { code: 1, log: `${lines}\n\nStopped, because this took longer than ${LONGEST / 60_000} minutes.` };
      // Something that the tests left behind may keep the output open.
      await Promise.race([read, new Promise((done) => setTimeout(done, 2000))]);
      return { code, log: String(lines) };
    } finally {
      clearTimeout(timer);
      await container.destroy().catch(() => {});
    }
  }
}

/** The end of a text that comes in pieces, however long it gets. */
class Tail {
  text = "";
  constructor(most) {
    this.most = most;
  }
  async take(stream) {
    try {
      for await (const piece of stream.pipeThrough(new TextDecoderStream())) this.text = (this.text + piece).slice(-this.most);
    } catch {
      // The container is gone, and what came is kept.
    }
  }
  toString() {
    return this.text.replace(/\x1b\[[0-9;]*m/g, "");
  }
}

/** All that the container can reach: Selvedge's repository, which anyone can read, and the packages on npm. Neither can be written to. */
export class Reach extends WorkerEntrypoint {
  async fetch(request) {
    const { hostname, pathname, search, searchParams } = new URL(request.url);
    if (hostname === "npm.internal" && request.method === "GET") {
      const headers = { accept: request.headers.get("accept") ?? "*/*" };
      return fetch(`https://registry.npmjs.org${pathname}${search}`, { headers });
    }
    if (hostname === "selvedge.internal") {
      if (request.method === "GET" && pathname === "/git/info/refs" && searchParams.get("service") === "git-upload-pack") return (await passGit(this.env, PROJECT, "info/refs", request)).response;
      if (request.method === "POST" && pathname === "/git/git-upload-pack" && !search) return (await passGit(this.env, PROJECT, "git-upload-pack", request)).response;
    }
    return new Response("Not here", { status: 403 });
  }
}
