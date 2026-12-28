// The way to the inbox in the owner's menu, with how much waits there.
function inbox({ make }) {
  const link = make("a", { href: "/_fabric/inbox" }, "Messages and suggestions");
  fetch("/_fabric/inbox/waiting")
    .then((answer) => answer.json())
    .then((waiting) => waiting > 0 && (link.textContent += ` (${waiting})`))
    .catch(() => {}); // The link works without the number.
  return link;
}
export default [{ for: "owner", in: "links", place: 5, show: inbox }];
