export class Refused extends Error {
  constructor(status, message, more) {
    super(message);
    this.status = status;
    this.more = more;
  }
}

// An error that crosses from a Durable Object loses its class, so an answer that can be refused crosses as data.
export const outcome = async (work) => {
  try {
    return { ok: await work() };
  } catch (error) {
    if (error instanceof Refused) return { status: error.status, error: error.message, more: error.more };
    throw error;
  }
};
export const unwrap = (answer) => {
  if (answer.error) throw new Refused(answer.status, answer.error, answer.more);
  return answer.ok;
};

export const toText = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
export const toBytes = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const random = (size = 32) => toText(crypto.getRandomValues(new Uint8Array(size)));
export const sha256 = async (text) => toText(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
/** For addresses and repository names: lower case letters and digits. */
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => "abcdefghijkmnpqrstuvwxyz23456789"[byte % 32]).join("");

export const within = (ms, work, message = "That took too long") => {
  let timer;
  return Promise.race([work, new Promise((_, no) => (timer = setTimeout(() => no(new Error(message)), ms)))]).finally(() => clearTimeout(timer));
};

export async function readBytes(request, most) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > most) throw new Refused(413, "That is too large");
    chunks.push(chunk);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return all;
}
export async function readJson(request, most = 2_500_000) {
  const text = new TextDecoder().decode(await readBytes(request, most));
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Refused(400, "That isn't JSON");
  }
}
