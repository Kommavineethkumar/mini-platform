// Times to review, on the person's own Schedule and with Focus: what is asked, and how the answers are laid beside the days that have
// cards. Pure; TimeView.tsx sends it, each ask on a press. Schedule is told a title, a time and which deck it is for; Focus a title,
// a length and the way back to the review. Never a card.
import { planInput, type Slot } from "@mini/kit/src/planTimeModel";

export const APP = "dev.mini.flashcards", FOCUS_START = "focus.session.start.v1";
export interface Day { date: string; cards: number; minutes: number }

/** One id for the reviews of a deck, or of all of them. It is what Schedule hands back when the event is pressed. */
export const reviewTask = (deck?: string): string => (deck ? `review:${deck}` : "review");
export function reviewAsked(task: unknown): { deck?: string } | null {
  const m = typeof task === "string" ? /^review(?::([\w-]{1,80}))?$/.exec(task) : null;
  return m && (m[1] ? { deck: m[1] } : {});
}
export const reviewTitle = (name?: string): string => (name ? `Review flashcards: ${name}` : "Review flashcards");
export const eventInput = (slot: Slot, deck?: { id: string; name: string }) => planInput(APP, { id: reviewTask(deck?.id), title: reviewTitle(deck?.name) }, slot);

/** Days looked ahead, and times offered. */
export const AHEAD = 14, OFFERED = 4;
/** How long the first review with cards takes: every time offered is as long. */
export const lengthOf = (days: readonly Day[]): number => days.find((d) => d.cards)?.minutes ?? 5;
export interface Offer { slot: Slot; cards: number }
/** The open times on days that have cards to review. With none on those days, the next open ones: a late review is better than none. */
export function offers(slots: readonly Slot[], days: readonly Day[]): Offer[] {
  const by = new Map(days.map((d) => [d.date, d.cards])), all = slots.map((slot) => ({ slot, cards: by.get(slot.day) ?? 0 })), good = all.filter((o) => o.cards);
  return (good.length ? good : all).slice(0, OFFERED);
}

/** The lengths Focus takes. */
export const focusMinutes = (minutes: number): number => Math.min(180, Math.max(10, minutes));
export const focusInput = (minutes: number, deck?: { id: string; name: string }) =>
  ({ title: reviewTitle(deck?.name), minutes: focusMinutes(minutes), back: { view: "main", params: { review: true, ...(deck ? { deck: deck.id } : {}) } } });
/** Focus refuses a second block; the one that runs is left alone. */
export const alreadyRunning = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "conflict" || /already active/i.test(e instanceof Error ? e.message : "");
