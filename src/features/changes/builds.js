// What Cloudflare's builds do with a branch. A build runs the branch's own scripts, with a token, so a change that nobody approved must
// not get the one that deploys. This only reads.
import { Refused } from "../../core/core.js";

/** Why nothing can be pushed to a branch now, or null. Builds of branches have to be off, or have the one token that someone checked
 * can't deploy, BUILDS_TEST_TOKEN. Cloudflare doesn't tell what a token may do, and those that it makes for builds can deploy. */
export async function whyNoBranch({ BUILDS_API = "https://api.cloudflare.com/client/v4", BUILDS_ACCOUNT, BUILDS_TOKEN, BUILDS_WORKER, BUILDS_TEST_TOKEN }) {
  if (!BUILDS_ACCOUNT || !BUILDS_TOKEN || !BUILDS_WORKER) return "The site can't see its settings in Cloudflare yet. An admin finds the steps at /admin/changes";
  const response = await fetch(`${BUILDS_API}/accounts/${BUILDS_ACCOUNT}/builds/workers/${BUILDS_WORKER}`, { headers: { authorization: `Bearer ${BUILDS_TOKEN}` }, signal: AbortSignal.timeout(15_000) }),
    { success, result, errors } = await response.json().catch(() => ({}));
  if (!response.ok || !success) throw new Refused(502, `Cloudflare's builds didn't answer (${response.status}). ${errors?.[0]?.message ?? ""}`.trim());
  if (result.previews_enabled === false) return null;
  const token = result.previews_base_config?.build_token_uuid;
  if (token && token === BUILDS_TEST_TOKEN && token !== result.production_settings?.build_token_uuid) return null;
  return "“Builds for Preview branches” is on in Cloudflare, and a build there could put a change live that nobody approved. Turn it off";
}
