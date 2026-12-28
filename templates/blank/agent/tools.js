// What the model can do. Each tool is { name, description, parameters, run }. `heard` is told about each change: heard("file", path), heard("data", key).
const text = (description) => ({ type: "string", description });
const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });

export function makeTools(api, heard = () => {}) {
  const read = async (path) => {
    const files = await api.files.all();
    if (!Object.hasOwn(files, path)) throw new Error(`There is no ${path}. There is: ${Object.keys(files).join(", ")}`);
    return files[path];
  };
  const write = async (path, content) => {
    await api.files.write(path, content);
    heard("file", path);
  };
  return [
    {
      name: "read_file",
      description: "Read one of the app's files.",
      parameters: object({ path: text("Such as app/index.js") }),
      run: ({ path }) => read(path),
    },
    {
      name: "write_file",
      description: "Write a whole file. It replaces one that is there.",
      parameters: object({ path: text("Such as app/style.css"), content: text("All of its text") }),
      async run({ path, content }) {
        await write(path, content);
        return `Wrote ${path}`;
      },
    },
    {
      name: "edit_file",
      description: "Replace one piece of a file. `old` has to be in the file exactly once.",
      parameters: object({ path: text("The file"), old: text("The text that is there now, with its spaces"), new: text("The text that takes its place") }),
      async run({ path, old, new: next }) {
        const now = await read(path),
          found = old ? now.split(old).length - 1 : 0;
        if (found !== 1) throw new Error(found ? `That text is in ${path} ${found} times. Take in more of what is around it` : `That text isn't in ${path}. Read it again`);
        await write(path, now.replace(old, () => next));
        return `Changed ${path}`;
      },
    },
    {
      name: "delete_file",
      description: "Delete a file.",
      parameters: object({ path: text("The file") }),
      async run({ path }) {
        await api.files.delete(path);
        heard("file", path);
        return `Deleted ${path}`;
      },
    },
    {
      name: "try_app",
      description: "Ask the app, as you have changed it, for one address, and get its status and text. It uses the app's real data.",
      parameters: object(
        { path: text("Such as / or /items?sort=name"), method: text("GET if you leave it out"), body: text("What to send"), type: text("The body's content type, such as application/x-www-form-urlencoded") },
        ["path"],
      ),
      run: (request) => api.try(request),
    },
    {
      name: "list_data",
      description: "List the records in the app's shared data.",
      parameters: object({ prefix: text("Only keys that start with this") }, []),
      run: ({ prefix }) => api.data.list(prefix),
    },
    {
      name: "put_data",
      description: "Save one record in the app's shared data.",
      parameters: object({ key: text("Its key"), value: { description: "Any JSON" } }),
      async run({ key, value }) {
        await api.data.put(key, value);
        heard("data", key);
        return `Saved ${key}`;
      },
    },
    {
      name: "delete_data",
      description: "Delete one record from the app's shared data.",
      parameters: object({ key: text("Its key") }),
      async run({ key }) {
        await api.data.delete(key);
        heard("data", key);
        return `Deleted ${key}`;
      },
    },
  ];
}

const MOST = 40_000;
/** A tool's answer, as the text that the model gets. */
export const asText = (result) => {
  const all = typeof result === "string" ? result : (JSON.stringify(result) ?? "Done");
  return all.length > MOST ? `${all.slice(0, MOST)}\n(cut: ${all.length - MOST} more characters)` : all;
};
