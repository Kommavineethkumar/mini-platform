// Open a link from the shell (palette rows and quicklinks, bookmarks, history, the Journal, Lasso): a web link in the
// Browser app when it is installed, otherwise with the system (window.open, which the desktop host hands to the default
// browser); a Mini deep link (`mini://open?app=…&view=…`, openLink.ts) in the app and view it names.
import type { Context } from "@mini/types";
import { activeContext, appById, contexts, firstRun, launchable, openCore, openView, refreshContexts, switchContext, toast, type OpenRequest } from "./store";
import { surfaceAppFor } from "./layoutModeModel";
import { safeUrl } from "./quicklinks";
import { LINK_NOT_YOURS, itemLinkContext, linkContext, looksLikeMiniLink, parseOpenLink, placeParams, type LinkOrigin, type LinkPlace } from "./openLink";
import { arrivedInvite, looksLikeJoinLink, parseJoinLink } from "./joinLink";
import { openForms } from "./madeFormsOpen";
import { openShared } from "./sharedItems";
import { parseItemLink } from "@mini/types/itemLink";
import { formOfKey } from "@mini/types/requestForm";

/** An invite goes where it can be used: to setup while that is still open (it takes `arrivedInvite` itself), else to the form in Settings. */
function openInvite(invite: string): void {
  arrivedInvite.value = invite;
  if (!firstRun.peek()) openCore("settings", "accounts", { section: "accounts", join: "invite", n: Date.now() });
}

/**
 * Follow a Mini deep link: open (or focus) the view it names and hand it the link's params. A link Mini cannot use
 * opens nothing and says why. A link that names no workspace opens in the one the person is in. One that names a
 * workspace opens there (the store switches to it first, as for any `openView` with a context), and only when the
 * person is in that workspace; a link a teammate's Mini wrote opens in the person's own copy of it. False when the link was refused as read; a link for a workspace is answered once the
 * person's workspaces are known. `from` says how the text reached the shell: a link the operating system handed over
 * (`outside`) opens only a view that opted in, one the person pasted or picked in Mini (`inside`, the default) any view. A
 * link to a shared item opens it the way a teammate's item always opens (`openShared`): the app gets the key and nothing else.
 */
export function openLink(text: string, from: LinkOrigin = "inside"): boolean {
  if (looksLikeJoinLink(text)) {
    const invite = parseJoinLink(text);
    if (invite) openInvite(invite); else toast("That invite link is not complete. Copy it again from the message you were sent.", { icon: "warn" });
    return invite !== null;
  }
  // A request form of an app made in Builder is filled in by itself, also by somebody who does not have the app.
  const form = from === "inside" ? parseItemLink(text) : null;
  if (form?.workspace && formOfKey(form.key) && form.app !== "core" && !form.app.startsWith("dev.mini.")) {
    const at = activeContext.peek();
    if (at?.workspace?.endsWith(`/${form.workspace}`) && openForms({ app: form.app, form: form.key })) return true;
    void openAt({ workspace: form.workspace }, itemLinkContext, (context) => { void switchContext(context).then(() => { openForms({ app: form.app, form: form.key }); }); });
    return true;
  }
  const link = parseOpenLink(text, appById.value, from);
  if (!link.ok) { toast(link.reason, { icon: "warn" }); return false; }
  if (link.item !== undefined) {
    const { appId, item, viewId } = link;
    if (link.place) void openAt(link.place, itemLinkContext, (context) => { openShared(appId, item, viewId, context); });
    else openShared(appId, item, viewId);
    return true;
  }
  const req: OpenRequest = { appId: link.appId, viewId: link.viewId, ...(Object.keys(link.params).length ? { params: link.params } : {}) };
  if (link.place) void openAt(link.place, linkContext, (context) => { openView({ ...req, params: placeParams(link.appId, link.params, context), context }); }); else openView(req);
  return true;
}

let placeSeq = 0;
/** Open in the workspace a link names when it is one of the person's (their list is fetched once if it does not show it). */
async function openAt(place: LinkPlace, find: typeof linkContext, open: (context: Context) => void): Promise<void> {
  const my = ++placeSeq;
  let target = find(contexts.value, activeContext.peek(), place);
  if (!target) {
    await refreshContexts().catch(() => {});
    if (my !== placeSeq) return; // a later link won
    target = find(contexts.value, activeContext.peek(), place);
  }
  if (!target) { toast(LINK_NOT_YOURS, { icon: "warn" }); return; }
  open(target);
}

/**
 * The row a link is opened from, for Kin (round two hundred and twenty-five): its app's id and its own sidebar id. It goes
 * only to the app `openUrl` was asked for (Mini's own Browser), as view params stamped the way the shell stamps an app's own
 * hand-off (`kinFrom: { id, appId }`), so the new tab reads "Opened from" that row. Ids only.
 */
export interface OpenedFrom { appId: string; id: string }

export function openUrl(url: string, appId?: string, from?: OpenedFrom): boolean {
  if (looksLikeMiniLink(url)) return openLink(url);
  if (!safeUrl(url)) { toast("Mini only opens web and mail links from here.", { icon: "warn" }); return false; }
  const own = appId ? appById.value.get(appId) : undefined;
  const browser = own?.enabled ? own : surfaceAppFor("browser", launchable.value);
  if (browser && /^https?:/i.test(url)) {
    const kin = from && browser === own ? { kinFrom: { id: from.id, appId: from.appId } } : {};
    openView({ appId: browser.id, params: { url, ...kin } });
    return true;
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}
