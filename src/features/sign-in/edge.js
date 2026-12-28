// Signing in, and saving a draft, in the menu.
export default [
  { for: "visitor", in: "links", place: 20, show: ({ state, make }) => !state.user && make("a", { href: state.signIn }, "Sign in") },
  {
    for: "owner",
    in: "buttons",
    place: 10,
    show: ({ state, make, doing, api }) => state.draft && make("button", { type: "button", class: "primary", click: doing(async () => location.assign((await api("claim", {})).url)) }, "Save and share"),
  },
];
