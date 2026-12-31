# How this app works

You can change every file listed here, and add more in `app/` and `agent/`. The server's own pages, under `/_fabric/`, are the only part you can't.

| Files | What they do |
| --- | --- |
| `app/` | The app. `app/index.js` runs on the server and answers every address |
| `agent/` | The agent that the owner talks to, with its chat and its tools. It runs in the owner's browser, on top of the app |

## `app/index.js`

```js
import page from "./page.html"; // Any file that isn't .js is imported as text.
export default {
  async fetch(request, { store, mine, user }) {
    return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
  },
};
```

- It is a module for Cloudflare Workers: `Request`, `Response` and `URL`, and no packages. There is no network, so `fetch()` fails.
- Every `.js` file in `app/` is a module that runs on the server. A script for the browser goes into the page itself, or into a file that doesn't end in `.js`, such as `app/client.txt`: `import client from "./client.txt"`, and answer `/client.js` with it and `content-type: text/javascript`. Importing it from `app/client.js` stops the whole app.
- `store` keeps data that everyone who opens the app shares: `await store.get(key)`, `put(key, value)`, `delete(key)` and `list(prefix)`, which gives `[[key, value], ...]` in order. Values are JSON, up to 100 KB each. Give each record its own key, such as `item:<id>`, so that Undo can take back one without the others.
- `mine` is the same, for this visitor only, or null when `user` is null. `user` is `{ id, name }`, or null for someone who isn't signed in.
- Everyone with the address can open the app and use what it answers. Check `user` on the server before you show or change what isn't for everyone.
- Escape what people typed before you put it into HTML.
- Forms that post, links and `fetch()` to the app's own addresses all work. After a POST, answer with a redirect (303).
- A page can load scripts, styles, pictures and fonts from the app itself, and from nowhere else.
- All of the files are text, up to 1.5 MB together. A picture is a module such as `app/files/photo.js`, which the tool `use_attached` makes from what the owner attached. Answer an address with its `response()`.
- `share({ store })` returns what a copy of the app may start with, and it is public. `seed(data, { store })` puts it into the copy. Without them, a copy starts empty.
- When the shape of the data changes, change the records too, or read both shapes.

## In a page

- `await selvedge.ask("A question", { system, part })` asks the model of whoever is using the app, after they agree to it. `part(text)` hears the answer as it comes. It throws when they say no.
- `await selvedge.undo()` takes back the last thing this person did in the app, and gives `{ undone, kept }`.
- Both are there once the page has loaded, so call them from a click and not from a script that runs at once.
- `POST /_fabric/start` with `{}` makes a new blank app for whoever is using this one. Send them to the `enter` address it gives. Add `#selvedge-ask=` and an encoded request, and the new app's agent starts on it.
