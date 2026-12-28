# History

`/_fabric/history` on every app, and on the homepage: the app's git repository, what it was copied from, and its versions.

| Address | What it gives |
| --- | --- |
| `/_fabric/history` | The page. `#git` is the repository, and `#v12` opens version 12 |
| `/_fabric/history/data` | The same in JSON, 50 versions at a time. `?before=12` gives older ones |
| `/_fabric/history/version?n=12` | The files that version 12 changed in the whole repository, before and after, and the commits that came with it |
| `POST /_fabric/history/go-back` | For the owner: `{ n }` makes the code what it was in that version |

**What isn't clear from the code**

- A visitor sees the versions of a saved app, because anyone can clone its repository, where the commits have the same messages. Versions of a draft, and steps that changed only data, are for the owner.
- Going back is a new version on top, so it can be undone, and git's history is never rewritten. Data stays. So does what isn't text, such as a picture that came with a push.
- On the homepage, the owner is any admin. The homepage feature passes these addresses on.
