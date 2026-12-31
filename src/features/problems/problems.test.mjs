// What fails in an app is explained to its agent, and logged for the admins. The list at /admin is in admin.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, start, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite();

const CLIENT = `document.title = "Quiz";`;
const appWith = (file) => `import client from "./${file}";
export default {
  async fetch(request) {
    if (new URL(request.url).pathname === "/client.js") return new Response(client, { headers: { "content-type": "text/javascript" } });
    return new Response('<h1>Quiz</h1><script src="/client.js"></script>', { headers: { "content-type": "text/html" } });
  },
};`;
const logged = async (event) => {
  await new Promise((next) => setTimeout(next, 500));
  return [...at.log().matchAll(/\{"event":.*\}/g)].map(([text]) => JSON.parse(text)).filter((one) => one.event === event);
};

test("a browser script that is imported as a module says what to do, and is logged without what was asked", { timeout: 90_000 }, async () => {
  const app = await start(),
    id = new URL(app.app).hostname.split(".")[0];
  await app.api("begin", { message: "A secret wish" });
  assert.equal((await app.api("check", {})).problem, null);
  await app.api("edit", { path: "app/client.js", text: CLIENT });
  await app.api("edit", { path: "app/index.js", text: appWith("client.js") });
  const { error } = await app.api("try", { path: "/client.js?name=Ada" }, 422);
  assert.match(error, /does not provide an export named 'default'[\s\S]*app\/client\.txt[\s\S]*text\/javascript/);
  assert.match((await app.api("check", {})).problem, /app\/client\.txt/);
  assert.match((await app.api("finish", {})).problem, /app\/client\.txt/);

  const found = (await logged("problem")).filter((one) => one.app === id);
  assert.deepEqual(found.map(({ kind, path }) => [kind, path]), [["try", "/client.js"], ["version", "/"]]);
  assert.doesNotMatch(JSON.stringify(found), /secret|Ada|Quiz/);

  // What it says to do works.
  const done = await app.change("Mend it", { "app/client.js": null, "app/client.txt": CLIENT, "app/index.js": appWith("client.txt") });
  assert.equal(done.problem, null);
  assert.equal((await ask(`${app.app}/client.js`)).text, CLIENT);
});
test("a script that uses the page while it loads on the server gets the same advice, and other errors don't", { timeout: 90_000 }, async () => {
  const app = await start();
  assert.match((await app.change("One", { "app/client.js": CLIENT, "app/index.js": `import "./client.js"; export default { fetch: () => new Response("") };` })).problem, /document is not defined[\s\S]*app\/client\.txt/);
  assert.doesNotMatch((await app.change("Two", { "app/index.js": "export default {" })).problem, /client\.txt/);
});
test("an app can't fill the logs", { timeout: 90_000 }, async () => {
  const app = await start(),
    id = new URL(app.app).hostname.split(".")[0];
  await Promise.all(Array.from({ length: 60 }, (_, at) => app.api("fault", { path: `/${at}`, message: "boom" })));
  assert.equal((await logged("problem")).filter((one) => one.app === id).length, 50);
});
test("each answer of the site's model says in the log how it ended", { timeout: 90_000 }, async () => {
  const app = await start();
  await ask(`${app.app}/_fabric/api/model`, { cookie: app.cookie, body: { messages: [{ role: "user", content: "Take 1000 tokens" }] } });
  const [one] = await logged("model");
  assert.equal(one.reason, "stop");
  assert.equal(one.tokens, 1000);
});
