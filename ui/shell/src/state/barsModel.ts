// How the sidebar and the top bar sit (docs/design/bar-layouts.md): the arrangements, the ones a person keeps under a name, and the one
// remembered for each size of window. Pure: no signals, no DOM. state/bars.ts applies them.
import { SIDEBAR_MAX, SIDEBAR_MIN } from "./sidebarDetents";

export type SideBar = "full" | "rail" | "hidden";
export type TopBar = "full" | "slim" | "hidden";
export interface BarSet { side: SideBar; top: TopBar; /** The sidebar's width in px while it is full. */ width: number }
export interface KeptBars extends BarSet { id: string; name: string }

export const SIDE_WORDS: Record<SideBar, string> = { full: "Full", rail: "Icons", hidden: "Hidden" };
export const TOP_WORDS: Record<TopBar, string> = { full: "Full", slim: "Slim", hidden: "Hidden" };

export interface BarPreset { id: string; name: string; does: string; side: SideBar; top: TopBar }
export const BAR_PRESETS: readonly BarPreset[] = [
  { id: "both", name: "Both bars", does: "The sidebar and the top bar in full", side: "full", top: "full" },
  { id: "slim", name: "Slim", does: "Icons at the side, and a low top bar", side: "rail", top: "slim" },
  { id: "side", name: "Sidebar only", does: "The top bar comes when you reach for it", side: "full", top: "hidden" },
  { id: "top", name: "Top bar only", does: "The sidebar comes when you reach for it", side: "hidden", top: "full" },
  { id: "edges", name: "Tucked away", does: "Both wait at the edges of the window", side: "hidden", top: "hidden" },
];

/** Windows of about one width share what is remembered. The steps are where the sidebar folds, and where a laptop's screen ends. */
export type WindowSize = "small" | "medium" | "large";
export const sizeOf = (w: number): WindowSize => (w < 1100 ? "small" : w < 1680 ? "medium" : "large");
export const SIZE_WORDS: Record<WindowSize, string> = { small: "narrow windows", medium: "windows of this width", large: "wide windows" };

/** The same picture. A width only counts while the sidebar is full, and a few px are the same width. */
export const sameBars = (a: BarSet, b: BarSet): boolean => a.side === b.side && a.top === b.top && (a.side !== "full" || Math.abs(a.width - b.width) < 3);
/** The arrangement without its width: which of Mini's own it is. */
export const presetOf = (s: Pick<BarSet, "side" | "top">): BarPreset | undefined => BAR_PRESETS.find((p) => p.side === s.side && p.top === s.top);

/** What a window can show of an arrangement: too narrow for the whole sidebar, it hides. */
export const fitSide = (side: SideBar, w: number): SideBar => (w < 800 ? "hidden" : w < 1100 && side === "full" ? "hidden" : side);
export const sideFits = (side: SideBar, w: number): boolean => fitSide(side, w) === side;

/** In words: "Sidebar in full, top bar hidden". */
export function barWords(s: Pick<BarSet, "side" | "top">): string {
  const side = s.side === "full" ? "Sidebar in full" : s.side === "rail" ? "Sidebar as icons" : "Sidebar hidden";
  return `${side}, top bar ${s.top === "full" ? "in full" : s.top}`;
}

export const KEPT_MAX = 12;
export const NAME_MAX = 40;
export const cleanName = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
/** Why a name cannot be used, or null. */
export function nameTrouble(name: string, kept: readonly KeptBars[], self?: string): string | null {
  const n = cleanName(name).toLowerCase();
  if (!n) return "Give it a name.";
  return kept.some((k) => k.id !== self && k.name.toLowerCase() === n) || BAR_PRESETS.some((p) => p.name.toLowerCase() === n) ? "That name is taken. Try another." : null;
}
/** A name to start from: Mini's own for this arrangement, with a number when it is taken. */
export function suggestBarName(s: BarSet, kept: readonly KeptBars[]): string {
  const base = `My ${(presetOf(s)?.name ?? "bars").toLowerCase()}`;
  for (let n = 1; ; n++) { const name = n === 1 ? base : `${base} ${n}`; if (!nameTrouble(name, kept)) return name; }
}

// ---------------------------------------------------------------- what is kept on this device

export const BARS_KEY = "mini.bars.v1";
export interface BarsKept { top: TopBar; narrowRail: boolean; kept: KeptBars[]; sizes: Partial<Record<WindowSize, BarSet>> }
const SIDES: readonly unknown[] = ["full", "rail", "hidden"], TOPS: readonly unknown[] = ["full", "slim", "hidden"];
export const isTopBar = (v: unknown): v is TopBar => TOPS.includes(v);
function readSet(v: unknown): BarSet | null {
  const o = v as Partial<BarSet> | null;
  if (!o || typeof o !== "object" || !SIDES.includes(o.side) || !isTopBar(o.top)) return null;
  const w = typeof o.width === "number" && Number.isFinite(o.width) ? o.width : 0;
  return { side: o.side as SideBar, top: o.top, width: w ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(w))) : 274 };
}
/** What was stored, with anything that is not an arrangement left out. */
export function parseBars(raw: string | null): BarsKept {
  const out: BarsKept = { top: "full", narrowRail: false, kept: [], sizes: {} };
  let v: Partial<Record<keyof BarsKept, unknown>> | null = null;
  try { v = raw ? JSON.parse(raw) : null; } catch { return out; }
  if (!v || typeof v !== "object") return out;
  if (isTopBar(v.top)) out.top = v.top;
  out.narrowRail = v.narrowRail === true;
  if (Array.isArray(v.kept)) for (const k of v.kept as unknown[]) {
    const s = readSet(k), o = k as Partial<KeptBars>;
    if (s && typeof o.id === "string" && typeof o.name === "string" && cleanName(o.name) && out.kept.length < KEPT_MAX && !out.kept.some((x) => x.id === o.id)) out.kept.push({ ...s, id: o.id, name: cleanName(o.name) });
  }
  if (v.sizes && typeof v.sizes === "object") for (const size of ["small", "medium", "large"] as const) {
    const s = readSet((v.sizes as Record<string, unknown>)[size]);
    if (s) out.sizes[size] = s;
  }
  return out;
}
