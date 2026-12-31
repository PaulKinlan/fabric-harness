// Keeps a message and its files while someone signs in, which sends the page away. The session has the words and where the files are,
// because it has too little room for a video itself.
const NAME = "selvedge-wish",
  DAY = 86_400_000;
const files = async (work) => {
  const open = indexedDB.open(NAME, 1);
  open.onupgradeneeded = () => open.result.createObjectStore("files");
  const done = (asked) => new Promise((yes, no) => ((asked.onsuccess = () => yes(asked.result)), (asked.onerror = () => no(asked.error)))),
    base = await done(open);
  try {
    return await done(work(base.transaction("files", "readwrite").objectStore("files")));
  } finally {
    base.close();
  }
};
/** Nobody came back for these. A key starts with when it was kept. Newer ones may belong to another tab. */
const dropOld = (store) => store.delete(IDBKeyRange.upperBound(String(Date.now() - DAY)));

/** `flow` says which part of the page it is for. */
export async function keep(flow, text, given = []) {
  const write = (more) => sessionStorage.setItem(NAME, JSON.stringify({ flow, text, ...more }));
  try {
    write({ lost: given.length > 0 }); // The words first, because the files may not fit.
    if (!given.length) return;
    const at = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await files((store) => (dropOld(store), store.put(given, at)));
    write({ at });
  } catch (error) {
    console.warn("No room to keep all of the message:", error);
  }
}
/** What was kept for `flow`, once: { text, files, lost }, or null. `lost` is true when it had files that aren't here any more. */
export async function kept(flow) {
  try {
    const names = await indexedDB.databases?.();
    if (names?.some(({ name }) => name === NAME)) await files(dropOld);
  } catch {
    // Without a database there is nothing old in it.
  }
  let saved;
  try {
    saved = JSON.parse(sessionStorage.getItem(NAME) || "null");
    if (saved?.flow !== flow) return null;
    sessionStorage.removeItem(NAME);
  } catch {
    return null; // Something else was kept there, by another script.
  }
  let found = saved.files ?? []; // An older page kept the files there too.
  if (saved.at) {
    found = (await files((store) => store.get(saved.at)).catch(() => null)) ?? [];
    await files((store) => store.delete(saved.at)).catch(() => {});
  }
  return { text: saved.text ?? "", files: found, lost: Boolean(saved.lost || (saved.at && !found.length)) };
}
/** What to tell someone whose files are lost. */
export const LOST = "Your files couldn't be kept while you signed in. Add them again, then send";
