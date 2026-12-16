import { activeTab, dispatch, uid } from "./state";
import { isWebUrl } from "./core/url";
import { mini, viewInstance } from "./mini";
import type { OpenedBy } from "./core/kinOpened";
import { canPlace } from "./core/ownership";
import { cover, owners, pages, visible } from "./pages";

const MAX_LINK = 8192;

/** The address a preview may open: a web address of at most 8192 characters, parsed; null for anything else. */
export function peekableLink(url: string): URL | null {
  if (!isWebUrl(url) || url.length > MAX_LINK) return null;
  try { return new URL(url); } catch { return null; }
}

/** `extra.openedBy` (Kin): the row in another app whose link this is; the reducer drops it on a private tab. */
export function peekLink(sourceId: string, url: string, profile?: string | null, extra?: { openedBy?: OpenedBy }) {
  const source = activeTab.peek();
  if (!source || source.id !== sourceId || source.agent) return;
  const link = peekableLink(url);
  if (!link) return;
  if (link.username || link.password) { mini.ui.toastError("Cannot preview a link containing credentials."); return; }
  const parentId = source.peek ? source.parentId : source.id;
  const open = { type: "open" as const, peek: true as const, id: uid("peek"), url: link.href, private: source.private,
    profile: profile === undefined ? source.profile : profile ?? undefined, parentId, after: parentId ?? undefined, now: Date.now(),
    ...(extra?.openedBy ? { openedBy: extra.openedBy } : {}) };
  if (source.peek) return dispatch({ type: "close", id: source.id }, open);
  return dispatch(open);
}

/**
 * A link another app sent with `peek` (the Agent's Shift-click): a preview over the page in front, only when that page is a
 * personal, non-private, live web page this view is showing and holding. Anything else returns false and opens nothing, so the
 * caller opens a normal tab. No message: the person asked for a link, not for a preview.
 */
export async function peekFromIntent(url: string, openedBy?: OpenedBy): Promise<boolean> {
  const link = peekableLink(url);
  if (!link || link.username || link.password) return false;
  const source = activeTab.peek();
  if (!source || source.agent || source.private || source.profile || source.snoozedUntil || !isWebUrl(source.url)) return false;
  if (!visible.peek() || cover.peek() || !pages.peek()[source.id]?.wvId) return false;
  if (!canPlace(owners.peek(), source.id, viewInstance(), Date.now())) return false;
  await peekLink(source.id, link.href, undefined, openedBy ? { openedBy } : undefined);
  const now = activeTab.peek();
  return !!now?.peek && now.url === link.href;
}
