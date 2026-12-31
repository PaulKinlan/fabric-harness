# The edit page

`/_fabric/edit` on every app, and on the main site for admins: the app's files, a code editor, the running app and the agent, side by side. Paul chose this layout, and that nothing goes live before Publish, on 28 December 2026. On 31 December 2026, after the code and the preview were both squeezed in a window with the agent beside them, the files stayed a column and the code and the preview became tabs beside them, so that either one gets the room. On a phone, the files are a tab too.

**Three states of a file**

| State | Where it is | Who sees it |
| --- | --- | --- |
| Typed (●) | In the page only | Its owner, in the editor |
| Saved (○) | In the app's object, on top of the newest version (`edits()` in `server.js`) | Its owner, in the editor and the preview |
| Published | In the repository, as one step that can be undone | Everyone |

**Rules to keep**

- The page is the server's own and doesn't run the app's code, except in the preview's frame. So a broken app can be mended here.
- The agent on this page works on what is saved and not published, and its changes wait there too. The agent in the app itself still goes live at once. "Put the built-in agent back into the app" does as well.
- An app that doesn't start can be saved, but not published.
- When a new version comes from elsewhere, what isn't published goes on top of it. Where both changed the same lines, the page says so, and Publish keeps the owner's.
- The preview uses the app's real data. So does what someone does in it.
- The frame has the same address as the page, because an app's links and its sign-in only work there. A cookie, `selvedge-edits`, says that the owner wants what isn't published. It is there only while a preview is open, and does nothing for anyone else. Another tab of the app shows the same meanwhile, and says so. Answers with that cookie are sent `cache-control: no-store`, so that reloading the preview never shows a version from the browser's cache.
- The page looks for a newer version every 5 seconds while it is in view, as well as when it comes back into view. So a change that a paired agent makes from its terminal shows here without a reload.
- The preview can be hidden from the header, which stops it and its cookie. Its tab stays, and opens it again.
- An endless loop in the app's page stops the edit page too. The next time, the preview waits until someone starts it.
- The editor is [CodeMirror](https://codemirror.net/), bundled at build time, in a shadow root because the page's policy allows no added styles.

**A link in the top bar.** Another feature adds one with `gives: { editor: [{ place, href, text }] }` in its `server.js`.
