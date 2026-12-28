# Fabric

Lets any program that knows the [Fabric protocol](https://fabric.stevekrouse.com/protocol) read an app and the main site.

| Address | What it gives |
| --- | --- |
| `/_fabric/source/:version` | Each path, and the SHA-256 of its file |
| `/_fabric/source/:version/:path` | One file, as plain text |
| `/_fabric/data/:version` | What the app's `share()` lets a copy have. Only the live version has it |
| `/llms.txt` | Where to start. Only the main site has it, because an app's other addresses are its own |

The version can be `live`. The rest of the protocol is elsewhere: `/_fabric` itself and the `Link` header are in the core, `/_fabric/inbox` and `/_fabric/pull-requests` are in the [inbox](../inbox/README.md), and `/_fabric/fork` is in the copies.

**Rules to keep**

- A file is never served as a page here, because its scripts would run with the visitor's rights.
- Only versions that were live can be read, not what an agent is still working on.
