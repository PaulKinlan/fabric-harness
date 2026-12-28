// An app's data, and a log of every write to it. The app only ever gets `store`, so it can't skip the log or change it.
//
// A log entry is { seq, at, who, turn, run, scope, key, before, after, active, undoes }. `turn` is the request to the agent that caused the
// write, or null. `run` is the one question to the app that caused it. `before` and `after` are JSON, or null for nothing. An entry that has
// been undone is not active. The write that undid it is logged too, for the record, and is never active.
//
// A backend is synchronous, so a write and its log entry can't come apart.

const KEY = 300,
  VALUE = 100_000;

export class DataLog {
  constructor(backend) {
    this.db = backend;
  }
  get(scope, key) {
    const text = this.db.get(scope, String(key));
    return text == null ? undefined : JSON.parse(text);
  }
  list(scope, prefix = "") {
    return this.db.list(scope, String(prefix)).map(([key, text]) => [key, JSON.parse(text)]);
  }
  put(scope, key, value, by) {
    key = String(key);
    if (!key || key.length > KEY) throw new Error(`A key is 1 to ${KEY} characters`);
    const text = JSON.stringify(value);
    if (text === undefined) throw new Error("A value has to be JSON. Use delete() to remove one");
    if (text.length > VALUE) throw new Error("One value can hold up to 100 KB of JSON");
    this.write(scope, key, text, by);
  }
  delete(scope, key, by) {
    this.write(scope, String(key), null, by);
  }
  write(scope, key, after, { who = null, turn = null, run = null } = {}) {
    const before = this.db.get(scope, key) ?? null;
    if (before === after) return;
    this.db.set(scope, key, after);
    this.db.append({ at: Date.now(), who, turn, run, scope, key, before, after, active: true, undoes: null });
  }

  /** Puts back what one group of writes changed. `field` is "turn" or "run". What someone changed since stays, and is in `kept`. */
  undoGroup(field, id, by = {}) {
    return this.flip(field, id, true, by);
  }
  /** Puts an undone group back again. */
  redoGroup(field, id, by = {}) {
    return this.flip(field, id, false, by);
  }
  flip(field, id, undo, { who = null } = {}) {
    const keys = new Map();
    for (const entry of this.db.group(field, id)) {
      if (entry.undoes || entry.active !== undo) continue;
      const name = JSON.stringify([entry.scope, entry.key]);
      keys.set(name, [...(keys.get(name) ?? []), entry]);
    }
    const changed = [],
      kept = [];
    for (const entries of keys.values()) {
      const { scope, key } = entries[0],
        last = entries.at(-1);
      const mine = new Set(entries.map((entry) => entry.seq));
      const since = this.db.after(scope, key, entries[0].seq).some((entry) => entry.active && !mine.has(entry.seq));
      const now = this.db.get(scope, key) ?? null,
        from = undo ? last.after : entries[0].before,
        to = undo ? entries[0].before : last.after;
      if (since || now !== from) {
        kept.push(key);
        continue;
      }
      this.db.set(scope, key, to);
      for (const entry of entries) this.db.setActive(entry.seq, !undo);
      this.db.append({ at: Date.now(), who, turn: null, run: null, scope, key, before: now, after: to, active: false, undoes: `${field}:${id}` });
      changed.push(key);
    }
    return { changed: changed.sort(), kept: kept.sort() };
  }
  /** The last thing this person did in the app that can still be undone, as a `run`, or null. */
  lastRun(who) {
    return this.db.lastRun(who);
  }
}

/** Keeps everything in memory. `saved` is what toJSON() gave. */
export class MemoryBackend {
  constructor(saved, onChange) {
    this.data = new Map(saved?.data ?? []);
    this.log = structuredClone(saved?.log ?? []);
    this.next = (this.log.at(-1)?.seq ?? 0) + 1;
    this.changed = onChange ?? (() => {});
  }
  name(scope, key) {
    return JSON.stringify([scope, key]);
  }
  get(scope, key) {
    return this.data.get(this.name(scope, key));
  }
  set(scope, key, text) {
    if (text === null) this.data.delete(this.name(scope, key));
    else this.data.set(this.name(scope, key), text);
    this.changed();
  }
  list(scope, prefix) {
    return [...this.data]
      .map(([name, text]) => [...JSON.parse(name), text])
      .filter(([at, key]) => at === scope && key.startsWith(prefix))
      .map(([, key, text]) => [key, text])
      .sort(([a], [b]) => (a < b ? -1 : 1));
  }
  append(entry) {
    this.log.push({ seq: this.next++, ...entry });
    if (this.log.length > 2000) this.log.splice(0, this.log.length - 2000);
    this.changed();
  }
  group(field, id) {
    return this.log.filter((entry) => entry[field] === id);
  }
  after(scope, key, seq) {
    return this.log.filter((entry) => entry.seq > seq && entry.scope === scope && entry.key === key);
  }
  setActive(seq, active) {
    const entry = this.log.find((one) => one.seq === seq);
    if (entry) entry.active = active;
    this.changed();
  }
  lastRun(who) {
    return this.log.findLast((entry) => entry.active && entry.run && !entry.turn && entry.who === who)?.run ?? null;
  }
  toJSON() {
    return { data: [...this.data], log: this.log };
  }
}
