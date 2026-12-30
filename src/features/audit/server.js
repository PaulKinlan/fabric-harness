// Who did what that needed an admin's or owner's authority: changes to the site's settings, admins, apps and git passwords. Shown at /admin.
const methods = {
  /** Notes something that someone may need to answer for. Keeps a year, and the newest 500. */
  audit(event) {
    const now = Date.now();
    this.sql.exec("DELETE FROM audit WHERE at < ?", now - 400 * 86_400_000);
    this.sql.exec(
      "INSERT INTO audit (at, actor, action, detail) VALUES (?, ?, ?, ?)",
      now,
      String(event?.actor ?? "").slice(0, 64),
      String(event?.action ?? "").slice(0, 64),
      String(event?.detail ?? "").slice(0, 500),
    );
    this.sql.exec("DELETE FROM audit WHERE rowid NOT IN (SELECT rowid FROM audit ORDER BY at DESC LIMIT 500)");
  },
  /** The newest first. Empty when nothing has happened. */
  async auditTrail() {
    return this.sql.exec("SELECT at, actor, action, detail FROM audit ORDER BY at DESC LIMIT 50").toArray();
  },
};

export default {
  objects: { Accounts: { tables: "CREATE TABLE IF NOT EXISTS audit (at INTEGER, actor TEXT, action TEXT, detail TEXT)", methods } },
};
