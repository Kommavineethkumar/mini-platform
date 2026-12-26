// Posts a week's summary as an update of the project, the way a release snapshot is posted. An answer that never came may still
// have posted it, so the updates are read before anything is said, and before it is sent again.
import { authorId } from "./checkinBody";
import { bare, explain, type Context, type Health, type Update } from "./core";
import { savedHistory, updates, type Client } from "./service";

export interface SummaryPost { title: string; body: string; health: Health }
/** `unsure`: it may be there. Send the very same next time, with `check`. */
export type Posted = { update: Update } | { why: string; unsure: boolean };

/** Answers that say it was turned down. After any other failure it may have been posted all the same. */
const REFUSED = new Set(["conflict", "not_found", "invalid_input", "forbidden", "unauthenticated", "request_denied", "request_expired", "capability_not_granted", "capability_not_declared", "secret_detected"]);
/** Clocks of two computers differ a little. */
const SKEW_MS = 60_000;
export const BODY_MAX = 10_000;

/** `since`: when it was first tried. */
export async function postSummary(client: Client, ctx: Context, me: string | null, post: SummaryPost, since: number, check: boolean): Promise<Posted> {
  const body = post.body.trim(), length = [...body].length;
  if (length > BODY_MAX) return { why: `This summary has ${length.toLocaleString()} characters, and a project update takes ${BODY_MAX.toLocaleString()}. Shorten it, then post it again. Nothing was posted.`, unsure: false };
  const arrived = async () => (await updates(client, ctx)).find(u => u.body === body && u.title === post.title && (!me || authorId(u) === me) && u.createdAt >= since - SKEW_MS);
  const unsure = "The Portal did not confirm this, so it may not have been posted. Your words are still here. Try again: it is not posted twice.";
  if (check) {
    try { const update = await arrived(); if (update) return { update }; }
    catch { return { why: unsure, unsure: true }; }
  }
  try {
    const { update } = await client.request<{ update: Update }>("POST", `projects/${encodeURIComponent(bare(ctx.project))}/updates`, { health: post.health, title: post.title, body, syncProjectHealth: false });
    savedHistory([update], "The Portal gave no proper answer.");
    return { update };
  } catch (e) {
    if (REFUSED.has(String((e as { code?: unknown } | null)?.code))) return { why: `Nothing was posted. ${explain(e)}`, unsure: false };
    try { const update = await arrived(); if (update) return { update }; } catch { /* still not known */ }
    return { why: unsure, unsure: true };
  }
}
