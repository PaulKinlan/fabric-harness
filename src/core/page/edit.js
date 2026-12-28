// The app's files, to read. The agent changes them.
const response = await fetch("/_fabric/api/files"),
  files = response.ok ? await response.json() : (await (await fetch("/_fabric/source")).json()).files;
for (const [path, text] of Object.entries(files)) {
  const box = document.createElement("details");
  box.append(Object.assign(document.createElement("summary"), { textContent: path }), Object.assign(document.createElement("pre"), { textContent: text }));
  document.querySelector("#files").append(box);
}
