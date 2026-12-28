// What a build could do to the live site with what Cloudflare gave it. This only asks, and changes nothing.
import { spawnSync } from "node:child_process";

/** Gives what it could do, in words. A question without a clear no counts as a yes. */
export async function powers({ env, root, api = "https://api.cloudflare.com/client/v4" }) {
  const found = [],
    token = env.CLOUDFLARE_API_TOKEN;
  if (token) {
    const ask = async (path, body) => {
      const response = await fetch(`${api}${path}`, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, signal: AbortSignal.timeout(20_000) });
      return { status: response.status, ...(await response.json().catch(() => ({}))) };
    };
    try {
      const accounts = env.CLOUDFLARE_ACCOUNT_ID ? [env.CLOUDFLARE_ACCOUNT_ID] : ((await ask("/accounts")).result ?? []).map((one) => one.id);
      if (!accounts.length) found.push("it isn't known which account its token is for");
      // Who can deploy a Worker can list them too.
      for (const id of accounts) {
        const { status } = await ask(`/accounts/${id}/workers/scripts`);
        if (status !== 401 && status !== 403) found.push(status === 200 ? "its token can do more than read builds" : `Cloudflare answered ${status} about its token`);
        // Who can make tokens for the repositories can make one that pushes to main. There is no repository with this name, so none is made.
        const made = await ask(`/accounts/${id}/artifacts/namespaces/selvedge/tokens`, { repo: "no-such-repository", scope: "read", ttl: 60 });
        if (made.status !== 401 && made.status !== 403) found.push(`its token may be able to make one that pushes to main (${made.status})`);
      }
    } catch (error) {
      found.push(`Cloudflare didn't answer about its token (${error.message})`);
    }
  }
  // With --dry-run, git asks for the right to push and sends nothing.
  const { status, stderr, error } = spawnSync("git", ["push", "--dry-run", "--force", "origin", "HEAD:refs/heads/main"], { cwd: root, encoding: "utf8", timeout: 60_000, env: { ...env, GIT_TERMINAL_PROMPT: "0" } });
  if (status === 0) found.push("its clone can push to main");
  else if (error || !/\b(401|403)\b|denied|authenticat|authoriz|could not read Username|not permitted|read[- ]only/i.test(stderr)) found.push(`git didn't say whether it can push to main (${(error?.message ?? stderr).trim().split("\n").at(-1).replace(/\/\/[^@/\s]*@/g, "//")})`);
  return found;
}
