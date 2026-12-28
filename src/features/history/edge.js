// The way to the versions and the repository, in the menu. A draft of someone else's shows neither.
export default [
  { home: true, for: "both", in: "links", place: 4, show: ({ state, make }) => (state.owner || !state.draft) && make("a", { href: "/_fabric/history" }, "History and git") },
];
