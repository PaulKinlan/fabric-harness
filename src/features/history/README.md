# History and undo

`/_fabric/history` on every app, and on the homepage: the app's git repository, what it was copied from, and its versions. The newest changes are in the menu too, each with its commit and Undo.

| Address | What it gives |
| --- | --- |
| `/_fabric/history` | The page. `#git` is the repository, and `#v12` opens version 12 |
| `/_fabric/history/data` | The same in JSON, 50 versions at a time. `?before=12` gives older ones |
| `/_fabric/history/version?n=12` | The files that version 12 changed in the whole repository, before and after, and the commits that came with it |
| `/_fabric/history/last-save` | When the person asking last saved something by using the app, and in which records. Null when there is nothing to undo |
| `POST /_fabric/history/go-back` | For the owner: `{ n }` makes the code what it was in that version |

**What isn't clear from the code**

- A visitor sees the versions of a saved app, because anyone can clone its repository, where the commits have the same messages. Versions of a draft, and steps that changed only data, are for the owner.
- Going back is a new version on top, so it can be undone, and git's history is never rewritten. Data stays. So does what isn't text, such as a picture that came with a push.
- On the homepage, the owner is any admin. The homepage feature passes these addresses on.
- Undo asks first, and says whether it changes code, saved data or both. Undoing code is a commit. Undoing only data isn't, because data isn't in git. `undo.js` has these words, for the menu and the page.
- What the owner saves by using the app isn't a change to the app, so it isn't among the versions. "Undo what I last saved in the app" is for that.
- How many records a change wrote comes from the data's log, which keeps the newest 20,000 entries. An older change shows none, and can't put them back.
