// The quiet Tidy offer: when ten or more loose Browser tabs have sat untouched for three days, one line above the loose
// tabs says so and offers "Tidy" (the review card, state/tidyProposal.ts, for those tabs only) or "Not now". It is a pure
// count from the tabs' last-used times. Nothing is stored about a tab: the only thing kept is the time the line may come
// back, a number in this device's localStorage (per device on purpose: the sidebar here is the one that looks crowded).
// The person can turn the line off, or ask for 20 or 30 tabs first, in Settings › Tabs › More options (`sidebar.tidyOfferMin`).
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { readSetting } from "./store";
import { timeOf, type SbEntry } from "./sidebarModel";
import { proposeTidy, tidyable } from "./tidyProposal";

const DAY = 86_400_000;

/** How many untouched tabs it takes before the line shows. */
export const TIDY_OFFER_MIN = 10;
/** How long a tab sits unused before it counts as untouched. */
export const TIDY_UNTOUCHED_DAYS = 3;
export const TIDY_UNTOUCHED_MS = TIDY_UNTOUCHED_DAYS * DAY;
/** How long the line stays away after Tidy or Not now. */
export const TIDY_OFFER_SNOOZE_MS = 7 * DAY;
export const TIDY_OFFER_KEY = "mini.sidebar.tidyOfferUntil";
export const TIDY_OFFER_MIN_KEY = "mini.sidebar.tidyOfferMin";
/** What the person may choose in Settings: 0 is Off. */
export const TIDY_OFFER_CHOICES: readonly number[] = [0, TIDY_OFFER_MIN, 20, 30];

/**
 * The loose tabs Tidy may move that were last used three or more days ago. A tab with no usable time (missing, zero, not a
 * number, or in the future) is not counted, and nor is one on screen, playing sound, sharing, asking for the person or snoozed.
 */
export function untouchedTabs(loose: readonly SbEntry[], now: number): SbEntry[] {
  return loose.filter((e) => {
    if (!tidyable(e)) return false;
    const s = e.state;
    if (s?.active || s?.audible || s?.sharing || s?.asks || (e.snoozedUntil ?? 0) > now) return false;
    const t = timeOf(e);
    return typeof t === "number" && Number.isFinite(t) && t > 0 && t <= now - TIDY_UNTOUCHED_MS;
  });
}

/**
 * The tabs the offer is for, or null when there is no offer: fewer than `min` untouched tabs, or a proposal that would come
 * up empty (a card with nothing to review would be a dead end). The count comes first, so the proposal is only made when it matters.
 */
export function tidyOfferFor(loose: readonly SbEntry[], now: number, min = TIDY_OFFER_MIN): SbEntry[] | null {
  if (min <= 0) return null;
  const tabs = untouchedTabs(loose, now);
  if (tabs.length < min) return null;
  return proposeTidy(tabs).stacks.length ? tabs : null;
}

const local = typeof localStorage === "undefined" ? undefined : localStorage;
function readUntil(): number {
  try {
    const v: unknown = JSON.parse(local?.getItem(TIDY_OFFER_KEY) ?? "null");
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
  } catch { return 0; }
}

/** A stored or typed choice, or null when it is not one of Off, 10, 20 or 30 tabs. */
export function parseTidyOfferMin(v: unknown): number | null {
  return typeof v === "number" && TIDY_OFFER_CHOICES.includes(v) ? v : null;
}
function readMin(): number {
  try { return parseTidyOfferMin(JSON.parse(local?.getItem(TIDY_OFFER_MIN_KEY) ?? "null")) ?? TIDY_OFFER_MIN; } catch { return TIDY_OFFER_MIN; }
}
/** How many untouched tabs it takes before the line shows; 0 keeps it away. */
export const tidyOfferMin = signal<number>(readMin());

/** Take the choice from Settings: kept on this device and in the core settings, so another window follows. */
export function setTidyOfferMin(n: number): void {
  const next = parseTidyOfferMin(n);
  if (next === null || next === tidyOfferMin.value) return;
  tidyOfferMin.value = next;
  try { local?.setItem(TIDY_OFFER_MIN_KEY, JSON.stringify(next)); } catch { /* private mode: kept in memory only */ }
  void api.saveCoreSettings({ "sidebar.tidyOfferMin": next }).catch((e) => console.warn("[mini] could not save sidebar.tidyOfferMin", e));
}

/** Take the choice from the core settings (boot, and when it changes in another window). A missing or odd value leaves the choice alone. */
export function hydrateTidyOfferMin(core?: Record<string, unknown> | null): void {
  const next = parseTidyOfferMin(readSetting<unknown>(core, "sidebar.tidyOfferMin", null));
  if (next === null || next === tidyOfferMin.value) return;
  tidyOfferMin.value = next;
  try { local?.setItem(TIDY_OFFER_MIN_KEY, JSON.stringify(next)); } catch { /* private mode */ }
}

/** When the line may come back (ms since 1970), 0 when it was never snoozed. */
export const tidyOfferUntil = signal<number>(readUntil());

/**
 * Snoozed now? A time more than a snooze ahead can only come from a clock that was set back, so it is ignored and the line
 * is not hidden for months.
 */
export function tidyOfferHidden(now: number): boolean {
  const until = tidyOfferUntil.value;
  return until > now && until - now <= TIDY_OFFER_SNOOZE_MS;
}

/** Tidy and Not now both hide the line for a week. A storage that cannot be written keeps the snooze until the window closes. */
export function snoozeTidyOffer(now: number): void {
  const until = now + TIDY_OFFER_SNOOZE_MS;
  tidyOfferUntil.value = until;
  try { local?.setItem(TIDY_OFFER_KEY, JSON.stringify(until)); } catch { /* private mode: kept in memory only */ }
}
