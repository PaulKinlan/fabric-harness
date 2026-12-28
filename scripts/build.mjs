// Puts the browser's files together in dist/. `templates` are what a new app starts with, for each agent.
import { build } from "esbuild";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url).pathname;
const read = async (folder) => {
  const files = {};
  for (const entry of await readdir(root + folder, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) {
      const path = `${entry.parentPath}/${entry.name}`;
      files[path.slice((root + folder).length + 1)] = await readFile(path, "utf8");
    }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
};

await rm(`${root}dist`, { recursive: true, force: true });
await mkdir(`${root}dist/templates`, { recursive: true });
const fabric = `${root}dist/public/_fabric`;
const common = await read("templates/common");
for (const name of ["cordis", "pi"]) {
  const files = { ...common, ...(await read(`templates/${name}`)) };
  const agent = Object.entries(files).filter(([path]) => path.startsWith("agent/"));
  await mkdir(`${fabric}/built-in/${name}/agent`, { recursive: true });
  await writeFile(`${fabric}/built-in/${name}/agent/files.json`, JSON.stringify(Object.fromEntries(agent)));
  await writeFile(`${root}dist/templates/${name}.json`, JSON.stringify(files));
  for (const [path, text] of agent) {
    const to = `${fabric}/built-in/${name}/${path}`;
    await mkdir(to.slice(0, to.lastIndexOf("/")), { recursive: true });
    await writeFile(to, text);
  }
}
await cp(`${root}src/page`, `${root}dist/public`, { recursive: true });
for (const name of ["own.css", "edit.js", "favicon.svg"]) await cp(`${root}src/page/${name}`, `${fabric}/${name}`);
const options = { bundle: true, format: "esm", minify: true, target: "es2023", logLevel: "warning" };
await Promise.all([
  build({ ...options, entryPoints: [`${root}src/browser/agent.js`], outfile: `${fabric}/agent.js`, external: ["/_fabric/*"], loader: { ".css": "text" } }),
  build({ ...options, stdin: { contents: 'export * from "cordis";', resolveDir: root }, outfile: `${fabric}/lib/cordis.js` }),
  build({
    ...options,
    stdin: { contents: 'export { Agent } from "@earendil-works/pi-agent-core"; export { createAssistantMessageEventStream } from "@earendil-works/pi-ai";', resolveDir: root },
    outfile: `${fabric}/lib/pi.js`,
    platform: "browser",
  }),
]);
