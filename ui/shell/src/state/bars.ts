// How the sidebar and the top bar sit in this window (state/barsModel.ts; docs/design/bar-layouts.md): the arrangement now, the ones kept
// under a name, and the one remembered for each size of window. The sidebar's own state stays in the store, where every other way of
// moving it reads it; the top bar's is here. All of it is this device's and nothing of it is sent.
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import { reducedMotion } from "@mini/kit";
import { announce } from "./announce";
import { bandSettled } from "./chromeOnDemand";
import { layoutMode } from "./layoutModeModel";
import { isRuntimeWindow, narrowRail, phoneMode, sidebarCollapsed, sidebarHidden, sidebarMode, sidebarResizing, sidebarSheet, sidebarWidth, toast, winW } from "./store";
import { enterSkin, exitSkin, shellStageMode, skinTarget } from "./stageMode";
import { BARS_KEY, barWords, cleanName, fitSide, KEPT_MAX, nameTrouble, parseBars, presetOf, sameBars, sizeOf, type BarSet, type BarsKept, type KeptBars, type SideBar, type TopBar, type WindowSize } from "./barsModel";

function read(): BarsKept {
  try { return parseBars(typeof localStorage === "undefined" ? null : localStorage.getItem(BARS_KEY)); } catch { return parseBars(null); }
}
const was = read();
/** The top bar: whole, slim, or out of sight until the pointer or a key asks for it. */
export const topBar = signal<TopBar>(was.top);
export const keptBars = signal<readonly KeptBars[]>(was.kept);
const sizes = signal<BarsKept["sizes"]>(was.sizes);
narrowRail.value = was.narrowRail;

/** The arrangement on screen. */
export const barsNow = computed<BarSet>(() => ({ side: sidebarMode.value, top: topBar.value, width: Math.round(sidebarWidth.value) }));
/** The kept one it is, when it is one. */
export const keptNow = computed(() => keptBars.value.find((k) => sameBars({ ...k, side: fitSide(k.side, winW.value) }, barsNow.value)));
export const barsChoosable = computed(() => !isRuntimeWindow && layoutMode.value === "shell" && !phoneMode.value);

// ---------------------------------------------------------------- the hidden top bar

/** Why a hidden top bar stays on screen for now, or null (frame/ChromeSeam.tsx): it asks for something, the layout is being edited, or this window draws none. */
export const barHold = signal<"needs" | "edit" | "stage" | "frame" | null>(null);
/** The person hid the top bar, and nothing holds it. */
export const topHidden = computed(() => topBar.value === "hidden" && !barHold.value && layoutMode.value === "shell" && !phoneMode.value);
/** The bar is out of the way: hidden here, or stepped aside while somebody works (state/chromeOnDemand.ts). */
export const barAway = computed(() => topHidden.value || bandSettled.value);
/** A hidden bar that was asked for stands over the page, which keeps its size. `by`: a pointer that leaves takes it away; the keyboard's stays until focus goes. */
export const barPeek = signal<"pointer" | "keys" | null>(null);
export const peekBar = (by: "pointer" | "keys"): void => { if (topHidden.peek()) barPeek.value = barPeek.peek() === "keys" ? "keys" : by; };
/** Focus came into the bar. A menu of a bar the pointer holds gives focus back to its button: that is still the pointer's. */
export const peekBarFocused = (): void => { if (!barPeek.peek()) peekBar("keys"); };
/** On its way up again, so it slides out as it slid in. */
export const barLeaving = signal(false);
export const BAR_OUT_MS = 130;
export function unpeekBar(): void {
  if (!barPeek.peek()) return;
  const slides = !reducedMotion();
  batch(() => { barPeek.value = null; barLeaving.value = slides; });
  if (slides) setTimeout(() => { barLeaving.value = false; }, BAR_OUT_MS);
}

// ---------------------------------------------------------------- applying

/** The size of window the arrangement on screen belongs to. */
let size: WindowSize = sizeOf(winW.peek());
const remember = (at: WindowSize, s: BarSet): void => { const old = sizes.peek()[at]; if (!old || !sameBars(old, s)) sizes.value = { ...sizes.peek(), [at]: s }; };

/** `rested`: the window came to rest at a size, nobody chose. A sidebar somebody opened over the page since then stays, where there is no other. */
function put(s: BarSet, rested = false): void {
  batch(() => {
    const narrow = winW.peek() < 1100;
    if (!rested || s.side !== "hidden") sidebarSheet.value = false;
    barPeek.value = null;
    if (narrow) { narrowRail.value = s.side === "rail"; if (s.side === "rail") sidebarHidden.value = false; }
    else {
      sidebarHidden.value = s.side === "hidden";
      sidebarCollapsed.value = s.side === "rail";
      if (s.side === "full") sidebarWidth.value = s.width;
    }
    topBar.value = s.top;
  });
}
/** Put the bars so. What the window has no room for stays away until there is room. */
export function setBars(s: Partial<BarSet>, say = true): void {
  if (!barsChoosable.peek()) return;
  if (skinTarget.peek()?.kind === "panes") exitSkin();
  put({ ...barsNow.peek(), ...s });
  if (say) announce(`${barWords(barsNow.peek())}.`);
}
export const setSide = (side: SideBar): void => setBars({ side });
export const setTop = (top: TopBar): void => setBars({ top });

// ---------------------------------------------------------------- kept under a name

/** Keep what is on screen. The words say why not. */
export function keepBars(name: string): { ok: true; id: string } | { ok: false; why: string } {
  const why = nameTrouble(name, keptBars.peek()) ?? (keptBars.peek().length >= KEPT_MAX ? `You can keep ${KEPT_MAX}. Delete one first.` : null);
  if (why) return { ok: false, why };
  const id = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  keptBars.value = [...keptBars.peek(), { ...barsNow.peek(), id, name: cleanName(name) }];
  return { ok: true, id };
}
export function renameBars(id: string, name: string): string | null {
  const why = nameTrouble(name, keptBars.peek(), id);
  if (!why) keptBars.value = keptBars.peek().map((k) => (k.id === id ? { ...k, name: cleanName(name) } : k));
  return why;
}
/** The kept one becomes what is on screen. */
export function updateBars(id: string): void {
  keptBars.value = keptBars.peek().map((k) => (k.id === id ? { ...k, ...barsNow.peek() } : k));
}
export function deleteBars(id: string): void {
  const before = keptBars.peek(), gone = before.find((k) => k.id === id);
  if (!gone) return;
  const at = before.indexOf(gone);
  keptBars.value = before.filter((k) => k.id !== id);
  toast(`Deleted “${gone.name}”.`, { icon: "trash", action: "Undo", undo: true, onAction: () => { const now = keptBars.peek(); if (!now.some((k) => k.id === id)) keptBars.value = [...now.slice(0, at), gone, ...now.slice(at)]; } });
}

// ---------------------------------------------------------------- the calm view, and the picker

/** Nothing but the panes, side by side as they are. */
export const calm = computed(() => shellStageMode.value === "full-skin" && skinTarget.value?.kind === "panes");
export function toggleCalm(): void {
  if (calm.peek()) { exitSkin(); announce("The bars are back."); return; }
  if (!barsChoosable.peek()) return;
  sidebarSheet.value = false;
  enterSkin({ kind: "panes" });
}
export const barsPicker = signal(false);

// ---------------------------------------------------------------- remembering

/** What a window of this size had last, put back as it opens and before anything is drawn. */
export function restoreBars(): void {
  if (isRuntimeWindow) return;
  const s = sizes.peek()[size];
  if (s) put(s);
}
/** A window that is being dragged wider passes sizes on the way: it has to rest at one. */
export const REST_MS = 220;
let stop: (() => void) | null = null;
export function wireBars(): void {
  if (stop || isRuntimeWindow) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const offs = [
    effect(() => {
      const next = sizeOf(winW.value);
      clearTimeout(timer);
      if (next !== size) timer = setTimeout(() => {
        const to = sizeOf(winW.peek());
        if (to === size) return;
        // How it was in the size it leaves, so it is so again on the way back.
        if (last) remember(size, last);
        size = to;
        const s = sizes.peek()[to];
        if (s) put(s, true);
        last = barsNow.peek();
      }, REST_MS);
    }),
    effect(() => {
      const s = barsNow.value;
      // Between two sizes the sidebar folds by itself, and a calm view or a drag is on its way: none of it is a choice.
      if (sidebarResizing.value || layoutMode.value !== "shell" || phoneMode.value || sizeOf(winW.peek()) !== size) return;
      untracked(() => { if (last && !sameBars(last, s)) remember(size, s); last = s; });
    }),
    effect(() => {
      const v: BarsKept = { top: topBar.value, narrowRail: narrowRail.value, kept: [...keptBars.value], sizes: sizes.value };
      try { localStorage.setItem(BARS_KEY, JSON.stringify(v)); } catch { /* private mode: kept for this session */ }
    }),
    effect(() => { if (!topHidden.value) barPeek.value = null; }),
  ];
  stop = () => { for (const off of offs) off(); clearTimeout(timer); stop = null; };
}
let last: BarSet | null = null;
/** Mini's own name for what is on screen, for a menu's row. */
export const barsName = computed(() => keptNow.value?.name ?? presetOf(barsNow.value)?.name ?? barWords(barsNow.value));

/** Test hook. */
export function resetBarsForTest(): void {
  stop?.();
  const v = read();
  batch(() => { topBar.value = v.top; narrowRail.value = v.narrowRail; keptBars.value = v.kept; sizes.value = v.sizes; barHold.value = null; barPeek.value = null; barsPicker.value = false; });
  last = null; size = sizeOf(winW.peek());
}
restoreBars();
