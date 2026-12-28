// More passkeys for an account, and removing one. The account's own page is the dashboard, which calls these.
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import { outcome, Refused, sha256, toText } from "../../core/core.js";

/** In the Accounts object. */
export const passkeys = {
  passkeyOptions(person, { host }) {
    return outcome(async () => {
      const { name } = this.one("SELECT name FROM people WHERE id = ?", person),
        has = this.sql.exec("SELECT id FROM passkeys WHERE person = ?", person).toArray();
      if (has.length >= 20) throw new Refused(409, "An account can have up to 20 passkeys");
      const options = await generateRegistrationOptions({
        rpName: "Selvedge",
        rpID: host,
        userName: name,
        userID: new TextEncoder().encode(person),
        attestationType: "none",
        excludeCredentials: has,
        authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
      });
      return { options, id: this.remember({ challenge: options.challenge, passkeyFor: person }) };
    });
  },
  addPasskey(person, { id, response }, { origin, host, device }) {
    return outcome(async () => {
      const kept = this.recall(id);
      if (kept.passkeyFor !== person) throw new Refused(403, "That was asked for by someone else");
      const { verified, registrationInfo } = await verifyRegistrationResponse({
        response,
        expectedChallenge: kept.challenge,
        expectedOrigin: origin,
        expectedRPID: host,
        requireUserVerification: false,
      }).catch(() => ({}));
      if (!verified || !registrationInfo) throw new Refused(400, "That passkey didn't check out");
      const { credential } = registrationInfo;
      if (this.one("SELECT 1 FROM passkeys WHERE id = ?", credential.id)) throw new Refused(409, "That passkey is in use already");
      this.sql.exec("INSERT INTO passkeys VALUES (?, ?, ?, ?)", credential.id, person, toText(credential.publicKey), credential.counter);
      this.tell("passkey", { id: credential.id, made: true, device });
      return {};
    });
  },
  /** Also ends the person's other sessions, because the reason may be a lost device. */
  removePasskey(person, id, secret) {
    return outcome(async () => {
      const session = await sha256(secret);
      if (!this.one("SELECT 1 FROM passkeys WHERE id = ? AND person = ?", id, person)) throw new Refused(404, "You have no such passkey");
      if (!this.one("SELECT 1 FROM passkeys WHERE person = ? AND id != ?", person, id)) throw new Refused(409, "This is your only passkey. Add another first");
      this.sql.exec("DELETE FROM passkeys WHERE id = ?", id);
      this.tell("passkeyGone", { id });
      this.sql.exec("DELETE FROM sessions WHERE person = ? AND hash != ?", person, session);
      return {};
    });
  },
};
