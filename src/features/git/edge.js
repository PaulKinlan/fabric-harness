// "Use git" in the menu: the address of the app's repository, with a password.
async function gitAddress({ api, ask, state }) {
  const go = async () => {
    const { key, url } = await api("git-key", {});
    const at = new URL(url);
    at.username = "owner";
    at.password = key;
    await ask({
      title: "The app's repository",
      text: "Push to main and it goes live, as long as the app still starts. This address holds a password, so keep it to yourself.",
      code: `git clone ${at.href}`,
    });
    return true;
  };
  if (!state.git) return go();
  await ask({ title: "Make a new git password?", text: "The old one stops working.", buttons: [{ label: "Make a new one", primary: true, act: go }] });
}

export default [{ for: "owner", in: "links", place: 50, show: (tools) => !tools.state.draft && tools.link("Use git", () => gitAddress(tools)) }];
