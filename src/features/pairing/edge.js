// "Pair an agent" in the owner's menu. People pair where they sign in, which is the main site for an app that has an address of its own.
const pairAt = ({ signIn, one, id }) => new URL(`/_fabric/pair${one ? "" : `?app=${id}`}`, new URL(signIn, location.href)).href;

export default [{ for: "owner", in: "links", place: 55, show: ({ state, make }) => !state.draft && make("a", { href: pairAt(state) }, "Pair an agent") }];
