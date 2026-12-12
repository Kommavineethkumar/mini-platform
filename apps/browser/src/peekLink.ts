import { activeTab, dispatch, uid } from "./state";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";

export function peekLink(sourceId: string, url: string, profile?: string | null) {
  const source = activeTab.peek();
  if (!source || source.id !== sourceId || source.agent || !isWebUrl(url) || url.length > 8192) return;
  let link: URL;
  try { link = new URL(url); } catch { return; }
  if (link.username || link.password) { mini.ui.toastError("Cannot preview a link containing credentials."); return; }
  const parentId = source.peek ? source.parentId : source.id;
  const open = { type: "open" as const, peek: true as const, id: uid("peek"), url: link.href, private: source.private,
    profile: profile === undefined ? source.profile : profile ?? undefined, parentId, after: parentId ?? undefined, now: Date.now() };
  if (source.peek) return dispatch({ type: "close", id: source.id }, open);
  return dispatch(open);
}
