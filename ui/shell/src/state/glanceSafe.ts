// Glance-safe (Labs, `labs.glance`; hub: command.html#glance "One glance, four audiences", with shell.html#glance-lock "Glance-safe
// lock" as one of its surfaces). Who might be looking at Mini's window decides how much the in-window surfaces show: notices (the
// Tide), requests waiting for you, the island's "Needs you" lines, sidebar titles and tab thumbnails. Four audiences, from loudest to
// quietest: just you, someone beside you, sharing or presenting, away. The audience is the quietest of what Mini detects and what you
// picked, so a detection can only make Mini quieter, never louder. Pure: no signals, no storage, no host; state/glanceSafeStore.ts
// wires it.

import { domainOf, type SbEntry } from "./sidebarModel";
import { summaryShown } from "./summaryShown";

/** Who might be looking, loudest first. */
export type Audience = "you" | "beside" | "sharing" | "away";
export const AUDIENCES: readonly Audience[] = ["you", "beside", "sharing", "away"];
const RANK: Record<Audience, number> = { you: 0, beside: 1, sharing: 2, away: 3 };

/** The quieter of two audiences. */
export const quieter = (a: Audience, b: Audience): Audience => (RANK[b] > RANK[a] ? b : a);
/** Anything but "just you" hides private details. */
export const shields = (a: Audience): boolean => a !== "you";

export const AUDIENCE_LABEL: Record<Audience, { name: string; chip: string; icon: string; sub: string }> = {
  you: { name: "Just you", chip: "Just you", icon: "user", sub: "Everything shows as usual." },
  beside: { name: "Someone beside me", chip: "Beside", icon: "users", sub: "Notices and requests show a short line, sidebar rows lose their details and thumbnails, private rows and widgets show bars." },
  sharing: { name: "Sharing or presenting", chip: "Sharing", icon: "eyeoff", sub: "As beside, and sidebar titles show only the site or kind, except the one on screen." },
  away: { name: "Away", chip: "Away", icon: "clock", sub: "Every sidebar title shows only the site or kind, and nothing can be answered in place." },
};

/** What made the audience what it is. `detected` reasons come from Mini; the rest are what you picked. */
export type ReasonKind = "manual" | "presenting" | "screen" | "locked" | "idle";
export interface Reason { kind: ReasonKind; audience: Audience; detected: boolean; text: string }

export interface GlanceInputs {
  /** What you picked: just you, someone beside you, or stepping away. Sharing is the Presenting switch. */
  manual: "you" | "beside" | "away";
  /** The Presenting switch (`privacy.presenting`), from the band's Controls menu, Settings or here. */
  presenting: boolean;
  /** The desktop said the screen is being captured (`__MINI_SHELL__.screenShared`). No desktop sends it yet. */
  screenShared: boolean;
  /** Mini is locked. */
  locked: boolean;
  /** Time since the last input the shell saw, in ms. */
  idleMs: number;
  /** No input for this long counts as away; 0 turns the idle detection off. */
  awayAfterMs: number;
}

export interface GlanceState { audience: Audience; reasons: Reason[] }

const mins = (ms: number) => Math.round(ms / 60_000);

/** The audience now and every reason behind it, quietest reason first. */
export function decideAudience(i: GlanceInputs): GlanceState {
  const reasons: Reason[] = [];
  if (i.manual !== "you") reasons.push({ kind: "manual", audience: i.manual, detected: false, text: i.manual === "beside" ? "You said someone is beside you." : "You said you are stepping away." });
  if (i.presenting) reasons.push({ kind: "presenting", audience: "sharing", detected: false, text: "Presenting is on." });
  if (i.screenShared) reasons.push({ kind: "screen", audience: "sharing", detected: true, text: "Your computer says the screen is being shared." });
  if (i.locked) reasons.push({ kind: "locked", audience: "away", detected: true, text: "Mini is locked." });
  if (i.awayAfterMs > 0 && i.idleMs >= i.awayAfterMs) reasons.push({ kind: "idle", audience: "away", detected: true, text: `No input in Mini for ${mins(i.idleMs)} ${mins(i.idleMs) === 1 ? "minute" : "minutes"}.` });
  reasons.sort((a, b) => RANK[b.audience] - RANK[a.audience]);
  return { audience: reasons.reduce<Audience>((a, r) => quieter(a, r.audience), "you"), reasons };
}

/** The one-tap press on the band's chip: back to just you from anything quieter, or to the last quieter audience you picked. */
export function tapTarget(now: Audience, lastRaised: Exclude<Audience, "you">): Audience {
  return now === "you" ? lastRaised : "you";
}

// ---------------------------------------------------------------- notices and requests

export interface NoticeIn { text: string; /** The app that sent it, by name; absent for Mini's own notices. */ from?: string; /** Carries words that came from an app or a request. */ private?: boolean }
export interface NoticeOut { text: string; reduced: boolean }

/** A notice (a toast in the Tide) for this audience. Mini's own plain notices ("Saved") stay; anything from an app or a request is a short line. */
export function glanceNotice(n: NoticeIn, a: Audience): NoticeOut {
  if (!shields(a) || (!n.private && !n.from)) return { text: n.text, reduced: false };
  return { text: n.from ? `${n.from} sent a notice` : "A notice from Mini", reduced: true };
}

export interface RequestIn { summary: string; /** Who asks, by app name. */ actor: string; /** "Send a message", "Install" … */ kindLabel: string }
export interface RequestOut { text: string; sub?: string; /** May it still be answered in place (Approve and Deny on the notice)? */ inPlace: boolean; reduced: boolean }

/** A request waiting for you, as a notice or an island line. While anyone else may be looking it says only who asks and what kind;
 *  it is never answered in place, because you would be answering something the line does not show. Review opens the full card.
 *  Round two hundred and twenty-one: a card or routing number in the summary is masked (./stainNumber.ts `numbersMasked`),
 *  read through ./summaryShown.ts `summaryShown` since round two hundred and twenty-seven, as every line that names a request is. */
export function glanceRequest(r: RequestIn, a: Audience): RequestOut {
  if (!shields(a)) return { text: summaryShown(r.summary), inPlace: true, reduced: false };
  return { text: `${r.actor} is asking you something`, sub: a === "beside" ? r.kindLabel : undefined, inPlace: false, reduced: true };
}

// ---------------------------------------------------------------- sidebar rows

const KIND_WORD: Record<SbEntry["kind"], string> = { tab: "Tab", task: "Task", session: "Session", chat: "Chat", run: "Run", item: "Item" };

/** The safe summary of a row's title: the site for a web tab, otherwise the kind of row. */
export function rowSummary(e: Pick<SbEntry, "kind" | "url">): string {
  return (e.kind === "tab" && domainOf(e.url)) || KIND_WORD[e.kind] || "Item";
}

/**
 * A sidebar row for this audience, after the shared privacy step (`redactSidebarEntry`) already made private rows placeholders.
 * Beside: no subtitle, time, `about`, thumbnail or chart label. Sharing: also the title becomes the site or kind, except the row on screen. Away:
 * every title. A placeholder row is left as it is.
 */
export function glanceRow<E extends Pick<SbEntry, "kind" | "title" | "subtitle" | "thumbnail" | "spark" | "url" | "selected" | "redacted" | "time" | "about">>(e: E, a: Audience): E {
  if (!shields(a) || e.redacted) return e;
  const out = { ...e };
  delete out.subtitle;
  delete out.time; // it is said in words with the subtitle
  delete out.about;
  delete out.thumbnail;
  if (out.spark?.label) { const { label: _label, ...spark } = out.spark; out.spark = spark; }
  if (a === "away" || (a === "sharing" && !e.selected)) out.title = rowSummary(e);
  return out;
}

/** The window title for this audience. It shows outside the window (Mission Control, the Window menu, a shared window), so the one on
 *  screen gets no exemption: sharing or away, it is the short line the sidebar gives a row. Beside keeps titles, as the sidebar does. */
export function glanceWindowTitle(title: string, short: string, a: Audience): string {
  return a === "sharing" || a === "away" ? short : title;
}

// ---------------------------------------------------------------- the away card

export interface AwayCounts { requests: number; notices: number }

/** The one line the away card shows: counts only, never what they are. */
export function awayLine(c: AwayCounts): string {
  const parts: string[] = [];
  if (c.requests) parts.push(`${c.requests} ${c.requests === 1 ? "request" : "requests"} waiting`);
  if (c.notices) parts.push(`${c.notices} ${c.notices === 1 ? "notice" : "notices"}`);
  return parts.length ? parts.join(" · ") : "Nothing is waiting.";
}

// ---------------------------------------------------------------- preferences (this device only)

export const GLANCE_PREFS_KEY = "mini.glance.v1";
/** "Treat no input as away after": 0 is never. */
export const AWAY_AFTER_CHOICES: readonly number[] = [0, 2, 5, 10, 15];
export const AWAY_AFTER_DEFAULT = 5;

export interface GlancePrefs { awayAfterMin: number; lastRaised: Exclude<Audience, "you"> }
export const GLANCE_PREFS_DEFAULT: GlancePrefs = { awayAfterMin: AWAY_AFTER_DEFAULT, lastRaised: "beside" };

/** Read what localStorage holds; anything unknown falls back to the default. */
export function parseGlancePrefs(raw: unknown): GlancePrefs {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const after = typeof o.awayAfterMin === "number" && AWAY_AFTER_CHOICES.includes(o.awayAfterMin) ? o.awayAfterMin : AWAY_AFTER_DEFAULT;
  const last = o.lastRaised === "beside" || o.lastRaised === "sharing" || o.lastRaised === "away" ? o.lastRaised : "beside";
  return { awayAfterMin: after, lastRaised: last };
}

export const awayAfterLabel = (m: number) => (m === 0 ? "Never" : `After ${m} minutes`);

/** What Mini can tell by itself today, and what only you can tell it. Shown in Settings and the band's menu. */
export const DETECTED_NOTE = "Mini notices by itself when it is locked, when Presenting is on, and when there has been no input in its window for the time you choose. It can't see another app sharing your screen or someone sitting beside you, so those two are yours to set.";
