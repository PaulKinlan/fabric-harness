// Until a site with one app has an owner, its menu says how to become that.
export default [
  { for: "visitor", in: "top", place: 10, show: ({ state, make }) => state.one && !state.owned && make("p", {}, "Nobody owns this app yet. ", make("a", { href: `${state.signIn}?setup` }, "Make it yours")) },
];
