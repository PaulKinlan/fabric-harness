# Open questions

Paul answered these on 28 December 2026, and [design.md](design.md) follows from the answers. The original options are kept below each one.

## 1. Which harness?

**Answer:** Both, as two versions. The DeepSeek one uses Cordis only, the plugin framework under DeepSeek Harness, as ExtensibleWebApps does. Later the same day, with both live, Paul decided to go on with the DeepSeek one only.

- **pi, with DeepSeek as one of its models (recommended).** It can run inside the page that it changes, so a fork stays a set of files.
- **DeepSeek Harness.** It can run shell commands and reload its own plugins, but every copy needs a server process, and it is still a developer preview.

## 2. Who pays for the model?

**Answer:** Each person, with their own account. As a second choice at the start, people can use the site owner's Cloudflare, kept easy to manage.

- **Each person (recommended).** They connect their own account, for example by signing in to OpenRouter, which can suggest a spending cap. A popular link costs its maker nothing.
- **The site's owner.** It works at once for visitors, but strangers spend the owner's money. Cloudflare's AI Gateway can limit spending, though its limits are estimates that a burst can pass.
- **The owner pays for a start, then each person.** The easiest first minute, with two systems to build and protect from abuse.

## 3. How much can the app rewrite?

**Answer:** Everything but the outer page. As with Fabric, there is always a way back in to edit. Later the same day: no iframe, so the server's own `/_fabric/` pages take the place of the outer page.

- **Everything but the outer page (recommended).** The chat itself can go away. A small button with Undo, Bring back the chat and Share always stays, so that a bad rewrite locks nobody out.
- **The app, but not the chat.** Simpler, but the harness never fully becomes the app.

## 4. Where does the key live?

**Answer:** In llmchannel.dev, as an experiment. It keeps keys encrypted in the person's browser, and the outer page only gets a connection.

- **In the outer page, only while the tab is open (recommended).** The app never sees it. OpenRouter advises against storing keys in the browser.
- **On the server, encrypted.** People sign in once, and the server then has to be trusted with keys.

## 5. Can a finished app use the model itself?

**Answer:** From the start, with a cap for each app.

- **Later (recommended).** The first version uses the model only to change the app.
- **From the start,** with an allowance that people agree to for each app.

## 6. What does it take from the Fabric starter kit?

**Answer:** It starts as a blank canvas like the starter kit, with the agent built in. Each app's code is a git repository in Cloudflare Artifacts and stays editable from there.

- **A copy of its kernel, without pairing with outside agents (recommended).**
- **Only the protocol,** with new code.

## 7. What is it called?

**Answer:** Selvedge.

`fabric-harness` is a working name, and can change.
