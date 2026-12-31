# Problems in people's apps

`/admin` lists what failed in the apps, under **Errors in apps**, and the Worker's logs have the same as JSON lines with `"event":"problem"`. In Cloudflare, search the logs of the Worker for the app's id.

| `kind` | What failed |
| --- | --- |
| `version` | A saved version that doesn't start, so people still get the one before |
| `try` | The agent tried its unsaved changes. It hears the error too, and often mends it |
| `live` | The app's own code, when someone opened it |
| `script` | A script in one of the app's pages |
| `model` | The site's model stopped before its answer was done, because of its length limit or a broken connection |

The core tells this feature with `this.tell("problem", { kind, path, message })` on `App`. It has the error's text and the address without its query. It never has what people asked for, or an app's code. An error's text comes from the app, so it can still hold something that someone typed.

An app reports up to 50 of each kind in a day. They are kept for 30 days, the newest 500, and those of a deleted app go with it.

Every answer of the site's model also leaves a line with `"event":"model"`: how it ended, how many tokens it wrote, and how long it took. Answers from someone's own account don't pass through this server, so they leave none.
