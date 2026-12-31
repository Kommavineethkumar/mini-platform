// Pure logic shared by the Remote UI and its worker: which app the Touch Bar follows, how an app's actions are laid
// out, the forms generated from action schemas, pins, and the status line / widget the worker returns.
// No SDK imports here: the worker bundle must stay dependency-free.
import { readAbout, type ReminderAbout } from "@mini/types/reminderAbout";
import { readDays, readRepeats, repeatSaid, type Repeats } from "@mini/types/reminderDays";
import {
  REMOTE_APP_ID,
  type RemoteActionSchema,
  type RemoteAgentRun,
  type RemoteAppDescriptor,
  type RemoteLiveActivity,
  type RemoteSnapshot,
  type RemoteTopbarAction,
} from "./protocol";
import { takeDigest } from "./sayland";
import { takeHandDigest } from "./remotehand";
import { takeRunCardDigest } from "./runcard";
import { takeToPhone } from "./tophone";
import { takeTodayDigest } from "./today";
import { takePadDigest } from "./phonepad";
import { takeStatusDigest } from "./mystatus";
import { takeCheckinDigest } from "./checkinpad";
import { takeMatesDigest } from "./mates";
import { takeChangesDigest } from "./changes";
import { takeUpdatesDigest } from "./pageupdates";
import { takeShelfDigest } from "./teamshelf";
import { takeTeamDigest } from "./teamcard";

export const AGENT_APP_ID = "dev.mini.agent";
export const TERMINAL_APP_ID = "dev.mini.terminal";
export const FILES_APP_ID = "dev.mini.files";

export const PREFS_KEY = "remote.prefs";
export const RELAY_PREFS_KEY = "remote.prefs.relay";
export const PINS_KEY = "remote.pins";
export const SUMMARY_KEY = "remote.summary";

/** At most this many pins per app, and this many apps with pins. */
export const MAX_PINS_PER_APP = 12;
export const MAX_PINNED_APPS = 60;
export const STATUS_MAX_CHARS = 24;

// ---------------------------------------------------------------- small helpers

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** An error with the code a program is told it by (docs/dev/CONVENTIONS.md). */
export const failWith = (code: "invalid_input" | "not_found" | "conflict", message: string): Error => Object.assign(new Error(message), { code });

/** Cut to `n` characters (by code point), ending with an ellipsis when cut. */
export function clip(text: string, n: number): string {
  const chars = [...text];
  return chars.length <= n ? text : chars.slice(0, Math.max(1, n - 1)).join("").trimEnd() + "…";
}

/** "notes.create.v1" -> "Notes create". */
export function prettyAction(id: string): string {
  const parts = id.replace(/\.v\d+$/i, "").split(/[._-]+/).filter(Boolean);
  const s = parts.join(" ");
  return s ? s[0].toUpperCase() + s.slice(1) : id;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "4:05" / "1:02:03" for a countdown. */
export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** What an entry's clock says now, as on the computer: what is left, how long it has run, or where a paused one stands. Null when it has none. */
export function activityClock(a: Pick<RemoteLiveActivity, "kind" | "startedAt" | "endsAt" | "compact">, now: number): string | null {
  if (a.endsAt) return fmtCountdown(a.endsAt - now);
  if (a.compact?.text) return a.kind === "timer" ? a.compact.text : null;
  return countsUp(a) ? fmtCountdown(Math.floor(Math.max(0, now - a.startedAt!) / 1000) * 1000) : null;
}
const countsUp = (a: Pick<RemoteLiveActivity, "kind" | "startedAt">): boolean => !!a.startedAt && ["timer", "recording", "call"].includes(a.kind);
/** Whether that clock moves by itself. */
export const clockMoves = (a: Pick<RemoteLiveActivity, "kind" | "startedAt" | "endsAt" | "compact">): boolean => !!a.endsAt || (countsUp(a) && !a.compact?.text);

export const REMINDER_SET = "platform.reminder.set.v1";
/** The lengths a phone offers for a timer, in minutes. */
export const TIMER_MINUTES = [5, 10, 15, 25, 45, 60] as const;
export const timerLength = (minutes: number): string => (minutes % 60 ? `${minutes} min` : `${minutes / 60} h`);
/** A timer is a reminder that comes once. One with no name says what it was when it ends, as one set in Mini's search bar does. */
export function timerInput(minutes: number, name: string, now = Date.now()): { text: string; at: string } {
  const text = [...name.replace(/\s+/g, " ").trim()].slice(0, 80).join("");
  return { text: text || `${minutes % 60 ? `${minutes}-minute` : `${minutes / 60}-hour`} timer is up`, at: new Date(now + minutes * 60_000).toISOString() };
}

export const REMINDER_LIST = "platform.reminder.list.v1", REMINDER_REMOVE = "platform.reminder.remove.v1";
/** A reminder kept on the computer. `repeat`: the computer's words for how it repeats, null for one that comes once. */
export interface PhoneReminder { id: string; text: string; repeat: string | null; at: number | null; every?: string; daily?: string; days?: number[]; repeats?: Repeats; day?: number; timeZone?: string; about?: ReminderAbout }
/** The answer of `platform.reminder.list.v1`, soonest first. */
export function readReminders(out: unknown): PhoneReminder[] {
  const list = isObj(out) && Array.isArray(out.reminders) ? out.reminders : [];
  return list.flatMap((r: unknown) => (isObj(r) && typeof r.id === "string" && r.id && typeof r.text === "string"
    ? [{ id: r.id, text: r.text, repeat: r.when === "Once" ? null : typeof r.when === "string" && r.when ? r.when : "Repeats", at: typeof r.nextAt === "number" ? r.nextAt : null,
      ...(typeof r.every === "string" ? { every: r.every } : {}), ...(typeof r.daily === "string" ? { daily: r.daily, ...(readDays(r.days) ? { days: readDays(r.days) } : {}) } : {}),
      ...(readRepeats(r.repeats) ? { repeats: readRepeats(r.repeats), ...(typeof r.day === "number" ? { day: r.day } : {}), ...(typeof r.timeZone === "string" ? { timeZone: r.timeZone } : {}) } : {}), ...(readAbout(r.about) ? { about: readAbout(r.about) } : {}) }] : []))
    .sort((a, b) => (a.at ?? Number.POSITIVE_INFINITY) - (b.at ?? Number.POSITIVE_INFINITY));
}
/** What sets a reminder again as it was, or null when it cannot be. A daily one keeps the zone it was set in, wherever the phone is. */
export function putBackInput(r: PhoneReminder): Record<string, unknown> | null {
  const input = whenInput(r);
  return input && r.about ? { ...input, about: r.about } : input;
}
function whenInput(r: PhoneReminder): Record<string, unknown> | null {
  if (!r.repeat) return r.at === null ? null : { id: r.id, text: r.text, at: new Date(r.at).toISOString() };
  if (r.every) return { id: r.id, text: r.text, every: r.every };
  if (r.repeats) return r.at === null ? null : { id: r.id, text: r.text, at: new Date(r.at).toISOString(), repeats: r.repeats, ...(r.day ? { day: r.day } : {}), ...(r.timeZone ? { timeZone: r.timeZone } : {}) };
  const t = /^(\d\d):(\d\d)$/.exec(r.daily ?? "");
  if (!t || r.at === null) return null;
  const next = new Date(r.at), off = Number(t[1]) * 60 + Number(t[2]) - (next.getUTCHours() * 60 + next.getUTCMinutes());
  return { id: r.id, text: r.text, daily: r.daily, ...(r.days ? { days: r.days } : {}), tzOffsetMinutes: off > 840 ? off - 1440 : off < -720 ? off + 1440 : off };
}
const dayOf = (t: number, days = 0, hour = 0): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime(); };
const clockOf = (t: number): string => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** "Today, 5:00 PM", "Tomorrow, 9:00 AM", "Fri, Mar 6, 5:00 PM"; one that has been, "Yesterday, 11:00 PM". */
export function momentLabel(at: number, now = Date.now()): string {
  const day = at >= dayOf(now, -1) && at < dayOf(now) ? "Yesterday" : at >= dayOf(now) && at < dayOf(now, 1) ? "Today" : at >= dayOf(now, 1) && at < dayOf(now, 2) ? "Tomorrow" : new Date(at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  return `${day}, ${clockOf(at)}`;
}
/** When a reminder shows, as the Reminders page on the computer says it. */
export function reminderWhen(r: PhoneReminder, now = Date.now()): string {
  if (!r.repeat) return r.at === null ? "" : momentLabel(r.at, now);
  return r.at === null ? r.repeat : repeatSaid(r, r.at, clockOf) ?? `${r.repeat}, next ${clockOf(r.at)}`;
}
export type HowOften = "once" | "day" | "week" | "month" | "year";
export const HOW_OFTEN: readonly (readonly [HowOften, string])[] = [["once", "Once"], ["day", "Every day"], ["week", "Every week"], ["month", "Every month"], ["year", "Every year"]];
/** What sets a reminder for a moment picked on the phone, and what the phone says about it. The time stays the phone's own. */
export function reminderInput(text: string, at: number, often: HowOften): { input: Record<string, unknown>; said: string } {
  const d = new Date(at), p = (n: number) => String(n).padStart(2, "0"), iso = d.toISOString();
  if (often === "once") return { input: { text, at: iso }, said: momentLabel(at).replace(/^To/, "to") };
  if (often === "month" || often === "year") return { input: { text, at: iso, repeats: often, timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone }, said: (repeatSaid({ repeats: often }, at, clockOf) ?? "").replace(/^E/, "e") };
  const daily = `${p(d.getHours())}:${p(d.getMinutes())}`, days = often === "week" ? [d.getDay()] : undefined;
  return { input: { text, daily, ...(days ? { days } : {}), tzOffsetMinutes: -d.getTimezoneOffset() }, said: (repeatSaid({ daily, days }, at, clockOf) ?? "").replace(/^E/, "e") };
}
/** The moments offered at one press: this evening while it is still ahead, and tomorrow morning. */
export function moments(now = Date.now()): { label: string; at: number }[] {
  const evening = dayOf(now, 0, 18), morning = dayOf(now, 1, 9);
  return [...(evening - now > 60 * 60_000 ? [{ label: "This evening", at: evening }] : []), { label: "Tomorrow morning", at: morning }];
}
/** A date field's own words for a moment, in the phone's zone. */
export const fieldTime = (t: number): string => { const d = new Date(t), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

/** A timer or reminder whose time came while the phone was open, by the name it had while it ran. */
export interface WentOffOne { key: string; title: string; at: number }
/** What the computer keeps it under, or null for another app's timer. */
export const wentId = (w: Pick<WentOffOne, "key">): string | null => (/^core\.timer\/([\w.-]{1,40})$/.exec(w.key)?.[1] ?? null);
export const REMINDER_MOVE = "platform.reminder.move.v1", REMINDER_DONE = "platform.reminder.done.v1", REMINDER_RESTORE = "platform.reminder.restore.v1";
/** What became of one that came, in the answer of `platform.reminder.list.v1`: it waits there, it was marked as done, or it only comes again by itself. */
export interface CameThere { waits: boolean; done?: { text: string; about?: ReminderAbout }; about?: ReminderAbout }
export function cameThere(out: unknown, id: string): CameThere {
  const find = (key: string) => (isObj(out) && Array.isArray(out[key]) ? (out[key] as unknown[]).filter(isObj).find((x) => x.id === id) : undefined);
  const done = find("done"), about = readAbout((find("came") ?? done ?? find("reminders"))?.about), more = about ? { about } : {};
  return { waits: !!find("came"), ...more, ...(typeof done?.text === "string" && done.text ? { done: { text: done.text, ...more } } : {}) };
}

/** What sets it again. Null for another app's timer, and for one the computer gave no name because someone else may be looking there. */
export function againInput(w: WentOffOne, minutes: number, now = Date.now()): { text: string; at: string } | null {
  if (!w.key.startsWith("core.timer/") || w.title === "Timer") return null;
  return timerInput(minutes, /^\d+-(?:minute|hour) timer$/.test(w.title) ? "" : w.title, now);
}

/** What the phone's first screen lists as running: everything live on the computer, less the Agent's runs when each has its own card. */
export function runningNow(s: RemoteSnapshot, runCards: boolean): RemoteLiveActivity[] {
  return s.shell.activities.filter((a) => !(runCards && a.appId === AGENT_APP_ID && a.kind === "agent"));
}

/** Inline SVG as an `<img>` source. Never inserted as markup, so it cannot run script; null when it is not plausibly an SVG. */
export function iconDataUrl(svg: string | undefined | null): string | null {
  if (typeof svg !== "string") return null;
  const t = svg.trim();
  if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(t) || t.length > 8192) return null;
  return `data:image/svg+xml;utf8,${encodeURIComponent(t)}`;
}

export function emptySnapshot(): RemoteSnapshot {
  return {
    version: 1, at: 0,
    viewer: { scope: "host", relaySession: null },
    host: { version: "", role: "", port: 0 },
    context: { workspace: "" },
    shell: { activeAppId: null, focusedItemId: null, openViews: [], activities: [], statusItems: [], dnd: { enabled: false }, presenting: false, agentMode: "ask" },
    relayShell: null,
    apps: [], requests: [], sessions: [], agentRuns: [], routines: [], recentActivity: [],
  };
}

/** Fill in what an older or partial snapshot leaves out, so the UI never trips over a missing list. */
export function normalizeSnapshot(v: unknown): RemoteSnapshot {
  const base = emptySnapshot();
  if (!isObj(v)) return base;
  const s = v as Partial<RemoteSnapshot>;
  const shell: Partial<RemoteSnapshot["shell"]> = isObj(s.shell) ? s.shell : {};
  const list = <T,>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);
  const viewerRaw = isObj(s.viewer) ? s.viewer : null;
  const viewer = viewerRaw
    ? {
        scope: viewerRaw.scope === "relay" ? ("relay" as const) : ("host" as const),
        relaySession: typeof viewerRaw.relaySession === "string" && viewerRaw.relaySession ? viewerRaw.relaySession : null,
      }
    : base.viewer;
  const said = takeDigest(list<RemoteSnapshot["shell"]["statusItems"][number]>(shell.statusItems));
  const hand = takeHandDigest(said.rest);
  const cards = takeRunCardDigest(hand.rest);
  const pad = takePadDigest(cards.rest);
  const team = takeTeamDigest(pad.rest);
  const mystatus = takeStatusDigest(team.rest);
  const mates = takeMatesDigest(mystatus.rest);
  const checkin = takeCheckinDigest(mates.rest);
  const changes = takeChangesDigest(checkin.rest);
  const shelf = takeShelfDigest(changes.rest);
  const pages = takeUpdatesDigest(shelf.rest);
  const held = takeToPhone(pages.rest);
  const day = takeTodayDigest(held.rest);
  const status = { rest: day.rest, today: day.digest, tophone: held.digest, digest: hand.digest, sayland: said.digest, runcard: cards.digest, phonepad: pad.digest, team: team.digest, mystatus: mystatus.digest, mates: mates.digest, checkin: checkin.digest, changes: changes.digest, shelf: shelf.digest, pageupdates: pages.digest };
  const relayRaw = isObj(s.relayShell) ? s.relayShell : null;
  const relayShell = relayRaw && typeof relayRaw.relaySession === "string" && relayRaw.relaySession
    ? {
        relaySession: relayRaw.relaySession,
        activeAppId: typeof relayRaw.activeAppId === "string" && relayRaw.activeAppId ? relayRaw.activeAppId : null,
        focusedItemId: typeof relayRaw.focusedItemId === "string" && relayRaw.focusedItemId ? relayRaw.focusedItemId : null,
        openViews: list<RemoteSnapshot["shell"]["openViews"][number]>(relayRaw.openViews),
        followHostApps: relayRaw.followHostApps === true,
      }
    : null;
  return {
    ...base, ...s,
    version: 1,
    at: typeof s.at === "number" ? s.at : Date.now(),
    viewer,
    host: { ...base.host, ...(isObj(s.host) ? s.host : {}) },
    context: { ...base.context, ...(isObj(s.context) ? s.context : {}) },
    shell: {
      ...base.shell, ...shell,
      openViews: list(shell.openViews), activities: list(shell.activities), statusItems: status.rest,
      dnd: isObj(shell.dnd) ? { enabled: !!shell.dnd.enabled, until: shell.dnd.until ?? null } : base.shell.dnd,
      agentMode: shell.agentMode === "read" || shell.agentMode === "full" || shell.agentMode === "ask" ? shell.agentMode : "ask",
      presenting: !!shell.presenting,
    },
    relayShell,
    apps: list<RemoteAppDescriptor>(s.apps).filter((a) => isObj(a) && typeof a.id === "string").map((a) => ({
      ...a,
      name: a.name || a.id,
      views: list(a.views), topbarActions: list(a.topbarActions), proactiveAlerts: list(a.proactiveAlerts), actions: list(a.actions),
      widgets: list(a.widgets), settingsSchema: list(a.settingsSchema), settingsValues: isObj(a.settingsValues) ? a.settingsValues : {},
    })),
    requests: list(s.requests), sessions: list(s.sessions), agentRuns: list(s.agentRuns), routines: list(s.routines), recentActivity: list(s.recentActivity),
    sayland: status.sayland,
    remotehand: status.digest,
    runcard: status.runcard,
    tophone: status.tophone,
    today: status.today,
    phonepad: status.phonepad,
    team: status.team, mystatus: status.mystatus, mates: status.mates, checkin: status.checkin, changes: status.changes, shelf: status.shelf, pageupdates: status.pageupdates,
  };
}

// ---------------------------------------------------------------- focus target

export type FollowSource = "host" | "relay";

export interface FocusPref {
  /** The app Remote is locked onto when not following. */
  appId: string | null;
  followActive: boolean;
  /** Which shell's active app to follow when `followActive` is true: the host machine ("host", default) or Mini Relay ("relay"). */
  followSource?: FollowSource;
}

const withSource = (base: { appId: string | null; followActive: boolean }, source?: FollowSource): FocusPref =>
  source === "relay" ? { ...base, followSource: "relay" } : base;

export function normalizePref(v: unknown, followByDefault = true, defaultSource: FollowSource = "host"): FocusPref {
  if (!isObj(v)) return withSource({ appId: null, followActive: followByDefault }, defaultSource);
  const appId = typeof v.appId === "string" && v.appId && v.appId !== REMOTE_APP_ID ? v.appId : null;
  const followActive = typeof v.followActive === "boolean" ? v.followActive : followByDefault;
  const followSource: FollowSource = v.followSource === "relay" || v.followSource === "host" ? v.followSource : defaultSource;
  return withSource({ appId, followActive: followActive || !appId }, followSource);
}

/** Why `remote.focus.v1` cannot be done, or null: an app that is not there would leave Remote on another one, answered as done. */
export function focusRefused(apps: readonly RemoteAppDescriptor[], input: unknown): Error | null {
  const id = isObj(input) && input.followActive !== true ? input.appId : undefined;
  if (id === undefined || id === null) return null;
  if (typeof id !== "string" || !id) return failWith("invalid_input", '"appId" must be an app id such as dev.mini.notes, or null');
  if (id === REMOTE_APP_ID) return failWith("invalid_input", "Remote cannot control itself. Give another app as appId.");
  return apps.length && !apps.some((a) => a.id === id && hasControls(a)) ? failWith("not_found", `No app here has the id ${id}.`) : null;
}

/** Apply the `remote.focus.v1` input to a preference. */
export function applyFocusInput(pref: FocusPref, input: unknown): FocusPref {
  const i = isObj(input) ? input : {};
  const followSource: FollowSource = i.followSource === "relay" || i.followSource === "host" ? i.followSource : (pref.followSource ?? "host");
  if (i.followActive === true) return withSource({ appId: pref.appId, followActive: true }, followSource);
  if (typeof i.appId === "string" && i.appId && i.appId !== REMOTE_APP_ID) return withSource({ appId: i.appId, followActive: i.followActive === true }, followSource);
  if (i.appId === null || i.followActive === false) {
    return i.followActive === false && pref.appId
      ? withSource({ appId: pref.appId, followActive: false }, followSource)
      : withSource({ appId: null, followActive: true }, followSource);
  }
  if (i.followSource === "relay" || i.followSource === "host") return withSource({ appId: pref.appId, followActive: true }, followSource);
  return pref;
}

export interface Target {
  app: RemoteAppDescriptor | null;
  /** true while following the active app (the "Auto" badge); false when locked onto a chosen app ("Pinned"). */
  following: boolean;
  /** Which shell Touch Bar / Remote follows while `following` is true. */
  source: FollowSource;
}

/** Something to control: a screen, an action or a setting. A theme has none of them. */
const hasControls = (a: RemoteAppDescriptor) => !!(a.views?.length || a.actions?.length || a.topbarActions?.length || a.widgets?.length || a.settingsSchema?.length);
/** Controllable apps: everything with something to control, except Remote itself. */
export const controllableApps = (s: RemoteSnapshot) => s.apps.filter((a) => a.id !== REMOTE_APP_ID && hasControls(a));

/**
 * Which app the Touch Bar controls. A locked app wins while it is installed. Otherwise the chosen shell's
 * (`host` or `relay`) active app, then its focused open view, then any open view, falling back to the other shell
 * if empty, then the first installed app. Remote never targets itself.
 */
export function resolveTarget(s: RemoteSnapshot, pref: FocusPref): Target {
  const apps = controllableApps(s);
  const byId = (id: string | null | undefined) => (id && id !== REMOTE_APP_ID ? apps.find((a) => a.id === id) ?? null : null);
  const source: FollowSource = pref.followSource === "relay" && s.relayShell ? "relay" : "host";
  if (!pref.followActive) {
    const locked = byId(pref.appId);
    if (locked) return { app: locked, following: false, source };
  }
  const primary = source === "relay" && s.relayShell ? s.relayShell : s.shell;
  const secondary = source === "relay" ? s.shell : s.relayShell;
  const pickFrom = (sh: { activeAppId: string | null; openViews: RemoteSnapshot["shell"]["openViews"] } | null | undefined) => {
    if (!sh) return null;
    const views = sh.openViews.filter((v) => v.appId !== REMOTE_APP_ID);
    return byId(sh.activeAppId) ?? byId(views.find((v) => v.focused)?.appId) ?? byId(views[0]?.appId) ?? null;
  };
  const active = pickFrom(primary)
    ?? pickFrom(secondary)
    ?? apps.find((a) => a.id === AGENT_APP_ID)
    ?? apps[0]
    ?? null;
  return { app: active, following: true, source };
}

// ---------------------------------------------------------------- actions

/** Required input keys of a JSON schema (an action's `input`). */
export function requiredKeys(schema: unknown): string[] {
  if (!isObj(schema) || !Array.isArray(schema.required)) return [];
  return schema.required.filter((k): k is string => typeof k === "string");
}

export function hasInputs(schema: unknown): boolean {
  return isObj(schema) && isObj(schema.properties) && Object.keys(schema.properties).length > 0;
}

/**
 * An action made for an agent to fill in, like "Fire a bot trigger": it changes something, every input is optional on paper, and
 * the app says nothing of what it will do. Pressed with nothing filled in it would fail or do nothing, so it asks first.
 */
const wantsDetails = (a: Pick<RemoteActionSchema, "input" | "sideEffect" | "handler" | "previewed">) =>
  a.previewed === false && a.handler === "worker" && a.sideEffect !== "none" && hasInputs(a.input);

/** One tap runs it: there is nothing to fill in first. */
export const runsAtOnce = (a: Pick<RemoteActionSchema, "input" | "sideEffect" | "handler" | "previewed">) =>
  requiredKeys(a.input).length === 0 && !wantsDetails(a);

/** Actions Remote does not offer as buttons: widget feeds, launcher lists and status lines are read by the shell, not pressed. */
export function isFeedAction(app: RemoteAppDescriptor, a: RemoteActionSchema): boolean {
  if (app.widgets.some((w) => w.action === a.id)) return true;
  return a.sideEffect === "none" && (/\.(widget|launcher)\./i.test(a.id) || /\.status\.v\d+$/i.test(a.id));
}

/** An action an agent reads from ("List notes", "Read terminal output"). Pressed by a person, it would seem to do nothing. */
export const isReader = (a: Pick<RemoteActionSchema, "sideEffect" | "handler" | "title">) =>
  a.sideEffect === "none" && (a.handler === "worker" || /^(list|read) /i.test(a.title));

/** Titles that begin something: "Add a bill", "Start a new note", "Open a new tab". */
const STARTS = /^(add|ask|create|draw|draft|find|join|log|make|new|open|plan|post|record|save|say|search|set|start|take|write)\b/i;
/** A required input a person has no way to know or type: an item's id, a list, a whole document. */
const cannotType = (schema: unknown) => {
  const props = isObj(schema) && isObj(schema.properties) ? schema.properties : {};
  return requiredKeys(schema).some((k) => /^(id|key|item|doc)s?$|(Id|Ids|Key|Hash|Version)$/.test(k) || ["array", "object"].includes(String((props[k] as { type?: unknown } | undefined)?.type)));
};
/** Made for agents or for tidying up, whatever its first word: it reads, takes something back, or is about files and setup. */
const NOT_FOR_THE_BAR = /^(read|get|list|fetch|import|export|take (back|off|something off)|set how|choose the|change the currency|trigger|set my name|delete|remove|stop keeping|bring back|hand a sub-task|register|fire)\b|\b(import of|workspace file|in its code|bot state)\b|\(.* name\)$/i;
const NOT_EVERYDAY = 4;
/**
 * How soon a person would want an action on the bar, 0 first. The host's list is written for agents, in the app's own order, so
 * "Read one event" and "Delete a chore" stand among the few things somebody opens an app for.
 */
export function everydayRank(a: Pick<RemoteActionSchema, "title" | "input" | "sideEffect" | "handler" | "previewed">): number {
  if (a.sideEffect === "destructive" || cannotType(a.input) || NOT_FOR_THE_BAR.test(a.title)) return NOT_EVERYDAY;
  // What only reads is of use on a screen (an app's own "Open search"), not as an answer nobody sees.
  if (a.sideEffect === "none" && (a.handler !== "ui" || isReader(a))) return NOT_EVERYDAY;
  // One the app's worker runs with nothing to say is mostly made for a schedule ("Send the morning reminder"): it only fills room.
  if (a.handler !== "ui" && runsAtOnce(a)) return 3;
  // The one word people come with goes before the rest: "Ask Mini's agent" before "Create an agent bot".
  if (/^(add|ask|write|post|say)\b/i.test(a.title)) return 0;
  return STARTS.test(a.title) ? 0.5 : runsAtOnce(a) ? 1 : 2;
}

export interface TopbarEntry { topbar: RemoteTopbarAction; action?: RemoteActionSchema }

export interface ActionLayout {
  /** The app's top-bar actions, shown ones first. */
  topbar: TopbarEntry[];
  /** The person's pinned actions for this app, in pin order. */
  pinned: RemoteActionSchema[];
  /** Other actions that need nothing: one tap. */
  quick: RemoteActionSchema[];
  /** One-tap actions that only hand data to whoever asked, like "List notes": nothing changes on screen, so they come last. */
  readers: RemoteActionSchema[];
  /** Actions that need input: a form first. */
  inputs: RemoteActionSchema[];
  /** Of the quick and input ones, what a person would press first, best first: it needs no id, deletes nothing, and changes something. */
  everyday: RemoteActionSchema[];
  /** Every pressable action (pinned, quick and input ones), for the deck's full list: what a person would start with first. */
  all: RemoteActionSchema[];
}

export type Pins = Record<string, string[]>;

export function normalizePins(v: unknown): Pins {
  const out: Pins = {};
  if (!isObj(v)) return out;
  for (const [app, ids] of Object.entries(v)) {
    if (!Array.isArray(ids)) continue;
    const clean = [...new Set(ids.filter((x): x is string => typeof x === "string" && !!x))].slice(0, MAX_PINS_PER_APP);
    if (clean.length) out[app] = clean;
  }
  return out;
}

/**
 * `next` with what of the stored pins cannot be read, so that a change never takes it away. Throws when that is all of them, or the pins
 * of an app that is being changed.
 */
export function pinsOver(raw: unknown, next: Pins): Pins {
  if (raw === undefined || raw === null) return next;
  const unread = () => failWith("conflict", "Your pinned actions could not be read. Nothing was changed, and what was kept is still there. An update of Mini may bring them back.");
  if (!isObj(raw)) throw unread();
  const odd = Object.entries(raw).filter(([, ids]) => ids !== null && !Array.isArray(ids));
  if (odd.some(([app]) => next[app])) throw unread();
  return { ...next, ...Object.fromEntries(odd) as Pins };
}

/** Pin (or unpin) one action. Returns a new map; the newest pin goes last. */
export function togglePin(pins: Pins, appId: string, actionId: string, pinned?: boolean): Pins {
  const cur = pins[appId] ?? [];
  const has = cur.includes(actionId);
  const want = pinned ?? !has;
  const next: Pins = { ...pins };
  if (want && !has) {
    if (cur.length >= MAX_PINS_PER_APP) throw failWith("conflict", `At most ${MAX_PINS_PER_APP} pins per app. Unpin one first.`);
    if (!pins[appId] && Object.keys(pins).length >= MAX_PINNED_APPS) throw failWith("conflict", "Too many apps have pins. Unpin some first.");
    next[appId] = [...cur, actionId];
  } else if (!want && has) {
    const left = cur.filter((x) => x !== actionId);
    if (left.length) next[appId] = left;
    else delete next[appId];
  }
  return next;
}

export function categorizeActions(app: RemoteAppDescriptor | null, pins: Pins = {}): ActionLayout {
  if (!app) return { topbar: [], pinned: [], quick: [], readers: [], inputs: [], everyday: [], all: [] };
  const byId = new Map(app.actions.map((a) => [a.id, a]));
  const topbar = [...app.topbarActions.filter((t) => !t.hidden), ...app.topbarActions.filter((t) => t.hidden)].map((t) => ({ topbar: t, action: byId.get(t.action) }));
  const pinIds = pins[app.id] ?? [];
  const pinned = pinIds.map((id) => byId.get(id)).filter((a): a is RemoteActionSchema => !!a);
  const pressable = app.actions.filter((a) => !isFeedAction(app, a));
  const onBar = new Set(topbar.filter((t) => !t.topbar.input || Object.keys(t.topbar.input).length === 0).map((t) => t.topbar.action));
  const pinnedSet = new Set(pinned.map((a) => a.id));
  const rest = pressable.filter((a) => !pinnedSet.has(a.id));
  const oneTap = rest.filter((a) => runsAtOnce(a) && !onBar.has(a.id));
  const quick = oneTap.filter((a) => !isReader(a));
  const readers = oneTap.filter(isReader);
  const inputs = rest.filter((a) => !runsAtOnce(a));
  const ranked = rest.filter((a) => everydayRank(a) < NOT_EVERYDAY);
  const everyday = ranked.filter((a) => quick.includes(a) || inputs.includes(a)).sort((a, b) => everydayRank(a) - everydayRank(b));
  const later = rest.filter((a) => !everyday.includes(a));
  return { topbar, pinned, quick, readers, inputs, everyday, all: [...pinned, ...everyday, ...later.filter((a) => a.sideEffect !== "none"), ...later.filter((a) => a.sideEffect === "none")] };
}

/** Should pressing it ask first? Destructive and external actions always do, and a top-bar action that says so. */
export function needsConfirm(a: Pick<RemoteActionSchema, "sideEffect"> | undefined, topbar?: Pick<RemoteTopbarAction, "confirm">): string | null {
  if (topbar?.confirm) return topbar.confirm;
  if (a?.sideEffect === "destructive") return "This can't be undone. Run it?";
  if (a?.sideEffect === "external") return "This reaches outside Mini. Run it?";
  return null;
}

// ---------------------------------------------------------------- schema forms

export type FieldType = "string" | "text" | "number" | "integer" | "boolean" | "enum" | "json" | "list";

export interface FormField {
  key: string;
  path?: string[];
  itemType?: "string" | "number";
  type: FieldType;
  title: string;
  description?: string;
  required: boolean;
  default?: unknown;
  options?: string[];
  /** The options that are numbers for the app. */
  numbers?: string[];
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
}

export type FormValues = Record<string, string | boolean>;

function typeOf(p: Record<string, unknown>): string | undefined {
  const t = p.type;
  if (typeof t === "string") return t;
  if (Array.isArray(t)) return t.find((x) => typeof x === "string" && x !== "null") as string | undefined;
  return undefined;
}

/** What a program says of the state it saw, so that a write is refused when it changed since. A person has nothing to put there. */
const FOR_PROGRAMS = /^expected(Workspace|Mark|Revision|Routine|State|Timer|TrashedAt|UpdatedAt|Digest|Presets)$/;
/** How the apps say of a field that Mini fills it in ("Kin" is what Mini calls where a thing came from). */
const BY_MINI = /^(filled in by mini\b|mini fills this in\b|kin:)/i;

/** The form for an action's input schema: strings, numbers, integers, booleans and enums; objects and arrays as JSON. */
export function schemaFields(schema: unknown, depth = 0): FormField[] {
  if(depth>8)return [];
  if (!isObj(schema) || !isObj(schema.properties)) return [];
  const req = new Set(requiredKeys(schema));
  const out: FormField[] = [];
  for (const [key, raw] of Object.entries(schema.properties)) {
    if (!isObj(raw) || ["__proto__","prototype","constructor"].includes(key)) continue;
    if ((FOR_PROGRAMS.test(key) || (typeof raw.description === "string" && BY_MINI.test(raw.description))) && !req.has(key)) continue;
    const t = typeOf(raw);
    if(t === "object" && isObj(raw.properties)) {
      for(const child of schemaFields(raw,depth+1)) out.push({...child,key:`${key}.${child.key}`,path:[key,...(child.path??[child.key])],title:`${typeof raw.title==="string"?raw.title:prettyAction(key)} / ${child.title}`,required:req.has(key)&&child.required});
      continue;
    }
    const base = {
      key, required: req.has(key),
      title: typeof raw.title === "string" && raw.title ? raw.title : prettyAction(key).replace(/([a-z])([A-Z])/g, "$1 $2"),
      ...(typeof raw.description === "string" ? { description: raw.description } : {}),
      ...(raw.default !== undefined ? { default: raw.default } : {}),
    };
    if (Array.isArray(raw.enum) && raw.enum.every((x) => typeof x === "string" || typeof x === "number")) {
      const numbers = raw.enum.filter((x) => typeof x === "number").map(String);
      out.push({ ...base, type: "enum", options: raw.enum.map(String), ...(numbers.length ? { numbers } : {}) });
    } else if (t === "boolean") {
      out.push({ ...base, type: "boolean" });
    } else if (t === "number" || t === "integer") {
      out.push({ ...base, type: t, ...(typeof raw.minimum === "number" ? { min: raw.minimum } : {}), ...(typeof raw.maximum === "number" ? { max: raw.maximum } : {}) });
    } else if (t === "string" || t === undefined) {
      const long = typeof raw.maxLength === "number" ? raw.maxLength > 200 : /prompt|text|body|content|message|instructions|notes?$/i.test(key);
      out.push({ ...base, type: long ? "text" : "string", ...(typeof raw.minLength === "number" ? { minLength: raw.minLength } : {}), ...(typeof raw.maxLength === "number" ? { maxLength: raw.maxLength } : {}) });
    } else if(t === "array" && isObj(raw.items) && (raw.items.type === "string" || raw.items.type === "number")) {
      out.push({...base,type:"list",itemType:raw.items.type});
    } else if (t === "object" || t === "array") {
      out.push({ ...base, type: "json" });
    }
  }
  // Required first, in schema order.
  return [...out.filter((f) => f.required), ...out.filter((f) => !f.required)];
}

/** Starting values: each field's default, or empty. */
export function initialValues(fields: FormField[], seed: Record<string, unknown> = {}): FormValues {
  const v: FormValues = {};
  for (const f of fields) {
    let nested:unknown=seed;
    for(const key of f.path??[f.key])nested=isObj(nested)?nested[key]:undefined;
    const d = nested ?? f.default;
    if (f.type === "boolean") v[f.key] = d === true;
    else if(f.type === "list") v[f.key]=Array.isArray(d)?d.join("\n"):"";
    else if (f.type === "json") v[f.key] = d === undefined ? "" : JSON.stringify(d);
    else v[f.key] = d === undefined || d === null ? "" : String(d);
  }
  return v;
}

export type CoerceResult = { ok: true; input: Record<string, unknown> } | { ok: false; errors: Record<string, string> };

/** Check the form against the schema and turn it into the action's input. Empty optional fields are left out. */
export function coerceForm(fields: FormField[], values: FormValues): CoerceResult {
  const input: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const raw = values[f.key];
    if (f.type === "boolean") {
      if (raw === true || raw === "true") input[f.key] = true;
      else if (raw === false || raw === "false") { if (f.required || f.default !== undefined) input[f.key] = false; }
      continue;
    }
    const s = typeof raw === "string" ? raw : raw === undefined ? "" : String(raw);
    const text = f.type === "text" ? s : s.trim();
    if (!text.trim()) {
      if (f.required) errors[f.key] = `${f.title} is required`;
      continue;
    }
    switch (f.type) {
      case "number":
      case "integer": {
        const n = Number(text);
        if (!Number.isFinite(n)) { errors[f.key] = `${f.title} must be a number`; break; }
        if (f.type === "integer" && !Number.isInteger(n)) { errors[f.key] = `${f.title} must be a whole number`; break; }
        if (f.min !== undefined && n < f.min) { errors[f.key] = `${f.title} must be at least ${f.min}`; break; }
        if (f.max !== undefined && n > f.max) { errors[f.key] = `${f.title} must be at most ${f.max}`; break; }
        input[f.key] = n;
        break;
      }
      case "enum":
        if (f.options && !f.options.includes(text)) { errors[f.key] = `${f.title} must be one of ${f.options.join(", ")}`; break; }
        input[f.key] = f.numbers?.includes(text) ? Number(text) : text;
        break;
      case "list": {
        const items=text.split("\n").map(line=>line.trim()).filter(Boolean);
        if(f.itemType==="number") {const numbers=items.map(Number);if(numbers.some(n=>!Number.isFinite(n)))errors[f.key]="Enter one number per line";else input[f.key]=numbers;}
        else input[f.key]=items;
        break;
      }
      case "json":
        try { input[f.key] = JSON.parse(text); } catch { errors[f.key] = `${f.title} must be valid JSON`; }
        break;
      default:
        if (f.minLength !== undefined && [...text].length < f.minLength) { errors[f.key] = `${f.title} is too short`; break; }
        if (f.maxLength !== undefined && [...text].length > f.maxLength) { errors[f.key] = `${f.title} must be at most ${f.maxLength} characters`; break; }
        input[f.key] = text;
    }
  }
  if(Object.keys(errors).length)return {ok:false,errors};
  const nested:Record<string,unknown>={};
  for(const f of fields) {
    if(!(f.key in input))continue;
    const path=f.path??[f.key];
    let target=nested;
    for(const key of path.slice(0,-1)) {if(!isObj(target[key]))target[key]={};target=target[key] as Record<string,unknown>;}
    target[path[path.length-1]]=input[f.key];
  }
  return {ok:true,input:nested};
}

// ---------------------------------------------------------------- live status of the focused app

export interface LiveStatus {
  kind: "agent" | "activity" | "sessions" | "view";
  text: string;
  icon: string;
  tint?: string;
  progress?: number | null;
  endsAt?: number;
  run?: RemoteAgentRun;
  activity?: RemoteLiveActivity;
}

const ACTIVE_RUN = new Set(["running", "paused", "waiting"]);
export const activeRuns = (s: RemoteSnapshot) => s.agentRuns.filter((r) => ACTIVE_RUN.has(r.status) || r.paused);

const PRIORITY: Record<string, number> = { urgent: 3, high: 2, normal: 1, low: 0 };

export function appActivities(s: RemoteSnapshot, appId: string): RemoteLiveActivity[] {
  return s.shell.activities.filter((a) => a.appId === appId).sort((a, b) => (PRIORITY[b.priority ?? "normal"] ?? 1) - (PRIORITY[a.priority ?? "normal"] ?? 1));
}

/** The one-line live status the Touch Bar shows for the focused app, or null when there is nothing live. */
export function liveStatus(s: RemoteSnapshot, app: RemoteAppDescriptor | null, source: FollowSource = "host"): LiveStatus | null {
  if (!app) return null;
  if (app.id === AGENT_APP_ID) {
    const run = activeRuns(s)[0];
    if (run) {
      const paused = run.paused || run.status === "paused";
      const step = run.steps ? `Step ${run.steps}` : paused ? "Paused" : run.status === "waiting" ? "Waiting" : "Running";
      return { kind: "agent", text: paused && run.steps ? `${step} · Paused` : step, icon: "agent", tint: paused ? "warn" : "agent", run };
    }
  }
  const act = appActivities(s, app.id)[0];
  if (act) {
    return {
      kind: "activity", text: act.compact?.text || act.title, icon: act.compact?.icon || act.icon || "zap", tint: act.compact?.tint || act.tint,
      progress: act.progress ?? null, ...(act.endsAt ? { endsAt: act.endsAt } : {}), activity: act,
    };
  }
  const running = s.sessions.filter((x) => x.appId === app.id && x.status === "running");
  if (running.length) {
    const noun = app.id === TERMINAL_APP_ID || running.every((x) => x.kind === "pty" || x.kind === "shell") ? "shell" : "session";
    return { kind: "sessions", text: `${plural(running.length, noun)} running`, icon: noun === "shell" ? "term" : "server", tint: "ok" };
  }
  const views = source === "relay" && s.relayShell
    ? [...s.relayShell.openViews, ...s.shell.openViews]
    : [...s.shell.openViews, ...(s.relayShell?.openViews ?? [])];
  const view = views.find((v) => v.appId === app.id && v.focused) ?? views.find((v) => v.appId === app.id);
  if (view && (view.subtitle || view.title)) return { kind: "view", text: view.subtitle || view.title || "", icon: "window" };
  return null;
}

// ---------------------------------------------------------------- layout

export type Layout = "strip" | "deck" | "mobile";

export function layoutFor(o: { slot?: string | null; width: number; height: number; stripPref?: boolean; link?: boolean }): Layout {
  if (o.link) return "mobile";
  if (o.slot === "dock" || o.height <= 200 || o.stripPref) return "strip";
  if (o.width < 640 && o.slot !== "sidebar-panel") return "mobile";
  return "deck";
}

// ---------------------------------------------------------------- summary, status line, widget (worker)

/** What the UI saves for the worker, so the status line and widget can say something useful without the host. */
export interface RemoteSummary {
  at: number;
  focusedAppId: string | null;
  focusedAppName: string | null;
  followActive: boolean;
  needs: number;
  activities: number;
  devices: number;
  relayConnected: boolean;
  /** "appId/actionId" -> action title, for pinned actions. */
  titles: Record<string, string>;
  /** appId -> app name, for apps with pins. */
  appNames: Record<string, string>;
}

export function summarize(s: RemoteSnapshot, target: Target, pins: Pins, pairing?: { devices?: unknown[]; relayConnected?: boolean } | null, now = Date.now()): RemoteSummary {
  const titles: Record<string, string> = {};
  const appNames: Record<string, string> = {};
  for (const [appId, ids] of Object.entries(pins)) {
    const app = s.apps.find((a) => a.id === appId);
    if (!app) continue;
    appNames[appId] = app.name;
    for (const id of ids) {
      const a = app.actions.find((x) => x.id === id);
      if (a) titles[`${appId}/${id}`] = a.title;
    }
  }
  return {
    at: now, focusedAppId: target.app?.id ?? null, focusedAppName: target.app?.name ?? null, followActive: target.following,
    needs: s.requests.length, activities: s.shell.activities.length, devices: pairing?.devices?.length ?? 0, relayConnected: !!pairing?.relayConnected,
    titles, appNames,
  };
}

export function normalizeSummary(v: unknown): RemoteSummary | null {
  if (!isObj(v)) return null;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
  const strMap = (x: unknown) => (isObj(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => typeof y === "string")) as Record<string, string> : {});
  return {
    at: num(v.at), focusedAppId: typeof v.focusedAppId === "string" ? v.focusedAppId : null, focusedAppName: typeof v.focusedAppName === "string" ? v.focusedAppName : null,
    followActive: v.followActive !== false, needs: num(v.needs), activities: num(v.activities), devices: num(v.devices), relayConnected: v.relayConnected === true,
    titles: strMap(v.titles), appNames: strMap(v.appNames),
  };
}

export interface StatusLine { text: string; icon: string; tint?: "accent" | "ok" | "warn" | "danger"; tooltip?: string }

/** The `remote.status.v1` answer: at most 24 characters, a kit icon, an allowed tint. */
export function statusLine(summary: RemoteSummary | null, pins: Pins = {}, pref?: FocusPref): StatusLine {
  const pinCount = Object.values(pins).reduce((n, ids) => n + ids.length, 0);
  if (summary && summary.needs > 0) {
    const n = summary.needs;
    return { text: clip(`${n} need${n === 1 ? "s" : ""} you`, STATUS_MAX_CHARS), icon: "bell", tint: "warn", tooltip: `${plural(n, "request")} waiting for you. Open Remote to decide.` };
  }
  const name = summary?.focusedAppName;
  const following = summary ? summary.followActive : pref?.followActive ?? true;
  const devices = summary?.devices ?? 0;
  const tooltipBits = [
    name ? `${following ? "Following" : "Pinned to"} ${name}` : "Remote is ready",
    pinCount ? plural(pinCount, "pinned shortcut") : "",
    devices ? `${plural(devices, "phone")} connected` : "",
  ].filter(Boolean);
  if (devices > 0 || summary?.relayConnected) {
    return { text: clip(name ? `Remote · ${name}` : "Remote · Live", STATUS_MAX_CHARS), icon: "qr", tint: "ok", tooltip: tooltipBits.join(" · ") };
  }
  if (name) return { text: clip(`Remote · ${name}`, STATUS_MAX_CHARS), icon: "keyboard", tooltip: tooltipBits.join(" · ") };
  return { text: pinCount ? clip(`Remote · ${plural(pinCount, "pin")}`, STATUS_MAX_CHARS) : "Remote ready", icon: "keyboard", tooltip: tooltipBits.join(" · ") };
}

/** The `remote.widget.status.v1` answer: pinned shortcuts (one tap each) and what needs you. Valid `WidgetData`. */
export function shortcutsWidget(pins: Pins, summary: RemoteSummary | null, now = Date.now()) {
  type Item = { id?: string; title: string; subtitle?: string; icon?: string; badge?: string; tint?: "warn"; open?: { app: string; view?: string }; action?: { id: string; label: string } };
  const items: Item[] = [];
  const needs = summary?.needs ?? 0;
  if (needs > 0) items.push({ id: "needs", title: `${needs} need${needs === 1 ? "s" : ""} you`, subtitle: "Decide in Remote", icon: "bell", tint: "warn", open: { app: REMOTE_APP_ID, view: "main" } });
  for (const [appId, ids] of Object.entries(pins)) {
    for (const id of ids) {
      if (items.length >= 12) break;
      items.push({
        id: `${appId}/${id}`, title: clip(summary?.titles[`${appId}/${id}`] ?? prettyAction(id), 60), ...(summary?.appNames[appId] ? { subtitle: summary.appNames[appId] } : {}),
        icon: "pin", action: { id, label: "Run" },
      });
    }
  }
  const pinned = items.length - (needs > 0 ? 1 : 0);
  const glance = needs > 0 ? { text: clip(`${needs} need${needs === 1 ? "s" : ""} you`, STATUS_MAX_CHARS), icon: "bell", tint: "warn" as const } : { text: pinned ? `${pinned} shortcut${pinned === 1 ? "" : "s"}` : "No shortcuts", icon: "keyboard" };
  if (!items.length) {
    return {
      kind: "empty" as const, title: "Remote shortcuts", updatedAt: now, glance,
      empty: { text: "Pin quick actions in Remote to keep them one tap away.", action: { id: "remote.focus.v1", label: "Follow active app", input: { followActive: true } } },
    };
  }
  return {
    kind: "list" as const, title: "Remote shortcuts",
    value: items.length, unit: items.length === 1 ? "shortcut" : "shortcuts",
    items, updatedAt: now, glance,
  };
}

// ---------------------------------------------------------------- pairing links (mobile)

/** The pairing code in a link: `#pair=…`, `#code=…` or `?pair=…`. */
export function pairCodeFrom(loc: { hash?: string; search?: string }): string | null {
  const read = (s: string | undefined) => {
    if (!s) return null;
    const p = new URLSearchParams(s.replace(/^[#?]/, ""));
    const v = p.get("pair") ?? p.get("code");
    return v?.trim() ? v.trim() : null;
  };
  return read(loc.hash) ?? read(loc.search);
}

/** The URL with the pairing code removed (hash and query), so a reload or a screenshot does not leak it. */
export function stripPairCode(loc: { pathname: string; search?: string; hash?: string }): string {
  const q = new URLSearchParams((loc.search ?? "").replace(/^\?/, ""));
  q.delete("pair"); q.delete("code");
  const h = new URLSearchParams((loc.hash ?? "").replace(/^#/, ""));
  h.delete("pair"); h.delete("code");
  const qs = q.toString(), hs = h.toString();
  return `${loc.pathname}${qs ? `?${qs}` : ""}${hs ? `#${hs}` : ""}`;
}

/** A friendly default name for a paired phone: "Mobile Safari", "Android Chrome", … */
export function deviceName(ua: string, platform = ""): string {
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile/i.test(ua));
  const android = /Android/i.test(ua);
  const browser = /EdgA?\//i.test(ua) ? "Edge" : /CriOS|Chrome\//i.test(ua) ? "Chrome" : /FxiOS|Firefox\//i.test(ua) ? "Firefox" : /Safari\//i.test(ua) ? "Safari" : "";
  if (ios) return browser && browser !== "Safari" ? `Mobile ${browser}` : "Mobile Safari";
  if (android) return browser ? `Android ${browser}` : "Android Remote";
  if (/Mobi/i.test(ua)) return browser ? `Mobile ${browser}` : "Mobile Remote";
  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) return browser ? `Mac ${browser}` : "Mobile Remote";
  if (/Win/i.test(platform) || /Windows/i.test(ua)) return browser ? `Windows ${browser}` : "Mobile Remote";
  return "Mobile Remote";
}

/**
 * Whether the desktop lists an installed app that provides `action`. A snapshot that lists no actions at all (not loaded yet, or an
 * older host) says nothing, so the action is tried; once actions are listed, one nobody provides is refused here, before any request,
 * rather than answered with a 404 the host logs as an error.
 */
export function actionProvided(snapshot: Pick<RemoteSnapshot, "apps">, action: string): boolean {
  const listed = snapshot.apps.flatMap((a) => a.actions ?? []);
  return listed.length === 0 || listed.some((a) => a.id === action);
}

/**
 * Plain words for a failure that reached the person. A raw network error ("Failed to fetch", "Load failed", a status line) says
 * nothing about what to do, so it becomes one sentence naming the cause and the next step; a message the host wrote is kept.
 */
export function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const status = (e as { status?: number } | null)?.status;
  if (status === 429) return "Too many tries. Wait a minute, then try again.";
  if (typeof status === "number" && status >= 500) return "Mini hit a problem on your computer. Try again in a moment.";
  const network = e instanceof TypeError || (e as { code?: string } | null)?.code === "network_error" || /failed to fetch|load failed|networkerror|network request failed|timed? ?out|aborted|econn|socket/i.test(raw);
  if (network || !raw.trim()) return "Can't reach your computer. Check that Mini is open and awake, and that this phone is online, then try again.";
  if (/^Request failed \(\d+\)$/.test(raw)) return "Mini couldn't finish that. Try again in a moment.";
  return raw;
}

/** Why a command has nobody to do it: its app is not there, or is turned off. `here`: Remote inside Mini, not on a phone. */
export function notHere(action: string, here: boolean): string {
  const who = action === "agent.ask.v1" ? "The Agent" : "The app that does this";
  return here ? `${who} is not in Mini, or it is turned off. Look for it in the Library, then try again.`
    : `${who} is not in Mini on your computer, or it is turned off. Look for it in the Library there, then try again.`;
}

/**
 * Why a code did not connect this phone, in words that say what to do. The relay and the computer answer the same few things; a code that
 * ran out comes as a 504, which is no problem of the computer's.
 */
export function pairProblem(e: unknown): string {
  const { status, code } = (isObj(e) || e instanceof Error ? e : {}) as { status?: number; code?: string };
  const said = e instanceof Error ? e.message : "";
  if (code === "request_expired") return "This code has run out. On your computer, choose Get a new code, then enter that one.";
  if (status === 404) return "This page is from an earlier connection, so a code no longer works on it. On your computer, choose Connect a phone, then scan the code there with this phone's camera.";
  if (code === "conflict" && /too many/i.test(said)) return "Too many wrong codes were tried. On your computer, choose Get a new code, then enter that one.";
  if (code === "conflict" && /device limit/i.test(said)) return "Too many phones are connected. Disconnect one on your computer, then try again.";
  if (/^(that pairing code is not right|enter a valid pairing code)/i.test(said)) return "That code is not right. Check it on your computer. If the time there has run out, choose Get a new code.";
  return friendlyError(e);
}

/** Whether a failure means the host could not be reached at all (as opposed to the host answering, even to refuse). */
export function isUnreachable(e: unknown): boolean {
  const status = (e as { status?: number } | null)?.status;
  if (typeof status === "number") return false;
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return e instanceof TypeError || !raw.trim() || /failed to fetch|load failed|networkerror|network request failed|timed? ?out|aborted|econn|socket/i.test(raw);
}

/** What the phone is told when its session is not there any more: Mini was closed or sharing was stopped while it did not look. */
export function sessionGone(message: string): string {
  if (/remote session (is not active|has ended)|relay session closed/i.test(message)) return "Sharing has ended on your computer. To connect again, choose Connect a phone there, then scan the code with this phone.";
  return /^this paired device was disconnected or expired/i.test(message) ? "This phone was disconnected from Mini, or its time was over. Enter a new code to connect again." : message;
}

/** What a phone is told when its link ends: the host says why (`expired`, `stopped`, `revoked`); an unknown reason gets the general words. */
export function disconnectedMessage(reason?: unknown): string {
  if (reason === "expired") return "This phone's access has ended, because it timed out or sharing was reset on your computer. Ask for a new code there to connect again.";
  if (reason === "stopped") return "Sharing was stopped on your computer. To connect again, choose Connect a phone there, then scan the code with this phone.";
  if (reason === "revoked") return "This phone was disconnected from Mini on your computer. Enter a new code to connect again.";
  return "This phone was disconnected from Mini. Enter a new code to connect again.";
}

/** The kit's three connection states, from the app's five. Not paired reads as offline: nothing is connected. */
export function pillState(conn: "connecting" | "live" | "reconnecting" | "offline" | "unpaired"): "live" | "reconnecting" | "offline" {
  return conn === "live" ? "live" : conn === "connecting" || conn === "reconnecting" ? "reconnecting" : "offline";
}

/** One line under the connection pill when the link is not live: what is happening and what to do. */
export function connExplain(conn: "connecting" | "live" | "reconnecting" | "offline" | "unpaired", detail?: string): { title: string; message: string } | null {
  if (conn === "live" || conn === "unpaired") return null;
  if (conn === "connecting") return { title: "Connecting to your computer", message: "This takes a few seconds." };
  if (conn === "reconnecting") return { title: "Reconnecting to your computer", message: "Mini is trying again on its own. What you press now may not get through." };
  return { title: "Can't reach your computer", message: detail?.trim() ? detail : "Check that Mini is open and your computer is awake and online." };
}
