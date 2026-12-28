# Open questions

Nothing is built until these are answered. Each has a recommendation, and none is decided.

## 1. Which harness?

- **pi, with DeepSeek as one of its models (recommended).** It can run inside the page that it changes, so a fork stays a set of files.
- **DeepSeek Harness.** It can run shell commands and reload its own plugins, but every copy needs a server process, and it is still a developer preview.

## 2. Who pays for the model?

- **Each person (recommended).** They connect their own account, for example by signing in to OpenRouter, which can suggest a spending cap. A popular link costs its maker nothing.
- **The site's owner.** It works at once for visitors, but strangers spend the owner's money. Cloudflare's AI Gateway can limit spending, though its limits are estimates that a burst can pass.
- **The owner pays for a start, then each person.** The easiest first minute, with two systems to build and protect from abuse.

## 3. How much can the app rewrite?

- **Everything but the outer page (recommended).** The chat itself can go away. A small button with Undo, Bring back the chat and Share always stays, so that a bad rewrite locks nobody out.
- **The app, but not the chat.** Simpler, but the harness never fully becomes the app.

## 4. Where does the key live?

- **In the outer page, only while the tab is open (recommended).** The app never sees it. OpenRouter advises against storing keys in the browser.
- **On the server, encrypted.** People sign in once, and the server then has to be trusted with keys.

## 5. Can a finished app use the model itself?

- **Later (recommended).** The first version uses the model only to change the app.
- **From the start,** with an allowance that people agree to for each app.

## 6. What does it take from the Fabric starter kit?

- **A copy of its kernel, without pairing with outside agents (recommended).**
- **Only the protocol,** with new code.

## 7. What is it called, and who can see it?

The repository started as `fabric-harness`, and private. Both can change.
