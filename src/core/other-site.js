// Asking another Selvedge site.
import { readBytes, Refused } from "./core.js";

/** Asks another Selvedge site for JSON. */
export async function askSite(address, body, most = 20_000_000) {
  let response;
  try {
    response = await fetch(address, { redirect: "manual", signal: AbortSignal.timeout(30_000), ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  } catch {
    throw new Refused(502, `${new URL(address).host} didn't answer`);
  }
  let answer;
  try {
    answer = JSON.parse(new TextDecoder().decode(await readBytes(response, most)));
  } catch {
    // Not a Selvedge site.
  }
  if (!response.ok || !answer) throw new Refused(502, answer?.error ? `${new URL(address).host} says: ${answer.error}` : `${new URL(address).host} isn't a Selvedge site that can do this`);
  return answer;
}
const PRIVATE = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.arpa|metadata\.google\.internal)$/i;
/** The address of another site: https, and http only for trying things out on one computer. Not an address inside this one's network. */
export function siteOf(address, here) {
  const url = URL.canParse(String(address)) ? new URL(address) : null,
    local = url?.protocol === "http:" && here.protocol === "http:";
  if (!url || (url.protocol !== "https:" && !local) || url.username || url.password) throw new Refused(400, "That isn't the address of a site");
  if (!local) {
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (PRIVATE.test(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) throw new Refused(400, "That isn't the address of a site");
  }
  return url;
}
