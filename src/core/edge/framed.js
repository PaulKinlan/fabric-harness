/** Whether this page is the preview on the app's edit page. The agent and the menu are beside it then, and not in it too. */
export const inEditor = (() => {
  try {
    return parent !== window && parent.location.pathname === "/_fabric/edit";
  } catch {
    return false; // Another site's frame.
  }
})();
