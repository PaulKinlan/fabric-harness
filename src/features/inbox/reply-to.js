// Telling a sender about an answer at an address of theirs, as the Fabric protocol says under "Hearing back". Nothing goes to an address
// before it agrees: a webhook gives back a challenge, and a person says yes on a page that one mail links to.
import { outcome, random, readBytes, Refused, sha256 } from "../../core/core.js";

const MINUTE = 60_000,
  DAY = 86_400_000,
  WAITS = [1, 5, 30, 120, 360, 720], // Minutes between tries. The last one repeats.
  FAILURES = 10, // Challenges that one host can fail in a day, for the whole site.
  MAILS = 200; // Mails in a day that ask someone, for the whole site.
const LINE = /^[ \t]*reply-to:[ \t]*(\S*)[ \t]*(?:\r?\n|$)/im;
const local = (host) => /(^|\.)localhost$/.test(host);

/** Takes the address out of a text, so that it isn't shown to anyone: accepted suggestions are public. */
export function replyIn(text, given) {
  const found = LINE.exec(String(text ?? ""));
  return { text: found ? String(text).replace(LINE, "") : text, to: String(given || found?.[1] || "").slice(0, 2000) };
}

/** A webhook that this site may call, or null. On one computer, for trying things out, any address there will do. */
export function hookAt(address, { env, url }) {
  if (!URL.canParse(address)) return null;
  const to = new URL(address),
    host = to.hostname;
  if (to.username || to.password) return null;
  if (local(url.hostname) && local(host)) return to.port === url.port ? null : to.href;
  const named = /\.[a-z][a-z0-9-]*$/i.test(host) && !/\.(local|internal|localhost|arpa)$/.test(host),
    own = [url.hostname, env.HOME].some((home) => home && (host === home || host.endsWith(`.${home}`)));
  return to.protocol === "https:" && !to.port && named && !own ? to.href : null;
}
const mailAt = (address) => (/^[^\s@<>"(),:;\\[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(address) ? address.toLowerCase() : null);

/** Posts to a webhook. Gives its answer, or null when that wasn't a 2xx, or took too long. */
async function post(address, body, headers) {
  try {
    const response = await fetch(address, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/json", ...headers },
      body,
    });
    if (response.ok) return new TextDecoder().decode(await readBytes(response, 10_000));
    await response.body?.cancel();
  } catch {
    // It isn't there, is too slow, or says too much.
  }
  return null;
}
async function signed(body, key) {
  const bytes = (text) => new TextEncoder().encode(text),
    made = await crypto.subtle.importKey("raw", bytes(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `sha256=${Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", made, bytes(body))), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** Sets where the answers of one conversation or suggestion go. Gives a sentence for the sender that says whether it worked. */
export async function replyTo(visit, id, to, conversation) {
  if (!to) return "";
  const { env, url, app } = visit,
    from = `${url.origin}/`;
  const mail = mailAt(to);
  if (mail) {
    if (!env.EMAIL || !env.MAIL_FROM) return "Reply-To didn't work: this site can't send mail. Use a webhook, or look at that address.";
    if (await env.METER.getByName(`mail ${await sha256(mail)}`).refusesMail()) return "Reply-To didn't work: that address doesn't want mail from here.";
    const asks = await app.mailTo(id, mail, conversation, from);
    if (asks.agreed) return "Reply-To works: the answer also goes there by mail.";
    if (asks.asked) return "Reply-To waits: that address was asked before, and gets the answer once it says yes.";
    const { full } = await env.METER.getByName("reply-to").take([[`mail ${mail}`, 3], [`mail from ${from}`, 20], ["mail", MAILS]]);
    if (full) {
      await app.notAsked(mail);
      return "Reply-To didn't work: that is enough mail for today. Look at that address.";
    }
    try {
      await env.EMAIL.send({
        to: mail,
        from: env.MAIL_FROM,
        subject: `Do you want answers from ${url.host} by mail?`,
        text: `Someone, or their agent, wrote to the owner of ${from} and gave this address for the answer.\n\nSay yes or no here:\n${from}_fabric/inbox/mail?key=${asks.key}\n\nWithout a yes, nothing more comes from ${url.host}. If this wasn't you, you can ignore it.\n`,
      });
    } catch (error) {
      console.error("mail", error);
      await app.notAsked(mail);
      return "Reply-To didn't work: the mail couldn't be sent. Look at that address.";
    }
    return "Reply-To waits: a mail there asks for a yes, and the answer goes there after that.";
  }

  const hook = hookAt(to, visit);
  if (!hook) return "Reply-To didn't work: give a mail address, or an https address with a name and no port, on another site.";
  const { host } = new URL(hook),
    meter = env.METER.getByName("reply-to"),
    challenge = random();
  // Counted first, so that many at the same time can't get past it.
  if ((await meter.take([[`failed ${host}`, FAILURES]])).full) return "Reply-To didn't work: that host didn't answer too often today.";
  let back;
  try {
    back = JSON.parse(await post(hook, JSON.stringify({ type: "challenge", from, challenge })));
  } catch {
    // Not JSON.
  }
  if (back?.challenge !== challenge) return 'Reply-To didn\'t work: that address has to answer a challenge with 2xx and {"challenge"}, the same value.';
  await meter.take([[`failed ${host}`, Infinity, -1]]);
  await app.hookTo(id, hook, challenge, conversation, from);
  return "Reply-To works: the answer also goes there.";
}

// `replies` has where the answers of an item go, `mails` who was asked by mail, and `outbox` what still has to go out.
export const tables = `
  CREATE TABLE IF NOT EXISTS replies (item TEXT PRIMARY KEY, hook TEXT, mail TEXT, secret TEXT, conversation TEXT, origin TEXT);
  CREATE TABLE IF NOT EXISTS mails (mail TEXT PRIMARY KEY, key TEXT UNIQUE, agreed INTEGER DEFAULT 0, at INTEGER);
  CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, item TEXT, text TEXT, made INTEGER, next INTEGER, tries INTEGER DEFAULT 0);`;

export const methods = {
  replyRow(item, { hook = null, mail = null, secret = null, conversation, from }) {
    this.sql.exec("INSERT OR REPLACE INTO replies VALUES (?, ?, ?, ?, ?, ?)", item, hook, mail, secret, conversation, from);
  },
  async hookTo(item, hook, secret, conversation, from) {
    this.replyRow(item, { hook, secret, conversation, from });
  },
  /** Gives `key` when the address has to be asked, once a week at most. */
  async mailTo(item, mail, conversation, from) {
    this.replyRow(item, { mail, conversation, from });
    const was = this.sql.exec("SELECT * FROM mails WHERE mail = ?", mail).toArray()[0];
    if (was?.agreed) return { agreed: true };
    if (was?.at > Date.now() - 7 * DAY) return { asked: true };
    const key = random();
    this.sql.exec("INSERT OR REPLACE INTO mails (mail, key, at) VALUES (?, ?, ?)", mail, key, Date.now());
    return { key };
  },
  async notAsked(mail) {
    this.sql.exec("DELETE FROM mails WHERE mail = ? AND agreed = 0", mail);
  },
  mailAsked(key) {
    return outcome(async () => {
      const row = this.sql.exec("SELECT mail, agreed FROM mails WHERE key = ?", String(key)).toArray()[0];
      if (!row) throw new Refused(404, "This link doesn't work any more");
      return { mail: row.mail, agreed: Boolean(row.agreed) };
    });
  },
  mailSays(key, yes) {
    return outcome(async () => {
      const row = this.sql.exec("SELECT mail FROM mails WHERE key = ?", String(key)).toArray()[0];
      if (!row) throw new Refused(404, "This link doesn't work any more");
      this.sql.exec("UPDATE mails SET agreed = ? WHERE mail = ?", yes ? 1 : 0, row.mail);
      const theirs = "item IN (SELECT item FROM replies WHERE mail = ?)";
      if (yes) {
        this.sql.exec(`UPDATE outbox SET next = 0 WHERE ${theirs}`, row.mail);
        await this.wakeBy(Date.now());
      } else {
        this.sql.exec(`DELETE FROM outbox WHERE ${theirs}`, row.mail);
        this.sql.exec("DELETE FROM replies WHERE mail = ?", row.mail);
      }
      return { mail: row.mail };
    });
  },
  /** Puts an answer in the outbox, when the sender wants to hear of it. The object's alarm sends it, so the owner doesn't wait. */
  async tellSender(item, text) {
    if (!this.sql.exec("SELECT 1 FROM replies WHERE item = ?", item).toArray().length) return;
    this.sql.exec("INSERT INTO outbox (id, item, text, made, next) VALUES (?, ?, ?, ?, ?)", random(12), item, text, Date.now(), Date.now());
    await this.wakeBy(Date.now());
  },
  async sendOut() {
    this.sql.exec("DELETE FROM outbox WHERE made < ? OR item NOT IN (SELECT item FROM replies)", Date.now() - 3 * DAY);
    const due = this.sql.exec("SELECT o.*, r.*, m.agreed, m.key FROM outbox o JOIN replies r ON r.item = o.item LEFT JOIN mails m ON m.mail = r.mail WHERE next <= ? ORDER BY next LIMIT 20", Date.now()).toArray();
    await Promise.all(
      due.map(async (one) => {
        // A person who hasn't said yes: mailSays() brings the next try forward.
        const went = one.mail ? one.agreed && (await this.mailOut(one)) : await this.hookOut(one);
        if (went) return this.sql.exec("DELETE FROM outbox WHERE id = ?", one.id);
        const wait = one.mail && !one.agreed ? DAY : WAITS[Math.min(one.tries, WAITS.length - 1)] * MINUTE;
        this.sql.exec("UPDATE outbox SET tries = tries + 1, next = ? WHERE id = ?", Date.now() + wait, one.id);
      }),
    );
    const { next } = this.sql.exec("SELECT min(next) AS next FROM outbox").one();
    if (next !== null) await this.wakeBy(Math.max(next, Date.now()));
  },
  async hookOut({ id, hook, secret, conversation, origin, text }) {
    const body = JSON.stringify({ type: "message", id, conversation, from: origin, text });
    return (await post(hook, body, { "fabric-signature": await signed(body, secret) })) !== null;
  },
  async mailOut({ mail, key, conversation, origin, text }) {
    if (!this.env.EMAIL || !this.env.MAIL_FROM) return false;
    try {
      await this.env.EMAIL.send({
        to: mail,
        from: this.env.MAIL_FROM,
        subject: `An answer from ${new URL(origin).host}`,
        text: `${text}\n\n--\nThe owner of ${origin} wrote this. Read it, or go on, at ${conversation}\nTo stop these mails: ${origin}_fabric/inbox/mail?key=${key}\n`,
      });
      return true;
    } catch (error) {
      console.error("mail", error);
      return false;
    }
  },
};

/** For one mail address, across all apps. */
export const meter = {
  async refusesMail() {
    return Boolean(await this.ctx.storage.get("refuses"));
  },
  async refuseMail(on) {
    await this.ctx.storage.put("refuses", on);
  },
};
