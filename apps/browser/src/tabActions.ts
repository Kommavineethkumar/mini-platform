// Tab operations shared by the main view and the sidebar commands.
import { INTERNAL_SCHEME, isInternal } from "./core/url";
import { mini } from "./mini";
import { closePage, navigate, sleepTab } from "./pages";
import { dispatch, homeUrl, tabs, uid } from "./state";
import { occlude } from "./shell";
import { useEffect } from "preact/hooks";

export async function openTab(url: string, opts: { private?: boolean; after?: string; activate?: boolean; group?: string | null; parentId?: string | null } = {}) {
  const id = uid("t");
  await dispatch({ type: "open", id, url, private: !!opts.private, after: opts.after, group: opts.group, activate: opts.activate ?? true, now: Date.now(), parentId: opts.parentId });
  return id;
}

export const newTab = (opts: { private?: boolean } = {}) => openTab(INTERNAL_SCHEME + "newtab", { private: opts.private });
export const newHomeTab = () => openTab(homeUrl());

export async function activate(id: string) {
  await dispatch({ type: "activate", id, now: Date.now() });
}

export async function closeTab(id: string) {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (!t) return;
  await dispatch({ type: "close", id });
  await closePage(id);
}

export async function duplicateTab(id: string) {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (t) await openTab(t.url, { private: t.private, after: id, group: t.group });
}

export const pinTab = (id: string, pinned: boolean) => dispatch({ type: "pin", id, pinned });
export const sleepNow = (id: string) => sleepTab(id);
export const reopenOrNavigate = (id: string, url: string) => (isInternal(url) ? dispatch({ type: "update", id, patch: { url } }) : navigate(id, url));

/** While `open`, the shell shows snapshots in place of the native pages so this view's popups can be seen over them. */
export function useOcclusion(open: boolean, reason: string) {
  useEffect(() => {
    if (!open) return;
    return occlude(reason);
  }, [open]);
}

/** Copy text; falls back to a hidden textarea when the Clipboard API is blocked in the sandbox. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.cssText = "position:fixed;opacity:0;left:-999px";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}

void mini;
