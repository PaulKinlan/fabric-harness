// "Access & privacy" in the owner's menu on a single-app site.
export default [
  { for: "owner", in: "links", place: 15, show: ({ state, make }) => state.one && state.owned && make("a", { href: "/_fabric/access/admin" }, "Access & privacy") },
];
