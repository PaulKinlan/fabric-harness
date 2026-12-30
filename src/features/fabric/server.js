// Reading an app the way the Fabric protocol says: https://fabric.stevekrouse.com/protocol
// /_fabric itself is in the core, the inbox and pull requests are in the inbox, and how to fork is in the copies.
import { outcome, Refused, unwrap } from "../../core/core.js";
import { forAnyone, json, plain } from "../../core/visit.js";

const hex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
const hashOf = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

const appOf = ({ app, homepage }) => app ?? homepage;
const after = ({ path }, start) => path.slice(start.length).split("/");
/** These addresses answer anyone, with no cookies, so a program can read an app. They run the app's share() each time, so each is counted. */
async function limited(visit) {
  const { full } = await visit.env.METER.getByName("public").take([
    [`app:${visit.id ?? "home"}`, 300],
    [`ip:${await visit.visitor()}`, 600],
    ["all", 100_000],
  ]);
  if (full) throw new Refused(429, "Too many reads of this app today. Try again tomorrow");
}

/** Every file and its hash at /_fabric/source/:version, and one file under it. The version can be `live`. */
async function source(visit) {
  await limited(visit);
  const [version, ...rest] = after(visit, "/_fabric/source/"),
    files = unwrap(await appOf(visit).filesAt(version));
  if (!rest.length) return json(Object.fromEntries(await Promise.all(Object.entries(files).map(async ([path, text]) => [path, await hashOf(text)]))), forAnyone);
  let path;
  try {
    path = decodeURIComponent(rest.join("/"));
  } catch {
    // Not an address of a file.
  }
  if (!path || !Object.hasOwn(files, path)) throw new Refused(404, "There is no such file in that version");
  return plain(files[path], forAnyone.headers); // Never as a page, because its scripts would run here.
}
/** What the app's share() lets a copy have, now. Older versions have no data of their own. */
async function data(visit) {
  await limited(visit);
  const [version, ...rest] = after(visit, "/_fabric/data/"),
    app = appOf(visit);
  if (rest.length || (version !== "live" && version !== unwrap(await app.source()).version)) throw new Refused(404, "Only the live version has data, at /_fabric/data/live");
  return json(unwrap(await app.copy()).seed ?? {}, forAnyone);
}

const methods = {
  filesAt(version) {
    return outcome(async () => {
      const live = unwrap(await this.source()); // The homepage has one before it has a repository.
      if (version === "live" || version === live.version) return live.files;
      if (!this.sql.exec("SELECT 1 FROM steps WHERE oid = ?", version).toArray().length) throw new Refused(404, "There is no such version");
      return this.repo(async (repo) => {
        if (!(await repo.has(version))) throw new Refused(404, "That version is gone");
        return repo.files(version);
      });
    });
  },
};
const both = { "GET /_fabric/source/*": source, "GET /_fabric/data/*": data };

export default {
  site: {
    ...both,
    "GET /llms.txt": ({ url }) =>
      plain(
        `# Selvedge

Selvedge makes apps that people change by talking to an agent. GET ${url.origin}/_fabric says in plain words how to read this site, copy it and work on an app with its owner. With "Accept: application/json", it answers in JSON.

Every app here has a /_fabric at its own address too. The names in it are those of the Fabric protocol: https://fabric.stevekrouse.com/protocol
`,
        forAnyone.headers,
      ),
  },
  app: both,
  objects: { App: { methods } },
  names: [{ on: ["app", "site"], names: (_, { version }) => ({ source: `/_fabric/source/${version}`, data: `/_fabric/data/${version}` }) }],
  about: [
    {
      on: ["app", "site"],
      in: "read",
      place: 5,
      text: ({ url }) =>
        `- This follows the [Fabric protocol](https://fabric.stevekrouse.com/protocol). \`GET ${url.origin}/_fabric\` with \`Accept: application/json\` names what is here. \`${url.origin}/_fabric/source/live\` maps each path to its SHA-256, and \`/_fabric/source/live/<path>\` is one file.`,
    },
  ],
};
