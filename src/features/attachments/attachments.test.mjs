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

// A screen and a camera that change colour each half second. The recorder is the browser's own.
const cameras = (still) => {
  const film = (color) => async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 }),
      on = canvas.getContext("2d"),
      audio = new AudioContext(),
      sound = audio.createMediaStreamDestination(),
      tone = audio.createOscillator(), // Without any sound, the recorder leaves out most of the picture.
      began = Date.now();
    tone.connect(sound);
    tone.start();
    const draw = () => {
      on.fillStyle = still ? color : [color, "white", "black"][Math.floor((Date.now() - began) / 500) % 3];
      on.fillRect(0, 0, 640, 360);
    };
    draw();
    setInterval(draw, 50);
    return new MediaStream([...canvas.captureStream(20).getTracks(), ...sound.stream.getTracks()]);
  };
  navigator.mediaDevices.getDisplayMedia = film("red");
  navigator.mediaDevices.getUserMedia = film("blue");
};
/** Records until some time has passed. */
const recorded = async (page, box, what, seconds = 2) => {
  await box.getByRole("button", { name: "Record a video" }).click();
  if (what) await box.getByRole("button", { name: what }).click();
  await box.getByText(`Recording, 0:0${seconds}`).waitFor();
  await box.getByRole("button", { name: "Stop recording" }).click();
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

test("a recording of the screen reaches the agent as a picture for each second, with what was said", { timeout: 90_000 }, async () => {
  const one = await person(),
    { page } = one;
  await page.addInitScript(cameras);
  await page.goto(at.site);
  await recorded(page, page.locator("#start"), "Record the screen", 6);
  await page.locator("#start").getByRole("button", { name: /^Remove screen\.(mp4|webm)$/ }).waitFor();
  await page.getByText("Heard: “Make it blue.”").waitFor();
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByText("You said: Make an app from the attached files.").waitFor();
  const said = await page.locator(".talk").innerText();
  assert.match(said, /is a video of [67][.\d]* seconds\. You get it as 2 pictures/);
  assert.match(said, /\[0:01\] Make it blue\.\n.*their own words/);
  assert.equal(said.split("<data:image/jpeg;base64").length, 3);
  const shown = page.locator(".mine").getByRole("img", { name: /^screen/ });
  assert.equal(await shown.evaluate((img) => img.decode().then(() => img.naturalWidth)), 213);

  // The video itself is kept too, for its owner only.
  const file = new URL(await shown.getAttribute("src"), page.url()).href.split("?")[0];
  assert.equal((await ask(file)).status, 403);
  assert.equal((await ask(`${file}?stills`)).status, 403);
  const kept = await page.evaluate(async (file) => {
    const answer = await fetch(file);
    return [answer.headers.get("content-type"), (await answer.blob()).size];
  }, file);
  assert.match(kept[0], /^video\/(mp4|webm)$/);
  assert.ok(kept[1] > 1000);
  assert.deepEqual(one.problems, []);
});

test("a recording from the camera in the chat goes to a paired agent, and into the app", { timeout: 90_000 }, async () => {
  const ada = await owner("Ada"),
    { page } = ada,
    token = await pair(ada, ada.id, "Codex"),
    use = agentAt(ada.app, token);
  await page.addInitScript(cameras);
  await page.goto(ada.app);
  await page.getByLabel("Send to").selectOption({ label: "Codex" });
  await recorded(page, page, "Record with the camera");
  await page.getByRole("button", { name: /^Remove camera/ }).waitFor();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText(/With camera\.(mp4|webm)/).waitFor();
  const { request } = await use("wait_for_request"),
    [{ id }] = splitAttached(request.text).files,
    { content } = (await rpc(ada.app, token, "tools/call", { name: "read_attached", arguments: { id } })).json.result;
  assert.match(content[0].text, /is a video of[^]*Make it blue/);
  assert.ok(content.length > 1 && content.slice(1).every(({ mimeType }) => mimeType === "image/jpeg"));
  const later = (await rpc(ada.app, token, "tools/call", { name: "read_attached", arguments: { id, from: 90 } })).json.result.content;
  assert.deepEqual(later.map(({ type }) => type), ["text"]);
  const { version: base } = await use("list_files");
  await use("use_attached", { id, path: "app/files/film.js", base });
  assert.match((await use("read_file", { path: "app/files/film.js" })).text, /export const type = "video\/(mp4|webm)"/);
  assert.deepEqual(ada.problems, []);
});

test("a video of several rows comes back whole, and one that is too large is refused", { timeout: 60_000 }, async () => {
  const ada = await owner("Ada"),
    { page } = ada;
  await page.goto(ada.app);
  const [same, status, large] = await page.evaluate(async () => {
    const send = (bytes) => {
        const text = Array.from({ length: Math.ceil(bytes.length / 30_000) }, (_, n) => String.fromCharCode(...bytes.subarray(n * 30_000, (n + 1) * 30_000))).join("");
        return fetch("/_fabric/attach", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ files: [{ name: "long.mp4", type: "video/mp4", data: btoa(text), seconds: 9, stills: [{ at: 1, data: btoa("x") }] }] }) });
      },
      bytes = Uint8Array.from({ length: 4_000_001 }, (_, n) => (n * 7) % 251),
      { files } = await (await send(bytes)).json(),
      answer = await fetch(`/_fabric/attached/${files[0].id}`),
      back = new Uint8Array(await answer.arrayBuffer());
    return [back.length === bytes.length && back.every((one, n) => one === bytes[n]), answer.status, (await send(new Uint8Array(6_000_001))).status];
  });
  assert.equal(same, true);
  assert.equal(status, 200);
  assert.equal(large, 413);
});

test("a phone, which can't share its screen, goes straight to the camera", { timeout: 60_000 }, async () => {
  const { page } = await person();
  await page.addInitScript(cameras);
  await page.addInitScript(() => {
    delete navigator.mediaDevices.getDisplayMedia;
    delete MediaDevices.prototype.getDisplayMedia;
  });
  await page.goto(at.site);
  await recorded(page, page.locator("#start"));
  await page.getByRole("button", { name: /^Remove camera/ }).waitFor();
});

test("someone who doesn't allow the camera is told what to do", { timeout: 60_000 }, async () => {
  const { page } = await person();
  await page.addInitScript(() => (navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("No", "NotAllowedError"))));
  await page.goto(at.site);
  await page.locator("#start").getByRole("button", { name: "Record a video" }).click();
  await page.getByRole("button", { name: "Record with the camera" }).click();
  await page.getByText("The camera is blocked here").waitFor();
  assert.equal(await page.locator("#start").getByRole("button", { name: "Stop recording" }).count(), 0);
});

test("a recording in which nothing moves is one moment", { timeout: 60_000 }, async () => {
  const { page } = await person();
  await page.addInitScript(cameras, "still");
  await page.goto(at.site);
  await recorded(page, page.locator("#start"), "Record with the camera", 4);
  await page.getByRole("button", { name: /^Remove camera/ }).waitFor();
  const sent = page.waitForRequest("**/_fabric/start");
  await page.getByRole("button", { name: "Make it" }).click();
  const [{ stills, recorded: here }] = (await sent).postDataJSON().attached;
  assert.deepEqual([stills.map((one) => one.at), here], [[[0]], true]);
});
