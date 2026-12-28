// What a step changed, in words, and the question before it is undone. The ribbon and the history page both use this.
import { make } from "../../core/edge/ui.js";

export const get = async (address, body) => {
  const response = await fetch(`/_fabric/${address}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
};
const records = (n) => `${n} saved ${n === 1 ? "record" : "records"}`;
/** A message is what the person asked for, which can be long. */
export const short = (text) => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);
/** Such as "Code and 2 saved records". */
export const whatOf = ({ oid, records: n }) => (oid ? `Code${n ? ` and ${records(n)}` : ""}` : n ? records(n) : "Saved data");

function says({ oid, undone, records: n }) {
  const code = undone ? "This puts the change back into the app's code, as a new commit." : "This takes the change out of the app's code, as a new commit. Changes made after it stay.",
    data = `${undone ? "It sets" : "It puts back"} ${records(n)}${undone ? " again" : ""}. A record that was changed since stays as it is.`;
  return oid ? `${code} ${n ? data : "Saved data stays as it is."}` : `${data} The code stays as it is, so there is no commit.`;
}

/** Asks, and then undoes or redoes the step. Gives what to say, or null when the person didn't want it. */
export async function undoStep(ask, step) {
  const files = make("p", {}, step.oid && "Finding the files…"),
    name = step.undone ? "Redo" : "Undo";
  if (step.oid)
    void get(`history/version?n=${step.n}`)
      .then(({ changes }) => files.replaceChildren(changes.length ? `Files: ${changes.slice(0, 6).map((one) => one.path).join(", ")}${changes.length > 6 ? ` and ${changes.length - 6} more` : ""}. ` : "", make("a", { href: `/_fabric/history#v${step.n}` }, "See the change")))
      .catch(() => files.replaceChildren(make("a", { href: `/_fabric/history#v${step.n}` }, "See the change")));
  let done;
  await ask({
    title: `${name} “${short(step.message)}”?`,
    text: says(step),
    field: step.oid && files,
    buttons: [{ label: `${name} it`, primary: true, act: async () => ((done = await get("api/undo", { step: step.n })), true) }],
  });
  if (!done) return null;
  const { kept } = done.data;
  return [
    `${step.undone ? "Put back" : "Took back"} “${short(step.message)}”.`,
    kept.length && `${records(kept.length)} stayed as ${kept.length === 1 ? "it is" : "they are"}, because of a change since.`,
    done.problem && `But the app doesn't start like this: ${done.problem}`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** What this person last saved by using the app: { at, keys }, or null. */
export const lastSave = () => get("history/last-save");
export async function undoSave(ask, { at, keys }) {
  let done;
  await ask({
    title: "Undo what you last saved?",
    text: `This puts back what you saved by using the app on ${new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. The app's code stays as it is, so there is no commit.`,
    field: make("p", {}, `Records: ${keys.slice(0, 6).join(", ")}${keys.length > 6 ? ` and ${keys.length - 6} more` : ""}`),
    buttons: [{ label: "Undo it", primary: true, act: async () => ((done = await get("api/undo-last", {})), true) }],
  });
  if (!done) return null;
  return done.changed.length ? "Took back what you last saved. The code is the same." : "Someone changed that since, so it stays as it is.";
}
