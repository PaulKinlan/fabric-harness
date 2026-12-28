// Moving the app to a site of its own, in the menu, and bringing one there.
async function moveOut({ state, api, ask }) {
  const { code } = await api("move-code", {}),
    page = `${new URL("/move", state.signIn)}#${new URLSearchParams({ code })}`; // On the main site, where people sign in.
  await ask({
    title: "Move to your own Cloudflare",
    text: "This makes a site for this one app in your own Cloudflare account, with its code, its history, the data that everyone shares and your own. You need the Workers Paid plan. The app here stays as it is. Use Cloudflare's deploy button in the browser, or these commands with Node 22:",
    code: `git clone ${location.origin}/_fabric/git my-app\ncd my-app\nnpm install\nnpm run deploy -- --bring '${code}'`,
    buttons: [{ label: "Use the button", primary: true, act: () => (location.assign(page), true) }],
    note: "Both ways have a code that hands over the app's data. It works once, for 24 hours, so keep it to yourself.",
  });
}
async function bringHere({ api, ask, make }) {
  const input = make("input", { id: "move-code", type: "text", autocomplete: "off" });
  const done = await ask({
    title: "Bring an app here",
    text: "In the app that you want to bring, open the menu and choose “Move to your own Cloudflare”. Paste the code from there. The app takes the place of this one.",
    field: make("p", {}, make("label", { for: "move-code" }, "Move code"), input),
    buttons: [{ label: "Bring it here", value: true, primary: true, act: async () => (await api("bring", { code: input.value.trim() }), true) }],
  });
  if (done) location.assign("/");
}

export default [
  { for: "owner", in: "links", place: 60, show: (tools) => !tools.state.draft && !tools.state.one && tools.link("Move to your own Cloudflare", () => moveOut(tools)) },
  { for: "owner", in: "links", place: 70, show: (tools) => tools.state.one && tools.steps.length === 1 && tools.link("Bring an app here", () => bringHere(tools)) },
];
