// The homepage's agent can also change Selvedge itself. It works on a copy in this browser, and sends the change to a branch. Nothing here
// can approve one: an admin does that at /admin/changes.
import { keepLooking, shelfPart } from "../../core/edge/shelf.js";
import { makeChange } from "./change.js";

const text = (description) => ({ type: "string", description });
const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });

const NOTES = `You can also change Selvedge itself, which is the server and everything outside this homepage. Do that only when the person asks for something that app/ can't do, or names the server, the site or Selvedge's own code.

- Those files have tools of their own, which end in _selvedge or _selvedge_file. The other file tools are only for this homepage.
- Read CONTRIBUTING.md first, then what you need. A new feature is a folder in src/features/. Write a test with it, in a *.test.mjs that needs no browser, and change what the docs say when it is no longer true.
- templates/home/app/ is this homepage, so change that with the usual tools.
- Finish with send_selvedge. Until then nothing is kept. It goes live only after its tests pass and an admin approves it at /admin/changes. You can't approve it, so say that it waits there.
- When the tests of a change failed, list_selvedge gives the end of their log. Open that change, mend it, and send it again.
- Never weaken or remove a test to make it pass.`;

// Any other app's agent has none of this. It says so, and where to go.
const ELSEWHERE = (site) => `Your files are only this app's. Selvedge itself, the server that runs this app, can't be changed from here, and neither can its files, such as those in src/ and docs/. When the person asks for that, change nothing, and tell them this: ${
  site ? `an admin of the site can ask for it at ${site}, with the “Change this app” button in the corner. The box in the middle of that page makes a new app instead.` : "whoever runs this server changes it in its git repository."
}`;

async function call(path, body) {
  const response = await fetch(`/api/changes${path}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}

function makeTools() {
  let work = null; // { name, base, was, now }
  const open = async (name) => {
    const { commit, files } = await call(`/files${name ? `?name=${encodeURIComponent(name)}` : ""}`);
    work = { name, base: commit, was: files, now: { ...files } };
    return work;
  };
  const files = async () => (work ?? (await open())).now;
  const read = async (path) => {
    const all = await files();
    if (!Object.hasOwn(all, path)) throw new Error(`There is no ${path}. open_selvedge lists the files`);
    return all[path];
  };
  return [
    {
      name: "list_selvedge",
      description: "List the changes to Selvedge that wait for an admin, with how their tests went.",
      parameters: object({}),
      async run() {
        const { problem, changes } = await call("");
        return { problem, changes: changes.map(({ name, title, files, tests }) => ({ name, title, files: files.map((one) => one.path), tests: tests.state, log: tests.log })) };
      },
    },
    {
      name: "open_selvedge",
      description: "Start on Selvedge's own files, and list them. This leaves what you changed there and didn't send.",
      parameters: object({ change: text("The name of a waiting change to go on with. Leave it out to start from the newest version") }, []),
      run: async ({ change }) => Object.keys((await open(change)).now),
    },
    {
      name: "search_selvedge",
      description: "Find a piece of text in Selvedge's own files. Gives up to 100 lines, each with its file and number.",
      parameters: object({ text: text("Exactly this text, in upper or lower case") }),
      async run({ text }) {
        const found = [];
        for (const [path, all] of Object.entries(await files()))
          if (path !== "package-lock.json") all.split("\n").forEach((line, at) => line.toLowerCase().includes(text.toLowerCase()) && found.push(`${path}:${at + 1}: ${line.trim().slice(0, 200)}`));
        return found.slice(0, 100).join("\n") || "Nothing has that text";
      },
    },
    { name: "read_selvedge_file", description: "Read one of Selvedge's own files.", parameters: object({ path: text("Such as src/core/visit.js") }), run: ({ path }) => read(path) },
    {
      name: "write_selvedge_file",
      description: "Write a whole file of Selvedge's own. It replaces one that is there.",
      parameters: object({ path: text("Such as src/features/stars/server.js"), content: text("All of its text") }),
      async run({ path, content }) {
        (await files())[path] = content;
        return `Wrote ${path}`;
      },
    },
    {
      name: "edit_selvedge_file",
      description: "Replace one piece of a file of Selvedge's own. `old` has to be in the file exactly once.",
      parameters: object({ path: text("The file"), old: text("The text that is there now, with its spaces"), new: text("The text that takes its place") }),
      async run({ path, old, new: next }) {
        const now = await read(path),
          found = old ? now.split(old).length - 1 : 0;
        if (found !== 1) throw new Error(found ? `That text is in ${path} ${found} times. Take in more of what is around it` : `That text isn't in ${path}. Read it again`);
        work.now[path] = now.replace(old, () => next);
        return `Changed ${path}`;
      },
    },
    {
      name: "delete_selvedge_file",
      description: "Delete a file of Selvedge's own.",
      parameters: object({ path: text("The file") }),
      async run({ path }) {
        await read(path);
        delete work.now[path];
        return `Deleted ${path}`;
      },
    },
    {
      name: "send_selvedge",
      description: "Send what you changed in Selvedge's own files. Its tests then run, and it waits for an admin.",
      parameters: object({ title: text("What it does, in one line") }),
      async run({ title }) {
        if (!work) throw new Error("Nothing was changed");
        const { name, base, was, now } = work,
          paths = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((path) => was[path] !== now[path]);
        const sent = await call("", { name, base, title, files: Object.fromEntries(paths.map((path) => [path, now[path] ?? null])) });
        work = { name: sent.name, base: sent.commit, was: { ...now }, now };
        return `Sent ${paths.join(", ")} as ${sent.name}. Its tests run now, which takes a minute or two. It waits for an admin at /admin/changes`;
      },
    },
  ];
}

/** What waits for an admin, on the shelf above the homepage's chat. */
function shelf({ state, make, ask, say }) {
  if (state.id !== "home") return;
  const part = shelfPart(null),
    show = makeChange({ call, dialog: ask, after: async (said) => (say(said), await look()) });
  let now, running;
  const look = keepLooking(
    async () => {
      const { changes } = await call("");
      running = changes.some(({ tests }) => /waiting|running/.test(tests.state));
      if (now === JSON.stringify(changes)) return;
      now = JSON.stringify(changes);
      const n = changes.length;
      part.show(n ? [make("span", { class: "count" }, n), `change${n === 1 ? "" : "s"} to Selvedge`] : null, n ? changes.map(show) : null);
    },
    () => (running ? 15_000 : 120_000),
  );
  return part.element;
}

export default [
  { home: true, for: "owner", in: "shelf", place: 30, show: shelf },
  { home: true, for: "owner", in: "links", place: 90, show: ({ state, make }) => state.id === "home" && make("a", { href: "/admin/changes" }, "Changes to Selvedge") },
  { home: true, agent: () => ({ tools: makeTools(), notes: NOTES }) },
  { agent: ({ state }) => ({ notes: ELSEWHERE(!state.one && state.signIn && new URL(state.signIn, location.href).origin) }) },
];
