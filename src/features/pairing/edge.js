// "Pair an agent" in the owner's menu, and before the agent in the page asks for a model account.
// People pair where they sign in, which is the main site for an app that has an address of its own.
const pairAt = ({ signIn, one, id }) => new URL(`/_fabric/pair${one ? "" : `?app=${id}`}`, new URL(signIn, location.href)).href;
/** The page for pairing. `wish` is what the agent is to do first, and `wait` tells it to hear requests from the chat. They go after the #, so that they aren't sent to the server. */
async function address({ state, api }, { wish = "", wait = false } = {}) {
  const more = new URLSearchParams();
  if (wish) more.set("wish", wish);
  if (wait) more.set("wait", "yes");
  if (!state.draft) return `${pairAt(state)}${more.size ? `#${more}` : ""}`;
  // A pairing belongs to an account, so a draft is saved in one first. The sign-in page keeps the wish and the wait after the #.
  const save = new URL((await api("claim", {})).url),
    hash = new URLSearchParams(save.hash.slice(1));
  save.searchParams.set("to", "pair");
  for (const [name, value] of more) hash.set(name, value);
  save.hash = `#${hash}`;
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
      hint: "Claude Code, Codex, or another agent on your computer",
      text: `An agent that you have, such as Claude Code or Codex, changes ${tools.state.id === "home" ? "the homepage" : "this app"} through Fabric. You get a prompt to paste into it.${tools.state.draft ? " This saves the app first, with a passkey." : ""}`,
      // The chat offered this, so the agent is told to hear what is sent from it, also when the app is saved on the way.
      address: async (wish) => address(tools, { wish, wait: true }),
      /** In a small window, so that the person stays here. A draft is saved first, and that leaves this page anyway. */
      async open() {
        if (tools.state.draft) return location.assign(await address(tools, { wait: true }));
        const at = `${pairAt(tools.state)}#wait=yes`;
        if (!open(at, "selvedge-pair", "popup,width=560,height=780")) location.assign(at);
      },
    }),
  },
];
