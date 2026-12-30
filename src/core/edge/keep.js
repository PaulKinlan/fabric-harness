// Keeps a message and its files while someone signs in, which sends the page away. The session has the words and where the files are,
// because it has too little room for a video itself.
const NAME = "selvedge-wish";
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

/** `flow` says which part of the page it is for. */
export async function keep(flow, text, given = []) {
  const at = crypto.randomUUID();
  try {
    if (given.length) await files((store) => (store.clear(), store.put(given, at))); // One that nobody came back for goes.
    sessionStorage.setItem(NAME, JSON.stringify({ flow, text, at: given.length ? at : null }));
  } catch (error) {
    console.warn("No room to keep the message:", error.message);
  }
}
/** What was kept for `flow`, once: { text, files }, or null. */
export async function kept(flow) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(NAME) || "null");
    if (saved?.flow !== flow) return null;
    sessionStorage.removeItem(NAME);
    const found = saved.at ? await files((store) => store.get(saved.at)) : null;
    if (saved.at) await files((store) => store.delete(saved.at));
    return { text: saved.text ?? "", files: found ?? saved.files ?? [] }; // An older page kept the files there too.
  } catch {
    return null; // Something else was kept there, by another script.
  }
}
