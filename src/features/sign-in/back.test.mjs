import assert from "node:assert/strict";
import { test } from "node:test";
import { backTo } from "./back.js";

test("signing in comes back only to the server's own pages", () => {
  const good = ["/_fabric/copy?app=abcdefghijkmnpqrs", "/_fabric/copy?from=https%3A%2F%2Felsewhere.example", "/_fabric/copy?from=http%3A%2F%2Flocalhost%3A8787"];
  for (const path of good) assert.equal(backTo(path), path);
  const bad = [
    null,
    "",
    "/",
    "/admin",
    "https://evil.example/_fabric/copy",
    "//evil.example/_fabric/copy",
    "/_fabric/../../admin",
    "x/_fabric/copy",
    "/_fabric/copy#x",
    "/_fabric/copy?x=1\n",
    "/_fabric\\@evil.example",
  ];
  for (const path of bad) assert.equal(backTo(path), null, JSON.stringify(path));
});
