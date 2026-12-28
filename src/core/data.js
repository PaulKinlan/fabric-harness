// An app's data and its log, in the database of its Durable Object.
const KEEP = 20_000; // Entries in the log.

export class SqlBackend {
  constructor(sql) {
    this.sql = sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS data (scope TEXT, key TEXT, value TEXT, PRIMARY KEY (scope, key)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, who TEXT, turn TEXT, run TEXT, scope TEXT, key TEXT,
        before TEXT, after TEXT, active INTEGER, undoes TEXT);
      CREATE INDEX IF NOT EXISTS log_key ON log (scope, key, seq);
      CREATE INDEX IF NOT EXISTS log_turn ON log (turn);
      CREATE INDEX IF NOT EXISTS log_run ON log (run);`);
  }
  rows(text, ...values) {
    return this.sql.exec(text, ...values).toArray();
  }
  get(scope, key) {
    return this.rows("SELECT value FROM data WHERE scope = ? AND key = ?", scope, key)[0]?.value;
  }
  set(scope, key, text) {
    if (text === null) return void this.sql.exec("DELETE FROM data WHERE scope = ? AND key = ?", scope, key);
    if (this.get(scope, key) === undefined && this.rows("SELECT count(*) AS n FROM data")[0].n >= 20_000) throw new Error("An app can keep up to 20,000 records");
    this.sql.exec("INSERT INTO data VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value", scope, key, text);
  }
  list(scope, prefix) {
    return this.rows("SELECT key, value FROM data WHERE scope = ? AND substr(key, 1, ?) = ? ORDER BY key LIMIT 5000", scope, prefix.length, prefix).map((row) => [
      row.key,
      row.value,
    ]);
  }
  append(entry) {
    const { at, who, turn, run, scope, key, before, after, active, undoes } = entry;
    const [{ seq }] = this.rows(
      "INSERT INTO log (at, who, turn, run, scope, key, before, after, active, undoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq",
      ...[at, who, turn, run, scope, key, before, after, active ? 1 : 0, undoes],
    );
    if (seq % 100 === 0) this.sql.exec("DELETE FROM log WHERE seq <= ?", seq - KEEP);
  }
  entries(rows) {
    return rows.map((row) => ({ ...row, active: Boolean(row.active) }));
  }
  group(field, id) {
    return this.entries(this.rows(`SELECT * FROM log WHERE ${field === "turn" ? "turn" : "run"} = ? ORDER BY seq`, id));
  }
  after(scope, key, seq) {
    return this.entries(this.rows("SELECT * FROM log WHERE scope = ? AND key = ? AND seq > ? ORDER BY seq", scope, key, seq));
  }
  setActive(seq, active) {
    this.sql.exec("UPDATE log SET active = ? WHERE seq = ?", active ? 1 : 0, seq);
  }
  lastRun(who) {
    return this.rows("SELECT run FROM log WHERE active = 1 AND run IS NOT NULL AND turn IS NULL AND who IS ? ORDER BY seq DESC LIMIT 1", who)[0]?.run ?? null;
  }
}
