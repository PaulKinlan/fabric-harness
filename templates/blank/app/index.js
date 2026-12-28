// The app. It answers every address except those under /_fabric/. AGENTS.md says how it works.
import page from "./page.html";

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("Not found", { status: 404 });
  },
};
