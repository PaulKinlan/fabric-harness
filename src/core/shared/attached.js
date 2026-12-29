// Files that go along with a message to the agent. The message names each one on a line of its own, so it stays plain text for every
// agent, chat and list that it passes. The files themselves are in the app's object (src/features/attachments).
export const FILE = 1_500_000, // Bytes for one file. A row in a Durable Object can hold 2 MB.
  VIDEO = 6_000_000,
  TOGETHER = 8_000_000,
  COUNT = 8,
  STILLS = 12, // For one video.
  LONGEST = TOGETHER * 1.4 + 100_000; // As JSON, with the bytes in Base64.
export const PICTURE = /^image\/(png|jpeg|webp|gif)$/;
const LINE = /^\[Attached (.+) \(([a-z0-9]{16})\)\]$/;

/** A name that fits on that line. */
export const nameOf = (name) => String(name ?? "").replace(/[\s\p{Cc}\p{Zl}\p{Zp}[\]]+/gu, " ").trim().slice(-100) || "file";
/** `files` are { id, name }. */
export const withAttached = (text, files = []) => [text, ...files.map(({ id, name }) => `[Attached ${nameOf(name)} (${id})]`)].join("\n");
export function splitAttached(message) {
  const files = [],
    lines = String(message ?? "").split("\n").filter((line) => {
      const [, name, id] = LINE.exec(line) ?? [];
      if (id) files.push({ id, name });
      return !id;
    });
  return { text: lines.join("\n").trim(), files };
}

/** An app's files are all text, so anything else goes into it as a module that has the bytes. */
export const asModule = ({ name, type, data }) => `// ${nameOf(name)}
export const type = ${JSON.stringify(type)};
export const bytes = Uint8Array.from(atob("${data}"), (c) => c.charCodeAt(0));
/** The file, as an answer to a request. */
export const response = () => new Response(bytes, { headers: { "content-type": type } });
`;
/** What an agent is told about a video, before its stills. */
export const aboutVideo = (name, { seconds, stills, size }) =>
  `${name} is a video of ${seconds} seconds. You can't play or hear it, but here are ${stills.length} stills from it, at ${stills.map(({ at }) => at).join(", ")} seconds. ${size && size < 1_000_000 ? "It is small enough to go into the app." : "It is too large to go into the app."}`;
/** How to use what was put at `path`. */
export const howToUse = (path, module) =>
  module
    ? `It is at ${path}, as a module. In app/index.js, import { response } from it, and return response() for an address of your choice. Pages then use that address. Don't read the file, because it is long.`
    : `It is at ${path}, as text.`;
export const checkPath = (path, text) => {
  if (!text && !/^app\/.+\.js$/.test(path)) throw new Error("This file isn't text, so it goes into the app as a module. Give a path in app/ that ends in .js, such as app/files/photo.js");
  if (text && !/^app\/.+/.test(path)) throw new Error("Give a path in app/");
};
