# Attachments

Files that the owner sends to the agent, from the first page or from the chat. The design is in [docs/voice-and-files.md](../../../docs/voice-and-files.md).

- They are in the app's object, and only its owner and their agents can read them. They aren't in the repository, in a copy or in what others see.
- `use_attached` puts one into the app. From then on it is one of the app's files, which everyone can see and fork.
- An app keeps the newest 60 MB. What the app uses is a copy, so it stays.
- A video is kept in pieces, because a row can hold 2 MB, with the pictures and words that the browser took out of it for the agent (`src/core/edge/video.js`). `/_fabric/attached/<id>?stills` gives those, and `?small` a small picture of it. `read_attached` gives a paired agent six pictures at a time.
- A message names its files in lines such as `[Attached photo.jpg (id)]` (`src/core/shared/attached.js`). The page's script turns those into pictures and text for the model (`src/core/edge/attached.js`).
