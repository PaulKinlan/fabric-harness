// Starts the site on this computer, with local copies of everything from Cloudflare and a scripted model.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";

const here = new URL("../", import.meta.url).pathname;

/** A port that nothing uses. */
export async function freePort() {
  const server = http.createServer();
  await new Promise((next) => server.listen(0, "127.0.0.1", next));
  const { port } = server.address();
  await new Promise((next) => server.close(next));
  return port;
}

/**
 * `root` is another clone to run, and `keep` a folder for its data that stays when it stops.
 * Another program can take a free port before the site does. Then it starts again on others, unless the caller chose the port.
 */
export async function startSite(options = {}) {
  for (let left = 3; ; left--) {
    try {
      return await start(options);
    } catch (error) {
      if (options.port || !left || !/Address already in use/.test(error.message)) throw error;
    }
  }
}

async function start({ port, vars = {}, root = here, keep }) {
  port ??= await freePort();
  const folder = keep ?? (await mkdtemp(`${tmpdir()}/selvedge-`));
  // The same settings as the real ones, but the model is a Worker of ours. The real binding would ask for an account, and cost money.
  const text = (await readFile(`${root}wrangler.jsonc`, "utf8")).replace(/^\s*\/\/.*$/gm, "").replace(/(["\d\]}],?)\s*\/\/ .*$/gm, "$1").replace(/,(\s*[}\]])/g, "$1");
  const config = JSON.parse(text);
  delete config.env;
  delete config.$schema;
  config.main = `${root}${config.main}`;
  config.assets.directory = `${root}${config.assets.directory}`;
  config.services = [
    { binding: "AI", service: "scripted-model", entrypoint: "Model" },
    { binding: "EMAIL", service: "scripted-model", entrypoint: "Mail" },
  ];
  Object.assign(config.vars, { HOME: "localhost", PRIVATE: "off", NEW_APPS_WHO: "anyone" }, vars);
  const model = { name: "scripted-model", main: `${root}tests/model-worker.js`, compatibility_date: config.compatibility_date };
  await writeFile(`${root}.wrangler-test-${port}.json`, JSON.stringify(config));
  await writeFile(`${folder}/model.json`, JSON.stringify(model));
  const child = spawn(
    `${root}node_modules/.bin/wrangler`,
    ["dev", "-c", `${root}.wrangler-test-${port}.json`, "-c", `${folder}/model.json`, "--port", String(port), "--inspector-port", String(await freePort()), "--persist-to", folder, "--show-interactive-dev-session=false"],
    { cwd: root, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" }, detached: true },
  );
  let log = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (log += data));
  const site = `http://localhost:${port}`;
  const stop = async () => {
    try {
      process.kill(-child.pid);
    } catch {
      // It has stopped.
    }
    // It may still write for a moment.
    if (!keep) await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(`${root}.wrangler-test-${port}.json`, { force: true });
  };
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 240) {
      await stop();
      throw new Error(`The site didn't start:\n${log}`);
    }
    if (await ask(vars.HOME === "" ? `${site}/_fabric/account/me` : `${site}/api/me`).then((answer) => answer.status === 200, () => false)) break;
    await new Promise((next) => setTimeout(next, 250));
  }
  return {
    site,
    port,
    log: () => log,
    stop,
  };
}

/** Serves the stand-in for the router. Gives its address, and stop(). */
export async function startRouter() {
  const server = http.createServer(async (request, response) => {
    const name = /^\/(router|script)\.js$/.exec(request.url)?.[1];
    response.writeHead(name ? 200 : 404, { "content-type": "text/javascript", "access-control-allow-origin": "*" });
    response.end(name && (await readFile(`${here}tests/${name}.js`)));
  });
  await new Promise((next) => server.listen(0, "127.0.0.1", next));
  return { address: `http://127.0.0.1:${server.address().port}`, stop: () => (server.closeAllConnections(), server.close()) };
}

/** The address of a server that passes everything on to `address`, for a Worker that can't look up <id>.localhost. */
export async function startProxy(address) {
  const to = new URL(address),
    server = http.createServer((request, response) => {
      const on = http.request({ host: "127.0.0.1", port: to.port, path: request.url, method: request.method, headers: { ...request.headers, host: to.host } }, (answer) => {
        response.writeHead(answer.statusCode, answer.headers);
        answer.pipe(response);
      });
      on.on("error", () => response.destroy());
      request.pipe(on);
    });
  await new Promise((next) => server.listen(0, "127.0.0.1", next));
  return { address: `http://127.0.0.1:${server.address().port}`, stop: () => (server.closeAllConnections(), server.close()) };
}

/** fetch() that finds <id>.localhost, which Node doesn't look up by itself. A body that isn't text goes as JSON. */
export function ask(address, { method, headers = {}, body, cookie } = {}) {
  const url = new URL(address),
    sent = body === undefined || typeof body === "string" ? body : JSON.stringify(body);
  return new Promise((yes, no) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: url.port,
        path: url.pathname + url.search,
        method: method ?? (sent === undefined ? "GET" : "POST"),
        headers: { host: url.host, origin: url.origin, ...(typeof body === "object" && { "content-type": "application/json" }), ...(cookie && { cookie }), ...headers },
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (data) => (text += data));
        response.on("end", () =>
          yes({
            status: response.statusCode,
            headers: response.headers,
            text,
            get json() {
              return JSON.parse(text);
            },
          }),
        );
      },
    );
    request.on("error", no);
    request.end(sent);
  });
}
