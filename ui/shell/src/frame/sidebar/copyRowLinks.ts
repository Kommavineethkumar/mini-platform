// "Copy N links": the row menu's way to copy the addresses of the Browser tabs the person picked (Cmd- or Ctrl-click, see
// state/makeStack.ts). Only tabs a stack may take can be picked, and the list is read again when the menu item is used, so a tab
// that turned private, agent-owned, pinned or grouped, or was closed, since it was picked is left out. Addresses are written as
// `URL.href`, so no control character in a published address can add a line. The label, the toast and the text all come from
// `pickedLinks`, so the counts cannot disagree. Nothing is sent to an app and no address is logged.
import { announce } from "../../state/announce";
import { canStack, clearPicked, inOrder, pickedRows } from "../../state/makeStack";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";

/** The address a row copies as: its http(s) address, normalised. Null for a row that cannot be copied or has no such address. */
function linkOf(e: SbEntry): string | null {
  if (!canStack(e) || !e.url) return null;
  try {
    const u = new URL(e.url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch { return null; }
}

/** The picked tabs' addresses, in the sidebar's order, each once. */
function pickedLinks(list: readonly SbEntry[], picked: ReadonlySet<string>): string[] {
  const links = new Set<string>();
  for (const e of inOrder(list)) {
    const link = picked.has(keyOf(e)) ? linkOf(e) : null;
    if (link) links.add(link);
  }
  return [...links];
}

/** What the row's menu offers: "Copy 3 links" when the row is a copyable one of two or more picked tabs. Null otherwise. */
export function copyLinksLabel(e: SbEntry, list: readonly SbEntry[], picked: ReadonlySet<string>): string | null {
  if (!canStack(e) || !picked.has(keyOf(e))) return null;
  const n = pickedLinks(list, picked).length;
  return n >= 2 ? `Copy ${n} links` : null;
}

const failed = () => {
  const words = "Mini could not copy those links. Try again.";
  announce(words);
  toast(words, { icon: "warn" });
};

/** Copy the picked addresses, one per line. On success the picks let go; on a refusal they stay. Resolves whether it copied. */
export async function copyPickedLinks(list: readonly SbEntry[], picked: ReadonlySet<string>): Promise<boolean> {
  const links = pickedLinks(list, picked);
  if (links.length < 2) return false;
  try {
    await navigator.clipboard.writeText(links.join("\n"));
  } catch { failed(); return false; }
  const words = `Copied ${links.length} links.`;
  // A delayed clipboard reply owns only the selection it was asked to copy.
  if (pickedRows.peek() === picked) clearPicked();
  announce(words);
  toast(words, { icon: "copy" });
  return true;
}
