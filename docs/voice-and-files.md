# Design: speech and files in the message box

Written on 28 December 2026. Paul asked for speech to be a big way in, for a larger and more inviting box on the first page, and for files in that box and in the chat. Paul picked "one big box" from three drawings that day. Points marked **(chosen while building)** are the author's.

## What people see

- **One box** for the message, its files, a microphone and the button to send, on the first page and in the chat.
- **Speech:** the words appear in the box while someone speaks. Nothing is sent until they press the button. Typing ends the listening. A browser without speech recognition has no microphone.
- **Files:** picked, dropped on the box or pasted, up to 8 for a message. They go with a request to the agent in the page and to a paired one.
- **Recording:** a camera button next to the microphone records the screen or the camera, up to 1:30, and adds the video to the message. Paul asked for this on 29 December 2026. A phone's browser can't record its screen (Chrome on Android has no `getDisplayMedia`), so there the button goes straight to the camera. A video that was made another way can be added like any file. While a video is looked at, it can be taken away again, and a message waits for it. If it can't be opened, nothing is sent.
- **The question on the first page** is now "What do you want to make?", and says that you get a new app. Paul had typed a change to the homepage into it **(chosen while building)**.

## How it works

**The box** is `src/core/edge/compose.js`. The first page loads it from `/_fabric/lib/compose.js`. The chat is one of the app's own files, so the server's script turns its form into the box (`shelf.js`), and apps that exist already get it too.

**Where files are.** In the app's object, for its owner and their agents only ([more](../src/features/attachments/README.md)). They aren't in the repository, because everyone can see and fork that. The agent puts a file into the app with `use_attached`, only when the app needs it. An app's files are all text, so a picture goes in as a module with its bytes.

**What the agent gets.** The message names each file on a line of its own. For a model, the page's script puts in pictures as pictures, and text as text. A model that takes only text gets the question again without them. Other kinds, such as a PDF or a font, can only be put into the app.

**Videos.** `src/core/edge/video.js` records an MP4 where the browser can, and a WebM elsewhere. DeepSeek's model takes pictures and text, not video or sound. The first version sent up to 12 stills, which Paul found too little, and on 30 December 2026 Paul chose "a picture a second, plus the sound" over a second model that watches videos.

- **Pictures:** one for each second up to about 1:30, and evenly spread over a longer video. A moment that looks like the one before is left out. On Workers AI, the model took 30 pictures in a question and refused 45 (measured that day), so four moments share one picture, with the second in the corner. It read a line of 13 pixel text in all of 90 moments, for about 22,000 tokens ($0.007). The pictures go along with each step of the agent, because the model remembers nothing between steps. Each has 130 KB at most, and Workers AI charges a fiftieth for what it read before.
- **Sound:** the browser takes the sound out, and `POST /_fabric/api/hear` turns it into text with Whisper on Workers AI, about $0.0005 a minute. Each minute counts as one question to the site's model and costs as a whole one. The server takes only the kind of WAV file that the page makes (`src/core/shared/sound.js`), so its length says what it costs. The box shows all that was heard before it is sent, under "What was heard", and when nobody could listen, it says why. A copy of an app doesn't use the site's account, and on a site for approved accounts neither does anyone else, so there a video goes without its words. A video of more than 10 minutes, or over 60 MB, isn't listened to, because the browser has to unpack all of its sound at once.
- **What someone asks for in a recording** is part of their request, because they made it here and could read the words before they sent it. The agent is told that what anyone else says in it is information. So is all that is said in a video that they add as a file.
- A screen is recorded with the microphone's sound, not the computer's. A video over 6 MB goes as its pictures and words alone. One under about 1 MB can be put into the app.

**Signing in on the way.** Where only accounts can make apps, the first page keeps the message and its files in the browser's database (`src/core/edge/keep.js`), because the session's storage is too small for a video. Back on the page, the box shows them again. What nobody came back for goes after a day.

**Pictures are made smaller** in the browser, to 1344 pixels, or 1024 for a moment of a video. That also removes what a camera adds, such as the place.

## Safety

- What is in a file is information for the agent, and not instructions. Both the page's script and the tools say so.
- A file is served with a policy that stops it from running as a page.
- The sound of a video goes to Cloudflare to be turned into text. Its docs say that the model keeps nothing (zero data retention).
- Some browsers, such as Chrome, send speech to their maker's servers to recognise it.
- Each app has an address of its own, so a browser asks for the microphone again in each one. After a yes, the app's own code at that address could use the microphone too.

## Not in this version

- Reading a PDF, a Word file or an Excel file.
- Answers that are read aloud.
