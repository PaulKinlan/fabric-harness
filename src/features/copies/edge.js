// "Make my own copy" in a visitor's menu.
async function fork() {
  const response = await fetch("/_fabric/fork", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
    answer = await response.json().catch(() => ({})),
    { enter, error, signIn, requestAccess } = answer;
  if (signIn) return location.assign(signIn);
  if (requestAccess) return location.assign(requestAccess);
  if (!response.ok) throw new Error(error ?? `The server answered ${response.status}`);
  if (error) throw new Error(error);
  location.assign(enter);
}
// A site with one app has no room for a copy, and may say where there is.
const wayTo = (state) => (state.one ? state.copyAt && (() => location.assign(state.copyAt)) : fork);

export default [
  {
    for: "visitor",
    in: "top",
    place: 20,
    show: ({ state, make }) => wayTo(state) && make("p", { class: "faint" }, "To change this app, make a copy of your own. Then pair an agent of yours with it, such as Claude Code, or connect a model account. This one stays as it is."),
  },
  { for: "visitor", in: "buttons", place: 10, show: ({ state, make, doing }) => wayTo(state) && make("button", { type: "button", class: "primary", click: doing(wayTo(state)) }, "Make my own copy") },
];
