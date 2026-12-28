// Brings a clone's main branch and the one on fabric.codes together, both ways: node scripts/sync.mjs [address of the site's repository]
// A GitHub Action runs it. Without SELVEDGE_GIT_PASSWORD it only takes in what the site has.
import { execFileSync, spawnSync } from "node:child_process";

const site = process.argv[2] ?? "https://fabric.codes/_fabric/git",
  password = process.env.SELVEDGE_GIT_PASSWORD;
const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim(),
  isIn = (one, other) => spawnSync("git", ["merge-base", "--is-ancestor", one, other]).status === 0;
/** Git gets the password from the environment, so that it is in no address, file or log. */
const pushToSite = (commit) =>
  execFileSync("git", ["-c", "credential.helper=", "-c", 'credential.helper=!f() { echo username=admin; echo "password=$SELVEDGE_GIT_PASSWORD"; }; f', "push", "-q", site, `${commit}:refs/heads/main`], { stdio: "inherit" });

git("fetch", "-q", site, "main");
const theirs = git("rev-parse", "FETCH_HEAD"),
  ours = git("rev-parse", "HEAD");
if (ours === theirs) console.log("Both are the same");
else if (isIn(ours, theirs)) {
  git("push", "-q", "origin", `${theirs}:refs/heads/main`);
  console.log(`Took in ${theirs} from the site`);
} else if (!password) console.log("This has commits that the site doesn't have. To send them, add a secret SELVEDGE_GIT_PASSWORD");
else if (isIn(theirs, ours)) {
  pushToSite(ours);
  console.log(`Sent ${ours} to the site`);
} else {
  const { status } = spawnSync("git", ["-c", "user.name=Selvedge", "-c", "user.email=agent@selvedge.invalid", "merge", "-q", "--no-edit", "-m", "Merge the site's changes", theirs], { stdio: "inherit" });
  if (status) {
    console.error("The two changed the same lines. Merge them by hand, and push to the site");
    process.exit(1);
  }
  const both = git("rev-parse", "HEAD");
  pushToSite(both); // First, because a push there is what goes live.
  git("push", "-q", "origin", `${both}:refs/heads/main`);
  console.log(`Merged both into ${both}`);
}
