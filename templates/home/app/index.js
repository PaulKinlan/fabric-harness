// The first page of Selvedge. It asks what someone wants, and makes a new app for it. AGENTS.md says how an app works.
import icon from "./icon.svg";
import script from "./home.mjs"; // For the browser. A name in .js would run it here.
import page from "./page.html";
import style from "./style.css";

// The version of this page, shown small at the bottom. Bump it when the page changes.
const version = "1.0.0";

const files = {
  "/": [page, "text/html"],
  "/home.mjs": [script, "text/javascript"],
  "/style.css": [style, "text/css"],
  "/icon.svg": [icon, "image/svg+xml"],
};
export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const [text, type] = files[pathname] ?? [];
    if (text === undefined) return new Response("Not found", { status: 404 });
    const body = pathname === "/" ? text.replace("__VERSION__", version) : text;
    return new Response(body, { headers: { "content-type": `${type}; charset=utf-8` } });
  },
};
