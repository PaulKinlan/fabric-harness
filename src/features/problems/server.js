// What went wrong in people's apps, for the admins at /admin and in the Worker's logs. It has the error's text and the address, and never
// what people asked for, or an app's code. Each app keeps what its owner sees for itself (App.noteFailure).
const EACH = 50, // Of each kind that one app reports in a day. Anyone can make a page's script fail, so this has to end somewhere.
  MONTH = 30 * 86_400_000,
  today = () => new Date().toISOString().slice(0, 10);

/** The address without its query, which can hold what people typed. */
const pathOf = (path) => {
  try {
    return new URL(String(path ?? "/"), "https://app.invalid").pathname.slice(0, 200);
  } catch {
    return "/";
  }
};

const on = {
  problem({ kind, path, message }) {
    const { id } = this.need(),
      day = today();
    this.sql.exec("DELETE FROM problems_sent WHERE day < ?", day);
    const { n } = this.sql.exec("INSERT INTO problems_sent VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1 RETURNING n", day, kind).one();
    if (n > EACH) return;
    const one = { app: id, kind, path: pathOf(path), message: String(message ?? "").slice(0, 600) };
    console.warn(JSON.stringify({ event: "problem", ...one }));
    // The app goes on without waiting, and also when this fails.
    this.ctx.waitUntil(this.env.ACCOUNTS.getByName("all").noteProblem(one).catch((error) => console.error("problem", error)));
  },
};

const methods = {
  /** The same problem at the same address counts up for a day. Keeps a month, and the newest 500. */
  noteProblem({ app, kind, path, message }) {
    const now = Date.now();
    this.sql.exec("DELETE FROM problems WHERE at < ?", now - MONTH);
    this.sql.exec(
      "INSERT INTO problems VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT DO UPDATE SET n = n + 1, message = excluded.message, at = excluded.at",
      today(),
      app,
      kind,
      path,
      message,
      now,
    );
    this.sql.exec("DELETE FROM problems WHERE (day, app, kind, path) NOT IN (SELECT day, app, kind, path FROM problems ORDER BY at DESC LIMIT 500)");
  },
  /** For the admin page, the newest first. Those of apps that are gone go too. */
  problems() {
    this.sql.exec("DELETE FROM problems WHERE app != 'home' AND app NOT IN (SELECT id FROM apps) AND app NOT IN (SELECT id FROM made)");
    return this.sql.exec("SELECT app, kind, path, message, n, at FROM problems ORDER BY at DESC LIMIT 100").toArray();
  },
};

export default {
  objects: {
    App: { tables: "CREATE TABLE IF NOT EXISTS problems_sent (day TEXT, kind TEXT, n INTEGER, PRIMARY KEY (day, kind))", on },
    Accounts: { tables: "CREATE TABLE IF NOT EXISTS problems (day TEXT, app TEXT, kind TEXT, path TEXT, message TEXT, n INTEGER, at INTEGER, PRIMARY KEY (day, app, kind, path))", methods },
  },
};
