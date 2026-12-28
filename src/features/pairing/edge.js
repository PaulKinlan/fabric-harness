// "Pair an agent" in the owner's menu, and before the agent in the page asks for a model account.
// People pair where they sign in, which is the main site for an app that has an address of its own.
const pairAt = ({ signIn, one, id }) => new URL(`/_fabric/pair${one ? "" : `?app=${id}`}`, new URL(signIn, location.href)).href;
/** The page for pairing. `wish` is what the agent is to do first. It goes after the #, so that it isn't sent to the server. */
async function address({ state, api }, wish) {
  const more = wish ? `${new URLSearchParams({ wish })}` : "";
  if (!state.draft) return `${pairAt(state)}${more && `#${more}`}`;
  // A pairing belongs to an account, so a draft is saved in one first.
  const save = new URL((await api("claim", {})).url);
  save.searchParams.set("to", "pair");
  if (more) save.hash += `&${more}`;
  return save.href;
}

export default [
  {
    home: true,
    for: "owner",
    in: "links",
    place: 38,
    show: (tools) => (tools.state.draft ? tools.link("Pair an agent", async () => location.assign(await address(tools))) : tools.make("a", { href: pairAt(tools.state) }, "Pair an agent")),
  },
  {
    home: true,
    for: "owner",
    instead: (tools) => ({
      label: "Pair my own agent",
      text: `Pair an agent that you have, such as Claude Code or Codex. You get a prompt for it, and it changes ${tools.state.id === "home" ? "the homepage" : "this app"} through Fabric.${tools.state.draft ? " This saves the app first, with a passkey." : ""}`,
      address: (wish) => address(tools, wish),
      /** In a small window, so that the person stays here. A draft is saved first, and that leaves this page anyway. */
      async open() {
        if (tools.state.draft) return location.assign(await address(tools));
        const at = `${pairAt(tools.state)}#wait=yes`;
        if (!open(at, "selvedge-pair", "popup,width=560,height=780")) location.assign(at);
      },
    }),
  },
];
