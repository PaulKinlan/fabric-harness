/** make("p", { class: "faint" }, "text", child). A function is a listener. Text is never read as HTML. */
export function make(name, given = {}, ...inside) {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(given)) {
    if (typeof value === "function") element.addEventListener(key, value);
    else if (value === true) element.setAttribute(key, "");
    else if (value !== false && value != null) element.setAttribute(key, value);
  }
  element.append(...inside.flat(3).filter((one) => one != null && one !== false));
  return element;
}

/** Asks one thing, in `root`. Gives the value of the button whose `act` went well, or null. */
export function ask(root, { title, text, code, field, buttons = [], note }) {
  return new Promise((done) => {
    const problem = make("p", { class: "warn", role: "alert" }),
      all = buttons.map(({ label, value, primary, act = () => true }) =>
        make("button", { type: "button", class: primary && "primary", click: () => press(value, act) }, label),
      );
    problem.hidden = true;
    async function press(value, act) {
      problem.hidden = true;
      for (const one of all) one.disabled = true;
      try {
        if (await act()) return finish(value);
      } catch (error) {
        problem.textContent = error.message;
        problem.hidden = false;
      }
      for (const one of all) one.disabled = false;
    }
    const box = make(
      "dialog",
      { "aria-label": title, cancel: () => finish(null) },
      make("h2", {}, title),
      text && make("p", {}, text),
      code && make("code", {}, code),
      field,
      problem,
      make("div", { class: "row" }, all, make("button", { type: "button", click: () => finish(null) }, buttons.length ? "Cancel" : "Close")),
      note && make("p", { class: "faint note" }, note),
    );
    let over = false;
    function finish(value) {
      if (over) return;
      over = true;
      box.close();
      box.remove();
      done(value);
    }
    root.append(box);
    box.showModal();
  });
}
