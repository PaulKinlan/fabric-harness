// Messages and suggested changes from agents that aren't the owner's, in the App object. Nothing here changes the app until it is accepted.
import { diffComm } from "node-diff3";
import { outcome, random, Refused, sha256 } from "../../core/core.js";
import { mergeFiles } from "../../core/shared/merge.js";
import * as replies from "./reply-to.js";

const WAITING = 200,
  LONGEST = 50, // Messages in one conversation.
  KEEP = 90 * 86_400_000,
  MOST = 1_000_000;

// `said` has the messages of a conversation. A suggestion has its one answer in `inbox`.
const tables = `
  CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, kind TEXT, hash TEXT UNIQUE, sender TEXT, known TEXT, text TEXT, files TEXT, revision TEXT, at INTEGER,
    state TEXT, answer TEXT, by TEXT, answered INTEGER, version TEXT);
  CREATE INDEX IF NOT EXISTS inbox_state ON inbox (state, at);
  CREATE TABLE IF NOT EXISTS said (n INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT, own INTEGER, by TEXT, text TEXT, at INTEGER);
  CREATE INDEX IF NOT EXISTS said_item ON said (item);
  ${replies.tables}`;

export const CLOSED = "The owner closed this without an answer.";
const words = (text, most) => {
  const kept = String(text ?? "").trim();
  if (!kept) throw new Refused(400, "There is nothing in it");
  if (kept.length > most) throw new Refused(413, `Use up to ${most.toLocaleString("en")} characters`);
  return kept;
};
const nameOf = (name) =>
  String(name ?? "")
    .replace(/[\p{C}\p{Z}\s]+/gu, " ")
    .trim()
    .slice(0, 40) || null;
const short = (text) => text.replace(/\s+/g, " ").slice(0, 120);
const sides = (files) => {
  const side = (at) => Object.fromEntries(Object.entries(files).flatMap(([path, both]) => (both[at] === null ? [] : [[path, both[at]]])));
  return [side(0), side(1)];
};
// What a page shows of a change: [" ", "-" or "+", line], with "…" for lines that stay the same.
function diff([before, after]) {
  const was = before === null ? [] : before.split("\n"),
    now = after === null ? [] : after.split("\n");
  // Comparing takes much longer for long files, and a stranger chose how long this one is.
  const parts = was.length + now.length > 6000 ? [{ buffer1: was, buffer2: now }] : diffComm(was, now),
    shown = [];
  parts.forEach(({ common, buffer1, buffer2 }, i) => {
    if (!common) return void shown.push(...buffer1.map((line) => ["-", line]), ...buffer2.map((line) => ["+", line]));
    const start = i ? common.slice(0, 3) : [],
      end = i < parts.length - 1 ? common.slice(Math.max(start.length, common.length - 3)) : [];
    const left = common.length - start.length - end.length;
    shown.push(...start.map((line) => [" ", line]), ...(left ? [["…", `${left} ${left === 1 ? "line" : "lines"} the same`]] : []), ...end.map((line) => [" ", line]));
  });
  return shown;
}

// What the Fabric protocol calls the state of a suggestion. "Accepted" is an idea that was taken up without the sender's own code.
const statusOf = ({ state, files }) => (state === "accepted" ? (files ? "merged" : "accepted") : state === "declined" ? "closed" : "open");

const methods = {
  ...replies.methods,
  // `known` is the person and agent that a token stands for, or null. A name without one is only what the sender says.
  async receive(kind, { name, known, text, files = null }) {
    const key = random(),
      id = random(9),
      hash = await sha256(key),
      kept = files && JSON.stringify(files),
      revision = await sha256(JSON.stringify([text, kept]));
    this.takes();
    this.sql.exec("DELETE FROM inbox WHERE at < ? AND state <> 'waiting'", Date.now() - KEEP);
    for (const table of ["said", "replies"]) this.sql.exec(`DELETE FROM ${table} WHERE item NOT IN (SELECT id FROM inbox)`);
    this.sql.exec("DELETE FROM mails WHERE at < ? AND mail NOT IN (SELECT mail FROM replies WHERE mail IS NOT NULL)", Date.now() - KEEP);
    this.sql.exec(
      "INSERT INTO inbox (id, kind, hash, sender, known, text, files, revision, at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting')",
      ...[id, kind, hash, known?.agent ?? nameOf(name), known?.person.name ?? null, text, kept, revision, Date.now()],
    );
    if (kind === "message") this.say(id, text);
    return { id, key };
  },
  takes() {
    if (this.read("inbox-off")) throw new Refused(403, "This app's owner doesn't take messages");
    if (this.sql.exec("SELECT count(*) AS n FROM inbox WHERE state = 'waiting'").one().n >= WAITING) throw new Refused(429, "This app's inbox is full. Try again later");
  },
  say(item, text, own = false, by = null) {
    this.sql.exec("INSERT INTO said (item, own, by, text, at) VALUES (?, ?, ?, ?, ?)", item, own ? 1 : 0, by, text, Date.now());
  },
  sendMessage({ text, name, known }) {
    return outcome(async () => {
      this.need();
      return this.receive("message", { name, known, text: words(text, 10_000) });
    });
  },
  /** The sender goes on with a conversation. */
  sendMore(key, text) {
    return outcome(async () => {
      const { id } = await this.byKey(key, "message"),
        more = words(text, 10_000);
      this.takes();
      if (this.sql.exec("SELECT count(*) AS n FROM said WHERE item = ?", id).one().n >= LONGEST) throw new Refused(409, "This conversation is too long. Start another one");
      this.say(id, more);
      this.sql.exec("UPDATE inbox SET state = 'waiting', at = ? WHERE id = ?", Date.now(), id);
      return { id };
    });
  },
  /** A change, or an idea in words alone when there are no `changes`. */
  suggest({ note, base, changes, name, known }) {
    return outcome(async () => {
      this.need();
      const text = words(note, 2000);
      if (changes === undefined || changes === null) return this.receive("suggestion", { name, known, text });
      const which = base && ["live", "head"].find((one) => this.read(one) === base);
      if (!which) throw new Refused(409, "`base` isn't the app's version now. Read /_fabric/source again, and send its `version`");
      const was = this.files(which),
        now = this.fitChanges(was, changes); // From pairing, so that both take changes in the same shape.
      for (const { path } of changes) this.checkPlace(path);
      this.check(now);
      const files = {};
      for (const { path } of changes) if (was[path] !== now[path]) files[path] = [was[path] ?? null, now[path] ?? null];
      if (!Object.keys(files).length) throw new Refused(400, "That changes nothing");
      if (JSON.stringify(files).length > MOST * 1.5) throw new Refused(413, "That is too large");
      return this.receive("suggestion", { name, known, text, files });
    });
  },
  async byKey(key, kind) {
    const row = this.sql.exec("SELECT * FROM inbox WHERE hash = ? AND kind = ?", await sha256(String(key)), kind).toArray()[0];
    if (!row) throw new Refused(404, "There is nothing here, or it was too long ago");
    return row;
  },
  /** What the sender of a message sees at its private address. */
  conversation(key) {
    return outcome(async () => {
      const { id, state } = await this.byKey(key, "message");
      return { state, said: this.saidIn(id) };
    });
  },
  saidIn(id) {
    return this.sql.exec("SELECT own, by, text, at FROM said WHERE item = ? ORDER BY n", id).toArray().map((one) => ({ ...one, own: Boolean(one.own) }));
  },
  /** What became of a suggestion, for its sender. */
  suggested(key) {
    return outcome(async () => {
      const row = await this.byKey(key, "suggestion");
      return { id: row.id, status: statusOf(row), version: row.version, ...(row.answer && { answer: row.answer }) };
    });
  },
  /** The suggestions that the owner took, for everyone. The others stay between the sender and the owner, and so does what the owner wrote. */
  taken(id) {
    return outcome(async () => {
      this.need();
      const rows = this.sql.exec(`SELECT id, text, files, state, version, at FROM inbox WHERE kind = 'suggestion' AND state = 'accepted' ${id ? "AND id = ?" : ""} ORDER BY at DESC LIMIT 100`, ...(id ? [id] : [])).toArray(),
        shown = rows.map((row) => ({ id: row.id, note: row.text, status: statusOf(row), version: row.version, at: row.at }));
      if (!id) return shown;
      if (!rows.length) throw new Refused(404, "There is no such suggestion, or the owner hasn't accepted it");
      return { ...shown[0], changes: Object.entries(JSON.parse(rows[0].files ?? "{}")).map(([path, [, after]]) => ({ path, new: after })) };
    });
  },

  waiting(who) {
    return outcome(async () => {
      this.need(who);
      return this.sql.exec("SELECT count(*) AS n FROM inbox WHERE state = 'waiting'").one().n;
    });
  },
  /** For the owner: what waits, and then the newest of the rest. */
  inbox(who) {
    return outcome(async () => {
      this.need(who);
      const rows = this.sql.exec("SELECT id, kind, sender, known, text, files, revision, at, state, answer, by, answered FROM inbox ORDER BY state = 'waiting' DESC, at DESC LIMIT 250").toArray();
      return {
        on: !this.read("inbox-off"),
        items: rows.map(({ files, ...row }) => ({
          ...row,
          ...(files && { paths: Object.keys(JSON.parse(files)) }),
          ...(row.kind === "message" && { said: this.saidIn(row.id) }),
        })),
      };
    });
  },
  /** One suggestion, with its changes as text and as lines to show. */
  suggestion(who, id) {
    return outcome(async () => {
      this.need(who);
      const { files, ...row } = this.item(id, "suggestion");
      return { ...row, changes: Object.entries(files ?? {}).map(([path, both]) => ({ path, before: both[0], after: both[1], lines: diff(both) })) };
    });
  },
  item(id, kind) {
    const row = this.sql.exec("SELECT id, kind, sender, known, text, files, revision, at, state FROM inbox WHERE id = ?", String(id)).toArray()[0];
    if (!row || (kind && row.kind !== kind)) throw new Refused(404, `There is no such ${kind ?? "message"}`);
    return { ...row, files: JSON.parse(row.files ?? "null") };
  },
  decide(id, state, answer, by) {
    const done = this.sql.exec("UPDATE inbox SET state = ?, answer = ?, by = ?, answered = ? WHERE id = ? AND state = 'waiting' RETURNING id", state, answer, by, Date.now(), String(id)).toArray();
    if (!done.length) throw new Refused(409, "Someone has answered this already");
  },
  answerMessage(who, agent, { id, answer }) {
    return outcome(async () => {
      this.need(who);
      this.item(id, "message");
      const text = words(answer, 10_000);
      this.decide(id, "answered", null, agent);
      this.say(id, text, true, agent);
      await this.tellSender(id, text);
      return {};
    });
  },
  decline(who, agent, { id, answer }) {
    return outcome(async () => {
      this.need(who);
      const { kind } = this.item(id),
        text = answer ? words(answer, 10_000) : null;
      this.decide(id, "declined", kind === "suggestion" ? text : null, agent);
      if (text && kind === "message") this.say(id, text, true, agent);
      await this.tellSender(id, kind === "message" ? (text ?? CLOSED) : `Your suggestion was closed.${text ? ` ${text}` : ""}`);
      return {};
    });
  },
  /** Makes a suggestion the app's newest version. An idea without code is only marked. `revision` says which text the owner read. */
  accept(who, agent, { id, revision, answer }) {
    return outcome(async () => {
      this.need(who);
      const said = answer ? words(answer, 10_000) : null;
      const done = await this.inTurn(async () => {
        const one = this.item(id, "suggestion");
        if (one.state !== "waiting") throw new Refused(409, "Someone has answered this already");
        if (one.revision !== revision) throw new Refused(409, "This isn't the suggestion that you read. Read it again");
        if (!one.files) return void this.decide(id, "accepted", said, agent);
        const [before, after] = sides(one.files),
          from = `suggested by ${one.sender ?? "someone"}${agent ? `, accepted by ${agent}` : ""}`;
        const made = await this.change(async (repo, head) => {
          const now = await repo.files(head),
            merged = mergeFiles(before, now, after);
          this.check(merged.files);
          return { was: now, ...merged, step: { message: `${short(one.text)} (${from})`, by: who } };
        });
        this.decide(id, "accepted", said, agent);
        this.sql.exec("UPDATE inbox SET version = ? WHERE id = ?", made.head, String(id));
        return made;
      });
      await this.tellSender(String(id), `Your suggestion was ${done ? `merged, in version ${done.head}` : "accepted"}.${said ? ` ${said}` : ""}`);
      return done ? { version: done.head, live: done.live, problem: done.problem } : { problem: null };
    });
  },
  /** A fork's files with the suggestion in them, to try it away from this app. */
  tryFiles(who, id) {
    return outcome(async () => {
      this.need(who);
      const { files: kept } = this.item(id, "suggestion");
      if (!kept) throw new Refused(400, "This suggestion has no code to try");
      const [before, after] = sides(kept),
        { files, conflicts } = mergeFiles(before, this.files("live"), after);
      if (conflicts.length) throw new Refused(409, `The app has changed the same lines in ${conflicts.join(", ")} since`);
      return files;
    });
  },
  takeMessages(who, on) {
    return outcome(async () => {
      this.need(who);
      this.write("inbox-off", !on);
      return { on };
    });
  },
};
export const app = {
  tables,
  methods,
  on: {
    alarm() {
      return this.sendOut();
    },
  },
};
