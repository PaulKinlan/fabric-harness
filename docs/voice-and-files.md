# Design: speech and files in the message box

Written on 28 December 2026. Paul asked for speech to be a big way in, for a larger and more inviting box on the first page, and for files in that box and in the chat. Paul picked "one big box" from three drawings that day. Points marked **(chosen while building)** are the author's.

## What people see

- **One box** for the message, its files, a microphone and the button to send, on the first page and in the chat.
- **Speech:** the words appear in the box while someone speaks. Nothing is sent until they press the button. Typing ends the listening. A browser without speech recognition has no microphone.
- **Files:** picked, dropped on the box or pasted, up to 8 for a message. They go with a request to the agent in the page and to a paired one.
- **The question on the first page** is now "What do you want to make?", and says that you get a new app. Paul had typed a change to the homepage into it **(chosen while building)**.

## How it works

**The box** is `src/core/edge/compose.js`. The first page loads it from `/_fabric/lib/compose.js`. The chat is one of the app's own files, so the server's script turns its form into the box (`shelf.js`), and apps that exist already get it too.

**Where files are.** In the app's object, for its owner and their agents only ([more](../src/features/attachments/README.md)). They aren't in the repository, because everyone can see and fork that. The agent puts a file into the app with `use_attached`, only when the app needs it. An app's files are all text, so a picture goes in as a module with its bytes.

**What the agent gets.** The message names each file on a line of its own. For a model, the page's script puts in pictures as pictures, and text as text. A model that takes only text gets the question again without them. Other kinds, such as a PDF or a font, can only be put into the app.

**Pictures are made smaller** in the browser, to 1344 pixels. That also removes what a camera adds, such as the place.

## Safety

- What is in a file is information for the agent, and not instructions. Both the page's script and the tools say so.
- A file is served with a policy that stops it from running as a page.
- Some browsers, such as Chrome, send speech to their maker's servers to recognise it.
- Each app has an address of its own, so a browser asks for the microphone again in each one. After a yes, the app's own code at that address could use the microphone too.

## Not in this version

- Reading a PDF, a Word file or an Excel file.
- Answers that are read aloud.
