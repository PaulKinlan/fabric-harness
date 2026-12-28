import assert from "node:assert/strict";
import { test } from "node:test";
import { DataLog, MemoryBackend } from "../src/core/shared/datalog.js";
import { changedPaths, checkFiles, mergeFiles } from "../src/core/shared/merge.js";

const text = (...lines) => lines.join("\n");

test("two changes to different lines are put together", () => {
  const base = { a: text("1", "2", "3", "4", "5") };
  const { files, conflicts } = mergeFiles(base, { a: text("one", "2", "3", "4", "5") }, { a: text("1", "2", "3", "4", "five"), b: "new" });
  assert.deepEqual(conflicts, []);
  assert.deepEqual(files, { a: text("one", "2", "3", "4", "five"), b: "new" });
});
test("two changes to the same line are a conflict, and ours stays", () => {
  const { files, conflicts } = mergeFiles({ a: "x" }, { a: "mine" }, { a: "yours" });
  assert.deepEqual(conflicts, ["a"]);
  assert.equal(files.a, "mine");
});
test("a file that one side deleted and the other changed is a conflict", () => {
  assert.deepEqual(mergeFiles({ a: "x" }, {}, { a: "y" }).conflicts, ["a"]);
  assert.deepEqual(mergeFiles({ a: "x" }, { a: "y" }, {}).conflicts, ["a"]);
  assert.deepEqual(mergeFiles({ a: "x" }, { a: "x" }, {}), { files: {}, conflicts: [] });
});
test("changedPaths and checkFiles", () => {
  assert.deepEqual(changedPaths({ a: "1", b: "2" }, { b: "3", c: "4" }), ["a", "b", "c"]);
  for (const path of ["../x", ".git/config", "a/../b", "/x", "a//b", "a/", ""]) assert.throws(() => checkFiles({ [path]: "" }), path);
  checkFiles({ ".gitignore": "", "app/index.js": "" });
});

const make = () => new DataLog(new MemoryBackend());
test("undoing a turn puts back what it changed, and leaves what someone changed since", () => {
  const log = make();
  log.put("", "a", 1, { who: "ann", run: "r0" });
  log.put("", "a", 2, { who: "ann", turn: "t1" });
  log.put("", "a", 3, { who: "ann", turn: "t1" });
  log.put("", "b", "new", { who: "ann", turn: "t1" });
  log.put("", "b", "bob's", { who: "bob", run: "r1" });
  log.delete("", "nothing", { turn: "t1" });
  assert.deepEqual(log.undoGroup("turn", "t1"), { changed: ["a"], kept: ["b"] });
  assert.equal(log.get("", "a"), 1);
  assert.equal(log.get("", "b"), "bob's");
});
test("undo works back through several turns, and redo forward again", () => {
  const log = make();
  log.put("", "a", 1, { turn: "t1" });
  log.put("", "a", 2, { turn: "t2" });
  assert.deepEqual(log.undoGroup("turn", "t1").kept, ["a"]);
  log.undoGroup("turn", "t2");
  assert.deepEqual(log.undoGroup("turn", "t1").changed, ["a"]);
  assert.equal(log.get("", "a"), undefined);
  assert.deepEqual(log.undoGroup("turn", "t1"), { changed: [], kept: [] });
  log.redoGroup("turn", "t1");
  log.redoGroup("turn", "t2");
  assert.equal(log.get("", "a"), 2);
});
test("in normal use a person undoes their own last action", () => {
  const log = make();
  log.put("", "a", 1, { who: "ann", run: "r1" });
  log.put("", "b", 1, { who: "bob", run: "r2" });
  log.delete("", "a", { who: "ann", run: "r3" });
  assert.equal(log.lastRun("ann"), "r3");
  log.undoGroup("run", "r3");
  assert.equal(log.get("", "a"), 1);
  assert.equal(log.lastRun("ann"), "r1");
});
test("one person's own data is apart, and limits hold", () => {
  const log = make();
  log.put("ann", "a", 1);
  assert.deepEqual(log.list("", ""), []);
  assert.deepEqual(log.list("ann", ""), [["a", 1]]);
  assert.throws(() => log.put("", "x".repeat(301), 1));
  assert.throws(() => log.put("", "x", "y".repeat(100_001)));
  assert.throws(() => log.put("", "x", undefined));
});
test("a memory backend can be saved and opened again", () => {
  const log = make();
  log.put("", "a", 1, { turn: "t" });
  const again = new DataLog(new MemoryBackend(JSON.parse(JSON.stringify(log.db))));
  again.undoGroup("turn", "t");
  assert.equal(again.get("", "a"), undefined);
});
