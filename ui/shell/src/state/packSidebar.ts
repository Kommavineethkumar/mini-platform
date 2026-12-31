// What a theme pack did to the sidebar, and the way back. A pack that is chosen may put the sidebar somewhere once (state/packLayout.ts),
// and taking the pack off leaves it there, since it is a setting like any other. A person who only tried a theme is then left with a
// sidebar they did not choose: a notice says so and offers to put it back. One that the person changed meanwhile is theirs, and nothing
// is said. Kept on this device, so it also works for a pack that was chosen before a restart.
// Leaf module: the caller passes the way to read and set the sidebar, and the notice (state/themeWipeShell.ts passes the shell's).
import { PACK_SIDEBARS, packById, type PackSidebar } from "./themePack";

export const PACK_SIDEBAR_LS = "mini.themePack.sidebar";
interface Moved { /** How it was before the first pack that moved it. */ was: PackSidebar; /** How that pack, or the one after it, has it. */ set: PackSidebar; /** The pack's name. */ by: string }
export interface SidebarHooks { now(): PackSidebar; put(mode: PackSidebar): void; tell(text: string, putBack: () => void): void }

const isMode = (v: unknown): v is PackSidebar => (PACK_SIDEBARS as readonly unknown[]).includes(v);
function read(): Moved | null {
  try {
    const v = JSON.parse(localStorage.getItem(PACK_SIDEBAR_LS) ?? "null") as Partial<Moved> | null;
    return v && isMode(v.was) && isMode(v.set) && typeof v.by === "string" ? { was: v.was, set: v.set, by: v.by } : null;
  } catch { return null; }
}
function write(m: Moved | null): void {
  try { if (m) localStorage.setItem(PACK_SIDEBAR_LS, JSON.stringify(m)); else localStorage.removeItem(PACK_SIDEBAR_LS); } catch { /* private mode: there is no way back then, as before */ }
}

/** A pack, or Mini's own look (null), is about to be chosen: called before its layout is applied. */
export function notePackSidebar(id: string | null, h: SidebarHooks): void {
  const now = h.now(), kept = read(), pack = packById(id);
  const mine = kept && kept.set === now ? kept : null;
  const was = mine ? mine.was : now, set = pack?.layout.sidebar;
  if (pack && set) { write(set === was ? null : { was, set, by: pack.name }); return; }
  write(null);
  if (!mine || was === now) return;
  h.tell(`The sidebar stays as ${mine.by} had it.`, () => { if (h.now() === now) h.put(was); });
}
