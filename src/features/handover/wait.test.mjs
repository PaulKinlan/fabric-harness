import assert from "node:assert/strict";
import { test } from "node:test";
import handover from "./server.js";

const wait = handover.gives.tools.find(({ name }) => name === "wait_for_request").run;
const interrupted = Object.assign(new Error("reset"), { retryable: true });
function attempt(first, second, signal = new AbortController().signal) {
  const visit = {
    request: { signal },
    accounts: { nextRequest: first },
    env: { ACCOUNTS: { getByName(name) {
      assert.equal(name, "all");
      return { nextRequest: second };
    } } },
    url: new URL("https://example.org"),
  };
  return wait({ visit, paired: { id: "agent" } });
}

test("an interrupted wait gets a new stub and only the time left", async () => {
  const result = await attempt((id, ms) => {
    assert.equal(id, "agent");
    assert.equal(ms, 50_000);
    throw interrupted;
  }, (id, ms) => {
    assert.equal(id, "agent");
    assert.ok(ms > 0 && ms < 50_000);
    return { id: "work", app: "own", resumed: true };
  });
  assert.equal(result.request.id, "work");
  assert.match(result.note, /Do not repeat/);
});

test("a second interruption ends this poll without starting another", async () => {
  let calls = 0;
  const fail = () => { calls++; throw interrupted; };
  const result = await attempt(fail, fail);
  assert.equal(calls, 2);
  assert.equal(result.request, null);
  assert.match(result.note, /Call wait_for_request again/);
});

test("no retry on overload, unexpected failure or client cancellation", async () => {
  for (const [error, signal] of [[Object.assign(new Error(), { retryable: true, overloaded: true })], [new Error()], [interrupted, AbortSignal.abort()]]) {
    await assert.rejects(attempt(() => { throw error; }, assert.fail, signal), (caught) => caught === error);
  }
  const error = new Error("unexpected");
  await assert.rejects(attempt(() => { throw interrupted; }, () => { throw error; }), (caught) => caught === error);
});
