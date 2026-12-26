import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { Component, h, type ComponentChild, type FunctionComponent } from "preact";
import { signal } from "@preact/signals";
import type { Store } from "../store";
import type { CustomWidget, Instance, WidgetDecl } from "../core/types";

export const StoreCtx = createContext<Store>(null as unknown as Store);
export const useStore = (): Store => useContext(StoreCtx);

/** Which dialog is open. One place, so a card's menu can open the settings of that card. */
export type Modal =
  | { t: "new-dashboard" } | { t: "page"; id: string }
  | { t: "gallery" } | { t: "io" } | { t: "reset" } | { t: "presets" }
  | { t: "builder"; edit?: { custom: CustomWidget; instanceId: string }; seed?: { decl?: WidgetDecl } }
  /** `add`: a Quick links widget opens with a new, empty link to fill in. */
  | { t: "settings"; instance: Instance; add?: boolean }
  /** What one tile shows (its widget's `options`). */
  | { t: "choices"; id: string }
  /** The list behind every Team links widget. `add`: start at the box for a new one. */
  | { t: "team-links"; add?: boolean }
  /** A notice for everyone: a new one, or one of this person's own to change (`id`, its entry's). */
  | { t: "notice"; id?: string }
  /** A question for the team: a new one, or one of this person's own to change (`id`, its entry's). */
  | { t: "question"; id?: string }
  /** A date for the team: a new one, or one to change (`key`). */
  | { t: "date"; key?: string }
  /** A goal for the team: a new one, or one to change (`key`). */
  | { t: "goal-edit"; key?: string }
  /** A duty that goes round: a new one, or one to change (`key`). */
  | { t: "duty"; key?: string }
  /** One of the team's goals, with its last steps. */
  | { t: "goal"; key: string }
  /** Look closer (Labs, `labsLookcloser`): one tile, large. */
  | { t: "look"; id: string };
export const modal = signal<Modal | null>(null);
/** Put the keyboard on the bar's Done or Edit (on a dashboard that is set, its first button), when what it was on goes away. */
export const toBar = () => (document.querySelector<HTMLElement>('.bar [aria-keyshortcuts="E"]') ?? document.querySelector<HTMLElement>(".bar button"))?.focus();
/** The Edit widget popover: which tile, and where. */
export const editing = signal<{ id: string; x: number; y: number } | null>(null);
/** "Move or copy to…": which tile goes to another dashboard, and where the choice opens. */
export const sending = signal<{ id: string; x: number; y: number } | null>(null);
/** Open that choice once the menu it was picked in is gone: a menu that closes gives the keyboard back, which would close this one with it. */
export const openSending = (id: string, x: number, y: number): void => { requestAnimationFrame(() => { sending.value = { id, x, y }; }); };
/** A tile is being dragged, so the tabs show that they can take it. */
export const tileHeld = signal(false);
/** A tile is held over the tab of another dashboard (gridctl.ts); `copy`: with Alt held, it stays here too. */
export const tabDrop = signal<{ page: string; copy: boolean } | null>(null);
/** A catalog card is being dragged: Esc then cancels the drag only, and the drop zones show. */
export const catalogDrag = signal<{ over: "grid" | "sidebar" | null; ok: boolean; sidebar: boolean } | null>(null);
/** The grid's controller, for the catalog's drags (one grid per page). */
export const gridRef: { current: import("./gridctl").GridCtl | null } = { current: null };

/** The wrap-up card (Labs, `labsWrapup`) is open: the suggestion shelves wait behind one button meanwhile. */
export const wrapOpen = signal(false);

/** The day in one line stands in the greeting (DayLine.tsx), so its tile is that much taller (gridctl.ts). */
export const dayShown = signal(false);

/** The week ahead (Labs, `labsWeekahead`): set while its card is there, so that the bar's menu can bring back one that was hidden. */
export const weekAhead = signal<{ hidden: boolean; show(): void } | null>(null);

/**
 * Your week in review (Labs, `labsWeekreview`): set while it has its days. `open`: its card is the big one, so The week ahead and
 * Wrap up the day wait behind one button each; `aside` folds it when one of those is asked for instead.
 */
export const weekReview = signal<{ hidden: boolean; open: boolean; show(): void; aside(): void } | null>(null);

/** Only what changed (Labs, `labsCalmboard`): tiles that say the same as the last look today, and those that do not. Empty while it is off. */
export const calmMarks = signal<ReadonlyMap<string, "same" | "changed">>(new Map());

/** Re-render only when a prop changed (props are immutable here, so identity is enough). */
export function pure<P extends object>(C: FunctionComponent<P>, name = "Pure"): FunctionComponent<P> {
  class P2 extends Component<P> {
    shouldComponentUpdate(next: P) { const a = this.props as Record<string, unknown>, b = next as Record<string, unknown>; for (const k in b) if (a[k] !== b[k]) return true; for (const k in a) if (!(k in b)) return true; return false; }
    render(): ComponentChild { return h(C as FunctionComponent<any>, this.props); }
  }
  Object.defineProperty(P2, "name", { value: name });
  return P2 as unknown as FunctionComponent<P>;
}
