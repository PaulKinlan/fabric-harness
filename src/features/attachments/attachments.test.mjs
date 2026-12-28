import assert from "node:assert/strict";
import { test } from "node:test";
import { at, newApp, person, script, useBrowser, useOwn } from "../../../tests/browser.mjs";
import { agentAt, owner, pair, rpc } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";
import { splitAttached, withAttached } from "../../core/shared/attached.js";

useBrowser();

const ID = "abcdefghijkmnpqr",
  SHOW = `import { response } from "./files/photo.js";
export default { async fetch(request) {
  if (new URL(request.url).pathname === "/photo.jpg") return response();
  return new Response("<!doctype html><title>Photo</title><h1>My photo</h1><img src=/photo.jpg alt=Mine>", { headers: { "content-type": "text/html" } });
} };`;
/** A picture of this size, made in the page, as a file to pick. */
const picture = async (page, width, height, type = "image/png") => ({
  name: `photo.${type.slice(6)}`,
  mimeType: type,
  buffer: Buffer.from(
    await page.evaluate(
      ([width, height, type]) => {
        const canvas = Object.assign(document.createElement("canvas"), { width, height });
        canvas.getContext("2d").fillRect(9, 9, 90, 90);
        return canvas.toDataURL(type).split(",")[1];
      },
      [width, height, type],
    ),
    "base64",
  ),
});
// Playwright's browser has no speech service. This one says what the test puts in.
const speech = () => {
  window.SpeechRecognition = window.webkitSpeechRecognition = class {
    start() {
      window.speaking = this;
    }
    stop() {
      setTimeout(() => this.onend());
    }
    abort() {
      this.onend();
    }
  };
  window.speak = (...said) => window.speaking.onresult({ results: said.map((transcript) => [{ transcript }]) });
};

test("a message names its files", () => {
  const message = withAttached("Use this", [{ id: ID, name: "a [b]\n(c).png" }]);
  assert.equal(message, `Use this\n[Attached a b (c).png (${ID})]`);
  assert.deepEqual(splitAttached(message), { text: "Use this", files: [{ id: ID, name: "a b (c).png" }] });
  assert.deepEqual(splitAttached("No [Attached x (y)] here"), { text: "No [Attached x (y)] here", files: [] });
});

test("files from the first page reach the agent, and only the owner", { timeout: 90_000 }, async () => {
  const one = await person(),
    { page } = one;
  await page.goto(at.site);
  await page.locator("#start").getByLabel("Files to add").setInputFiles([await picture(page, 2688, 1000, "image/jpeg"), { name: "trip.csv", mimeType: "text/csv", buffer: Buffer.from("tent,2\n") }]);
  await page.getByRole("img", { name: "photo.jpeg" }).waitFor();
  await page.getByText("trip.csv").waitFor();
  await page.getByLabel("What do you want to make?").fill("Make this");
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  // The model repeats what it got.
  await page.getByText("You said: Make this").waitFor();
  const said = await page.locator(".talk").innerText();
  assert.match(said, /<data:image\/jpeg;base64/);
  assert.match(said, /tent,2/);
  const shown = page.locator(".mine").getByRole("img", { name: "photo.jpeg" });
  await shown.waitFor();
  assert.equal(await shown.evaluate((img) => img.decode().then(() => img.naturalWidth)), 1344);
  assert.equal(await page.locator(".mine").innerText().then((text) => text.includes("[Attached")), false);

  const file = new URL(await shown.getAttribute("src"), page.url()).href;
  assert.equal((await ask(file)).status, 403);
  assert.equal((await ask(`${new URL(file).origin}/_fabric/attach`, { body: { files: [{ name: "x", data: "aGk=" }] } })).status, 403);
  assert.doesNotMatch((await ask(`${new URL(file).origin}/_fabric/source`)).text, /trip\.csv|Attached/);
  const steps = await page.evaluate(() => fetch("/_fabric/api/history").then((answer) => answer.text()));
  assert.doesNotMatch(steps, /Attached/);
  assert.deepEqual(one.problems, []);
});

test("the agent puts a picture into the app", { timeout: 90_000 }, async () => {
  const one = await person(),
    { page } = one;
  await newApp(one, "Hello");
  await page.getByText("You said: Hello").waitFor();
  await page.getByLabel("Files to add").setInputFiles(await picture(page, 800, 400));
  await page.getByRole("button", { name: "Remove photo.png" }).waitFor();
  // A script has to know the id, so the file goes there first.
  const [{ id }] = await page.evaluate(async () => {
    const image = document.querySelector("selvedge-edge").shadowRoot.querySelector("#agent > div").shadowRoot.querySelector(".compose-file img");
    return (await (await fetch("/_fabric/attach", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ files: [{ name: "photo.png", type: "image/png", data: image.src.split(",")[1] }] }) })).json()).files;
  });
  await one.say(script({ name: "use_attached", id, path: "app/files/photo.js", width: 200 }, { name: "write_file", path: "app/index.js", content: SHOW }, "It is there."));
  await page.getByRole("heading", { name: "My photo" }).waitFor();
  assert.equal(await page.getByRole("img", { name: "Mine" }).evaluate((img) => img.decode().then(() => img.naturalWidth)), 200);
  assert.deepEqual(one.problems, []);
});

test("a model that takes only text still answers", { timeout: 90_000 }, async () => {
  const one = await person(),
    { page } = one;
  await page.route("**/_fabric/api/model", (route) => (route.request().postData().includes("image_url") ? route.fulfill({ status: 502, json: { error: "No pictures" } }) : route.continue()));
  await newApp(one, "Hello");
  await page.getByText("You said: Hello").waitFor();
  await page.getByLabel("Files to add").setInputFiles(await picture(page, 40, 40));
  await page.getByRole("button", { name: "Remove photo.png" }).waitFor();
  await one.say("What is this?");
  await page.getByText("photo.png is a picture that you can't see").waitFor();
});

test("a paired agent gets the files too", { timeout: 90_000 }, async () => {
  const ada = await owner("Ada"),
    { page } = ada,
    token = await pair(ada, ada.id, "Codex"),
    use = agentAt(ada.app, token);
  await page.goto(ada.app);
  await page.getByLabel("Send to").selectOption({ label: "Codex" });
  await page.getByLabel("Files to add").setInputFiles([await picture(page, 60, 40), { name: "trip.csv", mimeType: "text/csv", buffer: Buffer.from("tent,2\n") }]);
  await page.getByRole("button", { name: "Remove trip.csv" }).waitFor();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("With photo.png, trip.csv").waitFor();
  const { request } = await use("wait_for_request"),
    { text, files } = splitAttached(request.text);
  assert.equal(text, "Use the attached files.");
  const read = async (id) => (await rpc(ada.app, token, "tools/call", { name: "read_attached", arguments: { id } })).json.result.content[0];
  assert.equal((await read(files[0].id)).mimeType, "image/png");
  assert.equal((await read(files[1].id)).text, "tent,2\n");
  const { version: base } = await use("list_files");
  assert.match(await use("use_attached", { id: files[0].id, path: "app/photo.png", base }, true), /ends in \.js/);
  assert.match((await use("use_attached", { id: files[0].id, path: "app/files/photo.js", base })).note, /as a module/);
  assert.match((await use("read_file", { path: "app/files/photo.js" })).text, /^\/\/ photo\.png\nexport const type = "image\/png"/);
  assert.deepEqual(ada.problems, []);
});

test("a visitor's request with a file goes along to their copy of the first page", { timeout: 90_000 }, async () => {
  const one = await person(),
    { page } = one;
  await page.goto(at.site);
  await page.getByRole("button", { name: "Change this page" }).click();
  await page.locator("selvedge-home").getByLabel("Files to add").setInputFiles(await picture(page, 60, 40));
  await page.getByRole("button", { name: "Remove photo.png" }).waitFor();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await useOwn(page);
  await page.getByText("You said: Use the attached files.").waitFor();
  await page.locator(".mine").getByRole("img", { name: "photo.png" }).waitFor();
  assert.deepEqual(one.problems, []);
});

test("speech goes into the box, and waits there", { timeout: 90_000 }, async () => {
  const one = await person(),
    { page } = one;
  await page.addInitScript(speech);
  await page.goto(at.site);
  const box = page.getByLabel("What do you want to make?"),
    speak = page.locator("#start").getByRole("button", { name: "Speak" });
  await box.fill("Please:");
  await speak.click();
  await page.getByText("Listening…").waitFor();
  await page.evaluate(() => window.speak("a packing", " list"));
  assert.equal(await box.inputValue(), "Please: a packing list");
  await page.evaluate(() => window.speak("a packing list", " for friends"));
  assert.equal(await box.inputValue(), "Please: a packing list for friends");
  await speak.click();
  await page.waitForFunction(() => document.querySelector(".compose-speak").getAttribute("aria-pressed") === "false");
  assert.equal(new URL(page.url()).pathname, "/");

  await speak.click();
  await page.evaluate(() => (window.speaking.onerror({ error: "not-allowed" }), window.speaking.onend()));
  await page.getByText("The microphone is blocked here").waitFor();

  // And in the chat.
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByText("You said: Please: a packing list for friends").waitFor();
  await page.getByRole("button", { name: "Speak" }).click();
  await page.evaluate(() => window.speak("make it blue"));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("You said: make it blue").waitFor();
  assert.equal(await page.getByLabel("Message to the agent").inputValue(), "");
});

test("a browser without speech recognition has no button for it", { timeout: 60_000 }, async () => {
  const { page } = await person();
  await page.addInitScript(() => {
    delete window.webkitSpeechRecognition;
    delete window.SpeechRecognition;
  });
  await page.goto(at.site);
  await page.getByRole("button", { name: "Add files" }).waitFor();
  assert.equal(await page.locator("#start").getByRole("button", { name: "Speak" }).count(), 0);
});
