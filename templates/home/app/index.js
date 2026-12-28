// The first page of Selvedge. It asks what someone wants, and makes a new app for it. AGENTS.md says how an app works.
import icon from "./icon.svg";
import script from "./home.mjs"; // For the browser. A name in .js would run it here.
import page from "./page.html";
import style from "./style.css";

const files = {
  "/": [page, "text/html"],
  "/home.mjs": [script, "text/javascript"],
  "/style.css": [style, "text/css"],
  "/icon.svg": [icon, "image/svg+xml"],
};
export default {
  async fetch(request) {
    const [text, type] = files[new URL(request.url).pathname] ?? [];
    if (text === undefined) return new Response("Not found", { status: 404 });
    return new Response(text, { headers: { "content-type": `${type}; charset=utf-8` } });
  },
};
