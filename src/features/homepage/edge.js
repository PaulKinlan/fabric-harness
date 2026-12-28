// What an admin reads in the homepage's menu.
export default [{ home: true, for: "owner", in: "top", place: 5, show: ({ state, make }) => state.id === "home" && make("p", { class: "faint" }, "This is the site's homepage. What you change here goes live for everyone.") }];
