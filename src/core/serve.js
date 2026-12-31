// The answer of an app's own code, as a browser gets it.
import { waitUntil } from "cloudflare:workers";
import assets from "../../dist/assets.json";
import { readBytes } from "./core.js";

// The edit page sets this cookie while its preview is open. The owner then gets what isn't published yet, and nobody else does.
const EDITS = /(?:^|;\s*)selvedge-edits=1(?:;|$)/;

/** `user` is who asks, as the app is told. A page gets the `policy`, and the `tail` at its end. */
export async function serve({ request, url, rid, id, path }, app, user, { isOwner, policy, tail }) {
  const edits = EDITS.test(request.headers.get("cookie") ?? "") && Boolean(await isOwner()),
    got = await app.run(await askedOf(request, url), user, { edits });
  if (got.error) {
    console.error(JSON.stringify({ rid, app: id ?? null, path, status: got.status ?? 500, error: got.error }));
    const owner = await isOwner().catch(() => false),
      page = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>This app failed</title><h1>This app failed</h1><p>${
        owner ? escape(got.error) : "Its owner can put this right."
      }</p><p>${owner ? '<a href="/_fabric/edit">Open the editor</a> or ' : ""}<a href="">Try again</a>.</p><p><small>Reference ${escape(rid ?? "unknown")}</small></p></html>`;
    return shown(page, { status: got.status, headers: [["content-type", "text/html; charset=utf-8"]] }, { policy, tail });
  }
  const response = shown(got.ok.body, got.ok, { policy, tail });
  // What only this owner sees, in the edit page's preview, is never from the browser's cache. Otherwise a change saved here can come back old.
  if (edits) response.headers.set("cache-control", "no-store");
  const type = got.ok.headers.find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? "";
  if (/^(GET|HEAD)$/.test(request.method) && /^text\/html/i.test(type)) waitUntil(app.noteVisit(user?.id ?? "anon").catch(() => {}));
  return response;
}
const escape = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt()};`);

async function askedOf(request, url) {
  const headers = [...request.headers].filter(([name]) => !/^(cookie|authorization|cf-.*|x-forwarded-.*|x-real-ip)$/.test(name));
  return { url: url.href, method: request.method, headers, body: /^(GET|HEAD)$/.test(request.method) ? null : (await readBytes(request, 5_000_000)).buffer };
}

// An app's pages. They load only from the app itself, and only its own edit page can show them in a frame. The router is there for the agent, and brings its own hidden frame.
export const appPolicy = (env) =>
  `default-src 'self' 'unsafe-inline' data: blob:; script-src 'self' 'unsafe-inline' data: blob: ${env.ROUTER}; connect-src 'self' data: blob: ${env.ROUTER}; frame-src 'self' blob: data: ${env.ROUTER}; form-action 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'`;

const OWN_HEADERS =
  /^(set-cookie|clear-site-data|service-worker-allowed|strict-transport-security|content-security-policy.*|access-control-.*|link|refresh|report-to|reporting-endpoints|nel|document-policy.*|.*-authenticate|alt-svc|content-length|content-encoding|transfer-encoding)$/;
// The agent's script takes a moment to come. Until then, what the app asks of `selvedge` waits for it.
export const TAIL = `<script>{let ready;const all=new Promise(yes=>ready=yes);window.selvedge={ready,ask:(...a)=>all.then(s=>s.ask(...a)),undo:()=>all.then(s=>s.undo())}}</script><script type="module" src="/_fabric/agent.js?v=${assets["agent.js"] ?? ""}"></script>`;
// Listens from the start of the page for the app's own uncaught errors, so the owner can see them (edge/agent.js sends them). It is a
// file of its own, because the homepage's policy allows no inline script.
const CAPTURE = `<script src="/_fabric/page/core/faults.js?v=${assets["page/core/faults.js"] ?? ""}"></script>`;
// The app's answer. A page gets the policy, and at its end the script that brings the agent.
function shown(body, { status, headers }, { policy, tail }) {
  const kept = new Headers(headers.filter(([name]) => !OWN_HEADERS.test(name.toLowerCase())));
  kept.set("link", '</_fabric>; rel="fabric"'); // How a program finds out what it can do with the app.
  kept.set("content-security-policy", policy);
  kept.set("x-content-type-options", "nosniff");
  kept.set("referrer-policy", "same-origin");
  const response = new Response([101, 204, 205, 304].includes(status) ? null : body, { status: status === 101 ? 500 : status, headers: kept });
  if (!/^text\/html/i.test(kept.get("content-type") ?? "")) return response;
  response.headers.append("cache-control", "no-transform"); // As in Visit.page().
  let head = false;
  return new HTMLRewriter()
    .on("*", {
      // A page can leave out its <head>. It then goes before the first element, because a script further on may fail at once.
      element: (element) => {
        if (head || element.tagName === "html") return;
        head = true;
        element[element.tagName === "head" ? "prepend" : "before"](CAPTURE, { html: true });
      },
    })
    .onDocument({ end: (end) => void (head || end.append(CAPTURE, { html: true }), end.append(tail, { html: true })) })
    .transform(response);
}
