// Whether another Browser view is alive that has not said so lately. The hint `KV.focus` is only written by a view the person can
// see, so a view behind another app, or in a window out of sight, looks gone after some seconds. Its page does not: the host lists
// every page this app has open, in every view, and none of an earlier session, and the owners map says which view holds each.
import { storedOwners } from "./handoffClaim";
import { viewInstance } from "./mini";
import { wv } from "./webview";

/** A host that does not answer in this time is taken not to know. */
const ANSWER_MS = 2000;

export async function otherViewHoldsPage(): Promise<boolean> {
  const look = async () => {
    const open = new Set((await wv.list())?.webviews?.map((w) => w.id));
    if (!open.size) return false;
    const me = viewInstance();
    return Object.values(await storedOwners()).some((o) => !!o?.wvId && o.instance !== me && open.has(o.wvId));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([look(), new Promise<false>((r) => { timer = setTimeout(() => r(false), ANSWER_MS); })]);
  } catch { return false; } finally { clearTimeout(timer); }
}
