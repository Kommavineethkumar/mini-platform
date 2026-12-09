// Reel's Themes stop (Labs: `labs.reel`): roll the word to Themes and Mini tries each theme on as you move through the cards.
// Moving the selection repaints the window in that theme's colours; Return keeps it; Escape, closing the bar or rolling away
// puts back the one in use. Pure helpers: which themes are listed for what was typed, what a card shows, and what is painted
// while one is tried on. Nothing here writes a setting.
import type { GalleryEntry } from "../../pages/themes/themesModel";
import type { PackMode, ThemePack } from "../../state/themePack";
import { startWipe, WIPE_AUTO_SWEEP_MS, wipeRunning, type WipeEnv } from "../../state/themeWipe";

export interface ThemeRow {
  /** The pack's id; null is Mini's own look. */
  id: string | null;
  name: string;
  idea: string;
  /** Where the theme comes from, shown over the card where an app's name goes on other stops. */
  owner: string;
  /** It is the one in use now. */
  inUse: boolean;
}

const OWNERS = { mini: "Mini's own", builtin: "Ships with Mini", installed: "Installed", own: "Yours" } as const;

/**
 * The themes a query finds, in the gallery's order (Mini first). Nothing typed lists them all; otherwise every word must be in
 * the name or the sentence about it.
 */
export function themeRows(list: readonly GalleryEntry[], q: string, o: { inUse: string | null; builtin: ReadonlySet<string>; own: ReadonlySet<string> }): ThemeRow[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list
    .filter((e) => words.every((w) => `${e.name} ${e.idea}`.toLowerCase().includes(w)))
    .map((e) => ({
      id: e.id,
      name: e.name,
      idea: e.idea,
      owner: e.id === null ? OWNERS.mini : o.own.has(e.id) ? OWNERS.own : o.builtin.has(e.id) ? OWNERS.builtin : OWNERS.installed,
      inUse: e.id === o.inUse,
    }));
}

/** A card's swatch: the theme's ground, raised surface, text and accent in the mode in use. Null for Mini's own (drawn by the kit). */
export function themeSwatch(pack: ThemePack | null, mode: PackMode): string[] | null {
  if (!pack) return null;
  const p = mode === "dark" ? pack.dark : pack.light;
  return [p.ground, p.raised, p.ink, p.accent ?? p.ink2];
}

export type TryOn = { kind: "paint"; pack: ThemePack | null } | { kind: "skip" };

/**
 * What is painted while `tried` is selected and `active` is in use. Only the colours are tried on: the window keeps the frame it
 * is drawn in now (its shape, options and stylesheet), because the frame is drawn by the shell and changes only when a theme is
 * kept. Mini's own look can be tried on only from Mini's own frame (it has no colours to lay over another frame), so there it
 * is skipped and the card says to press Return.
 */
export function tryOn(tried: ThemePack | null, active: ThemePack | null): TryOn {
  if (tried === null) return active === null || active.frame === "classic" ? { kind: "paint", pack: null } : { kind: "skip" };
  if (!active) return { kind: "paint", pack: { ...tried, frame: "classic", options: {}, style: "", layout: {} } };
  return { kind: "paint", pack: { ...tried, frame: active.frame, options: active.options, style: "", layout: active.layout } };
}

/** What the pill says on the Themes stop. */
export function themePillText(row: Pick<ThemeRow, "name" | "inUse"> | null, skipped: boolean): string {
  if (!row) return "No theme matches";
  if (row.inUse) return `${row.name} is in use`;
  if (skipped) return `↵ to switch to ${row.name}`;
  return `Trying ${row.name} · ↵ keep · esc put back`;
}

/** Paint through a view transition where the browser has one and motion is not reduced, so the window cross-fades. */
export function paintSmoothly(paint: () => void, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  const d = doc as (Document & { startViewTransition?: (cb: () => void) => unknown }) | undefined;
  const root = d?.documentElement;
  const pref = root?.getAttribute("data-motion");
  const systemReduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const reduced = pref === "reduced" || (pref !== "full" && systemReduced);
  if (d && typeof d.startViewTransition === "function" && !reduced) {
    try { d.startViewTransition(paint); return; } catch { /* fall through and paint at once */ }
  }
  paint();
}

/** What keeping a theme does to the window: put back the one in use, paint the kept one whole, and save it. */
export interface KeepSteps {
  paintOld(): void;
  paintNew(): void;
  /** Save the kept theme; false when Mini could not use it. */
  save(): boolean;
}

/**
 * Keep a theme from the Themes stop. With the Theme wipe lab on, the window first goes back to the theme in use, then the
 * wipe's line sweeps across it and the kept theme comes in behind the line whole (its frame and layout too, not only the
 * colours that were tried on); it is saved when the line reaches the far edge. Without the lab, or while another sweep is
 * on screen, it is saved at once. Resolves to whether Mini could use it.
 */
export function keepThemeSteps(k: KeepSteps, o: { wipe: boolean; env?: WipeEnv }): Promise<boolean> {
  if (!o.wipe || wipeRunning()) return Promise.resolve(k.save());
  let ok = true;
  k.paintOld();
  const w = startWipe({ apply: k.paintNew, revert: k.paintOld, commit: () => { ok = k.save(); }, duration: WIPE_AUTO_SWEEP_MS }, o.env);
  if (!w) return Promise.resolve(k.save());
  return w.done.then(() => ok);
}
