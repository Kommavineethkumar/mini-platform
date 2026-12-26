// "In progress" in words and shapes: which layout an entry gets, and what each line says. Pure.
import { compactText, formatElapsed, formatRemaining } from "@mini/sdk/activities";
import type { ShownEntry } from "../../state/islandActivities";
import type { EndedEntry } from "../../state/islandKept";
import type { GlanceWork } from "../../state/glanceModel";
import { clock, dayHeading, plural } from "../common/format";

/** The name "Right now" has for a run (state/nowModel.ts), so one pin counts in both. */
export const pinOfRun = (run: GlanceWork): string => `run:${run.appId}/${run.key.slice(run.key.lastIndexOf("run:") + 4)}`;

/** A card: a live entry, or a run of an agent (which has its row in the sidebar and is not a live entry). */
export type Card = { key: string; entry: ShownEntry; pinned: boolean; run?: undefined } | { key: string; run: GlanceWork; pinned: boolean; entry?: undefined };

/**
 * The cards in their order: what the person pinned, runs that wait for them with whatever else is urgent, then the rest. An app whose
 * run has its own card does not get a second one for its old-style "Working" line.
 */
export function cardsOf(entries: readonly ShownEntry[], runs: readonly GlanceWork[], pinned: ReadonlySet<string>): Card[] {
  const running = new Set(runs.map((r) => r.appId));
  const list = entries.filter((a) => a.appId !== "core.requests" && a.legacy?.state !== "needs" && !(a.legacy?.state === "working" && running.has(a.appId)))
    .map((entry): Card => ({ key: entry.key, entry, pinned: pinned.has(entry.key) }));
  const work = runs.map((run): Card => ({ key: `run ${run.key}`, run, pinned: pinned.has(pinOfRun(run)) }));
  const place = (c: Card) => (c.pinned ? 0 : c.run ? (c.run.waiting ? 1 : 3) : c.entry?.endedAt || c.entry?.stale ? 5 : c.entry?.priority === "urgent" ? 2 : c.entry?.priority === "low" ? 4 : 3);
  return [...list, ...work].map((c, i) => ({ c, i, p: place(c) })).sort((a, b) => a.p - b.p || a.i - b.i).map((x) => x.c);
}

/** The order that was on screen, while somebody is at a card: a press on Pause must not carry it off from under the pointer. New ones come last. */
export function holdOrder(cards: readonly Card[], was: readonly string[]): Card[] {
  const place = new Map(was.map((k, i) => [k, i]));
  return cards.map((c, i) => ({ c, p: place.get(c.key) ?? was.length + i })).sort((a, b) => a.p - b.p).map((x) => x.c);
}

export type Layout = "ended" | "steps" | "ring" | "clock" | "bar" | "words";
/** How an entry is drawn: what it can show decides, its kind only where that leaves a choice. */
export function layoutOf(a: ShownEntry): Layout {
  if (a.endedAt) return "ended";
  if (a.steps) return "steps";
  if (a.endsAt !== undefined && (a.kind === "timer" || a.progress === undefined)) return "ring";
  if (a.progress !== undefined) return a.kind === "timer" ? "ring" : "bar";
  if (a.startedAt !== undefined && ["timer", "recording", "call", "media"].includes(a.kind)) return "clock";
  return a.kind === "progress" || a.kind === "download" || a.kind === "agent" ? "bar" : "words";
}
/** Whether its card changes by itself every second. */
export const ticks = (a: ShownEntry): boolean => !a.endedAt && !a.stale && (a.endsAt !== undefined || layoutOf(a) === "clock");

/** How much of a countdown is left (1 to 0). Without a start it cannot be told: a full ring. */
export function ringLeft(a: ShownEntry, now: number): number {
  if (a.endsAt === undefined) return a.progress === undefined ? 1 : 1 - a.progress;
  if (a.startedAt === undefined || a.endsAt <= a.startedAt) return a.endsAt > now ? 1 : 0;
  return Math.max(0, Math.min(1, (a.endsAt - now) / (a.endsAt - a.startedAt)));
}
export const percent = (p: number): number => Math.round(Math.min(1, Math.max(0, p)) * 100);

/** The large figure: time left, time gone, or per cent. `said`: the same for a screen reader, without the seconds, which would never rest. */
export function figure(a: ShownEntry, now: number): { text: string; said: string } {
  if (a.endsAt !== undefined && !a.endedAt) {
    const left = a.endsAt - now, min = Math.ceil(left / 60_000);
    return left <= 0 ? { text: "0:00", said: "Time is up" } : { text: formatRemaining(left), said: min < 2 ? "Less than 2 minutes left" : `${min} minutes left` };
  }
  if (layoutOf(a) === "clock" && a.startedAt !== undefined) return { text: formatElapsed(now - a.startedAt), said: `Since ${clock(a.startedAt)}` };
  if (a.steps) return { text: `${a.steps.done} of ${a.steps.total}`, said: `${a.steps.done} of ${a.steps.total} steps done` };
  if (a.progress !== undefined) return { text: `${percent(a.progress)}%`, said: `${percent(a.progress)}% done` };
  const text = compactText(a as never, now);
  return { text, said: text };
}

/** The quiet line at the foot of a card: what to expect, or how old the words above are. */
export function footOf(a: ShownEntry, now: number): string {
  if (a.stale) return `Last updated ${sinceWords(a.updatedAt, now)}`;
  if (a.endedAt) return "";
  if (a.endsAt !== undefined) return a.endsAt > now ? `Ends ${clock(a.endsAt)}` : "Time is up";
  if (a.startedAt !== undefined) return `Started ${clock(a.startedAt)}`;
  return a.legacy ? "" : `Started ${clock(a.startedSeenAt)}`;
}

/** "just now", "5 min ago", "2 h ago". Never "Yesterday" for what is a few hours old: an entry lives for hours, not days. */
export function sinceWords(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

/** What step a card is at, in words: the name of the one going on. */
export function stepNow(s: NonNullable<ShownEntry["steps"]>): string {
  if (s.done >= s.total) return "All steps done";
  return s.labels?.[s.done] ?? `Step ${s.done + 1} of ${s.total}`;
}

/** How one ended, in plain words; its own last words are its title. */
export function howEnded(e: EndedEntry): { text: string; icon: string; tone: "ok" | "danger" | "muted" } {
  if (e.how === "cut") return { text: "Mini closed before it finished", icon: "warn", tone: "muted" };
  if (e.how === "lost") return { text: "Stopped sending updates", icon: "warn", tone: "muted" };
  if (e.how === "timeUp") return { text: "Time was up", icon: "clock", tone: "ok" };
  if (e.tint === "danger") return { text: e.subtitle ? `Did not finish · ${e.subtitle}` : "Did not finish", icon: "warn", tone: "danger" };
  return { text: e.subtitle ?? "Finished", icon: e.icon ?? "check", tone: e.tint === "ok" || !e.tint ? "ok" : "muted" };
}
/** "7:41 PM", or "Yesterday, 7:41 PM". */
export const whenEnded = (at: number, now: number): string => { const day = dayHeading(at, now); return day === "Today" ? clock(at) : `${day}, ${clock(at)}`; };

export function summary(cards: readonly Card[]): string {
  const live = cards.filter((c) => c.run || (!c.entry.endedAt && !c.entry.stale)).length;
  const waits = cards.filter((c) => c.run?.waiting).length;
  if (!cards.length) return "What is running in Mini, in one place.";
  return [live ? `${plural(live, "thing")} going on` : "Nothing new is coming in", ...(waits ? [`${waits} ${waits === 1 ? "waits" : "wait"} for you`] : [])].join(", ");
}
