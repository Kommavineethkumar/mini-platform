// The words for a bot that looks around by itself: its terms, when it looks next, how the last look ended, what it cost. Pure.
import { type BotJob, jobDone, jobNow, type JobStep } from "../../core/bot-jobs";
import { type BotLooks, isQuiet, type LookApp, nextLookAt, nextOpenAt } from "../../core/bot-looks";
import { type BotUpdate, isWaiting } from "../../core/bot-updates";
import { money, noModelWords } from "../backgroundWords";
import { whenText } from "../bot";
import type { BotLooksView, BotLookView } from "../uiState";

export const APP_WORDS: Record<LookApp, string> = { notes: "Notes", tasks: "Tasks", schedule: "Schedule" };
const LATER_MS = 3 * 3_600_000;

/** 480 as "8 AM", or "08:00" where the person reads a 24 hour clock. */
export function clock(minute: number, locale?: string): string {
  if (minute >= 1440) return "midnight";
  const d = new Date(2026, 0, 5, Math.floor(minute / 60), minute % 60);
  return d.toLocaleTimeString(locale, minute % 60 ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric", ...(new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 ? {} : { minute: "2-digit" }) });
}
export const daysWords = (d: BotLooks["days"]): string => (d === "weekdays" ? "Weekdays" : "Every day");
export function hoursLine(l: Pick<BotLooks, "days" | "from" | "to">, locale?: string): string {
  return l.from === 0 && l.to >= 1440 ? `${daysWords(l.days)}, at any hour.` : `${daysWords(l.days)}, ${clock(l.from, locale)} to ${clock(l.to, locale)}. Quiet at any other time.`;
}
const listed = (w: readonly string[]) => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`);
export const appsWords = (l: Pick<BotLooks, "apps">): string => listed(l.apps.map((a) => APP_WORDS[a]));
export const levelLine = (l: Pick<BotLooks, "level">): string => (l.level === "prepare" ? "I look, and get things ready for you. I never send, change or buy anything without your yes." : "I look, and tell you what I found. I never send, change or buy anything.");
export const comesLine = (l: Pick<BotLooks, "perDay">): string => (l.perDay === undefined ? "Whenever there's something you'd want to act on." : `At most ${l.perDay === 1 ? "once" : `${l.perDay} times`} a day, with what you'd want to act on.`);
/** What the chosen model costs, at most: seeing that something changed is free, so that is said first. */
export function modelLine(m: { label: string; askUsd: number; runUsd: number } | undefined): string {
  if (!m) return noModelWords.none_known;
  if (m.runUsd <= 0) return `${m.label} runs on this device and costs nothing.`;
  return `Seeing whether anything changed is free. Then ${m.label} costs ${money(m.askUsd)} at most to judge it, and ${money(m.runUsd)} at most for a closer look.`;
}

/** The card's one line about money: what is free, the most one closer look costs on which model, and where the day stops. */
export function costLine(m: { label: string; askUsd: number; runUsd: number } | undefined, cap: number): string {
  if (!(cap > 0)) return "Your daily AI limit is $0, so I can't look until you raise it.";
  if (!m) return noModelWords.none_known;
  if (m.runUsd <= 0) return `Nothing. ${m.label} runs on this device.`;
  return `Nothing while nothing changes. A closer look costs ${money(m.askUsd + m.runUsd)} at most with ${m.label}, and all your bots together stop at ${money(cap)} a day.`;
}

/** When a put-off update comes back: in three hours, or when the bot's hours open after that. */
export const backAtAfter = (l: BotLooks | undefined, now: number, offset: number): number => (l ? nextOpenAt(l, now + LATER_MS, offset) : now + LATER_MS);

/** One line for how a bot that was started stands: what it does now, when it looks next, or why it does not. */
export function lookLine(l: BotLooks | undefined, v: BotLookView | undefined, o: { looking: boolean; now: number; offset: number }): string {
  if (o.looking) return "Looking around…";
  if (!l) return "Only when you ask";
  if (isQuiet(l, o.now)) return l.quiet?.until === null ? "Quiet until you say" : `Quiet until ${whenText(l.quiet?.until ?? undefined, o.now)}`;
  const st = v?.state;
  if (st?.last === "limit") return "Stopped for today: your bots used today's AI";
  if (st?.last === "no_model") return "Can't look: its model isn't there any more";
  if (st?.last === "unreadable") return "Can't look: it may not read those apps yet";
  const next = nextLookAt(l, o.now, o.offset);
  return next === undefined ? "Quiet until you say" : `Next look ${whenText(next, o.now)}`;
}

/** What the last look came to, for the moment after Start or Look now, when nothing was brought. */
export function lookedWords(outcome: string | undefined, l: BotLooks | undefined): string {
  switch (outcome) {
    case "brought": return "";
    case "limit": return "I can't look now: your bots have used today's AI limit.";
    case "no_model": return "I can't look now: the model you chose isn't there any more.";
    case "unreadable": return `I couldn't read ${l ? appsWords(l) : "your apps"}. Open them once, then try again.`;
    case "busy": return "I'm in the middle of something. I'll look again soon.";
    case "failed": return "I couldn't finish looking. I'll try again at the next look.";
    default: return `I looked at ${l ? appsWords(l) : "your apps"}. Nothing needs you right now.`;
  }
}

/** "Thursday 2 April", for a day a job names. */
export const dayWords = (day: string, locale?: string): string => new Date(`${day}T12:00:00`).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
/** Whose turn a step is, for the line under it when nothing else was said about it. */
export const turnWords = (s: Pick<JobStep, "who">): string => (s.who === "you" ? "Your turn" : s.who === "wait" ? "Waiting for this" : "Next, by itself");
/** A longer job in one line: how far it is, and whose turn it is. */
export function jobLine(j: BotJob, locale?: string): string {
  const now = jobNow(j);
  const far = `${jobDone(j)} of ${j.steps.length} steps done`;
  const turn = now?.who === "you" ? "your turn" : now?.who === "wait" ? "waiting" : now ? "working on it" : "";
  return [far, turn, j.due ? `by ${dayWords(j.due, locale)}` : ""].filter(Boolean).join(" · ");
}

export const waitingOf = (v: BotLookView | undefined, now: number): BotUpdate[] => (v?.updates ?? []).filter((u) => isWaiting(u, now));
/** The day in one line for the Bots page; empty when no bot looked. `day` is the person's day the counts must be for. */
export function dayLine(view: BotLooksView, day: string): string {
  const today = Object.values(view.byId).filter((v) => v.state?.day === day);
  const looks = today.reduce((n, v) => n + (v.state?.looks ?? 0), 0);
  if (!looks) return "";
  const usd = today.reduce((n, v) => n + (v.state?.usd ?? 0), 0);
  return `Your bots looked ${looks === 1 ? "once" : `${looks} times`} today and used ${money(usd)} of AI.`;
}
