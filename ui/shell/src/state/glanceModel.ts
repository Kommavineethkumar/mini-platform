// The glance model: one small, already-redacted summary of what Mini is doing, made in the main shell (the single owner of live
// state, see islandActivities.ts) and handed to the surfaces that live outside the main window: the menu bar popover and the notch
// island. Those surfaces only draw it and say what the person pressed (`GlanceAct`); the main shell checks each press against the
// model it last published (`glanceAllows`) before doing anything. Pure: no signals, no host calls.
import * as MINI from "@mini/types/appIds";
import { glanceOf, type ApprovalRequest, type RequestKind, type Risk } from "@mini/types";
import { readLength, readWidgetWhen, type WidgetWhen } from "@mini/types/widgetWhen";
import type { PresentedActivity } from "@mini/sdk/island";
import { cardFor, hostCard, inPlace as cellsAllowInPlace, requestStainHint, safeText, type ApprovalCard, type CardCell, type OfferId, type UndoState } from "./trustModel";
import { askerOf } from "./askWords";
import { summaryShown } from "./summaryShown";
import { chatForGlance, parseAskText, type GlanceAskTo, type GlanceBot, type GlanceChat, type GlanceMade } from "./glanceChat";
import { parseGlanceFiles, type GlanceFile } from "./glanceFiles";
import type { GlanceSaid, GlanceTalk } from "./glanceTalk";
import type { MicRequest, MicSaid } from "./micElsewhere";
import { parseAddText, type GlanceUnfolded } from "./glanceUnfold";

export const GLANCE_VERSION = 1 as const;
export const GLANCE_REQUESTS_MAX = 3;
export const GLANCE_ACTIVITIES_MAX = 4;
export const GLANCE_ACTIVITY_ACTIONS_MAX = 3;
export const GLANCE_STATUS_MAX = 4;
export const GLANCE_ACTIONS_MAX = 6;
export const GLANCE_WIDGETS_MAX = 4;
/** The person's pinned apps in the control panel: two rows of five, the last place being All apps. */
export const GLANCE_APPS_MAX = 9;
export const GLANCE_TEXT_MAX = 120;
/** Runs and sessions at work, and the chats to go back to, that the menu bar lists. */
export const GLANCE_WORK_MAX = 4;
export const GLANCE_RECENT_MAX = 3;
const ID_MAX = 200;
/** Round one hundred and forty-five: at most this many area ids ride on a stopped row and on its Open in Library press. */
export const GLANCE_AREAS_MAX = 16;

/** Who is looking. `dnd` changes no content: it only quiets the tray mark and the island. */
export type GlanceAudience = "open" | "locked" | "presenting" | "dnd";
const AUDIENCES: readonly GlanceAudience[] = ["open", "locked", "presenting", "dnd"];

/**
 * The Line form of a request's card (TRUST-SPEC 5.11): line 1 "What → Where", line 2 "Cost · Undo glyph and word". Only made
 * from a card the host built, and only when What, Where and Undo are known and each fits one line.
 */
export interface GlanceLine {
  what: string; where: string; cost: string; undo: string; undoState: UndoState;
  /**
   * Agent IDs (Labs): who an MCP tool call signs in to its server as, from the card's `agentId`. Information only: it never
   * changes what the row offers or whether it is decided in place. `short` is the agent ("agent/dev.mini.agent"), or
   * `GLANCE_NO_AGENT_ID` for an agent outside the server's workspace fence; `text` is the host's whole sentence, for a title.
   */
  agent?: GlanceAgentId;
}
export interface GlanceAgentId { short: string; text: string; outside?: true }
export interface GlanceRequest {
  id: string; appId: string; appName: string;
  /** The card's title, or the request's summary when the host built no card. "Needs you" while presenting. */
  summary: string;
  risk: Risk;
  /**
   * May be allowed once, or not allowed, without opening Mini: a host card whose line shows What, Where and Undo, risk below
   * high, nothing flagged or blocked. Otherwise the row offers Review only.
   */
  inPlace: boolean;
  line?: GlanceLine;
  /**
   * Labs Stain: "Carries a value from shop.example" when the lab is on and the request carries values a page showed
   * (`stainHint` in trustModel.ts). It names the site, never a value. Information only: it changes no offer and nothing
   * about `inPlace` (a stained request is never decided in place anyway). Never while presenting.
   */
  stain?: string;
  /** Presenting: the row says only that something needs you. */
  hidden?: true;
}
export interface GlanceActivity {
  key: string; appId: string; appName: string; title: string; subtitle?: string; icon?: string; tint?: string;
  /** 0..1, or `null` for "working, amount unknown". Absent: no bar. */
  progress?: number | null;
  /** The short text for the island's compact view. */
  compact?: string;
  /** When what it counts down to comes (ms since 1970): the menu bar says the time left from it. Absent: nothing counts down. */
  endsAt?: number;
  ended?: boolean;
  actions: { id: string; label: string }[];
}
export interface GlanceStatus { appId: string; icon: string; text?: string; tint?: string; progress?: number }
export interface GlanceWidget {
  appId: string; widget: string; title: string; text: string;
  /** When what `text` counts down to comes (ms), so the popover keeps "12 min left" right by itself. Only beside words that say a time left; never while presenting. */
  endsAt?: number;
  /**
   * Round one hundred and thirty-six: the row says the widget stopped because the person took back an area it needs, so it also
   * offers Open in Library, which opens the app's own page there (`{ library: appId }`). Optional: a presenter that does not
   * know it ignores it and the row only opens the app, as before.
   */
  library?: true;
  /**
   * Round one hundred and forty-five: with `library`, the ids of the areas it stopped for, so Open in Library lands on them
   * (`{ library, areas }`). Never drawn: the row's words name them in plain names. Optional, as `library` is.
   */
  areas?: string[];
  /**
   * The widget's first button (`WidgetData.actions`, CONTRACT § 3.7 "Doing things in place"), or Undo for a few seconds after a
   * press that offers it. The label and the action's id, never its input: the main shell looks the button up again in the data it
   * holds before it runs anything. Never while presenting or locked, nor beside `library` (the widget stopped).
   */
  button?: GlanceWidgetButton;
}
export interface GlanceWidgetButton { id: string; label: string }
export interface GlanceApp { appId: string; name: string }
export interface GlanceAction { appId: string; id: string; label: string; icon?: string }
/** A run at work (an Agent run, from the row its app publishes to the sidebar). `line` is the step it is on. */
export interface GlanceWork { key: string; appId: string; appName: string; title: string; line: string; waiting?: true; canStop?: true }
/** A chat or session to go back to. */
export interface GlanceRecent {
  key: string; appId: string; appName: string; title: string; at?: number;
  /** A session that is on, or was when this was sent: the window says it in words from its own clock (rowTime.ts). In place of `at`. */
  time?: { start: number; end: number };
  /** One of the Agent's chats: it can go on in the menu bar window. */
  here?: true;
}
/** The switches of the control panel: what they say now. `dndEnds` is when Do Not Disturb goes off by itself, in words. */
export type GlanceSwitch = "dnd" | "presenting";
export interface GlanceSwitches { dnd: boolean; presenting: boolean; dndEnds?: string }
/** What the menu bar window was left with: the words not sent, where they were going, and which of its two resting views was up. */
export interface GlanceKeep { text?: string; to?: GlanceAskTo; view?: "panel"; /** A picture or copied text waited too. It stays in that window; a new one can only say it is gone. */ files?: true }
/** The longest a timed Do Not Disturb may be asked for from here: longer than any choice (`dndChoices`). */
const DND_MAX_MS = 3 * 86_400_000;
export interface GlanceCounts { requests: number; urgent: number; activities: number }
export interface GlanceModel {
  v: typeof GLANCE_VERSION;
  audience: GlanceAudience;
  requests: GlanceRequest[];
  /** Pending requests beyond the ones listed. */
  requestsMore: number;
  activities: GlanceActivity[];
  status: GlanceStatus[];
  widgets: GlanceWidget[];
  /** The rows of `widgets` that open in place (`widgetKey`), and what is under the one that is open (glanceUnfold.ts). Never while presenting or locked. */
  unfolds?: string[];
  unfolded?: GlanceUnfolded;
  actions: GlanceAction[];
  counts: GlanceCounts;
  /** Something is at work and has been for a moment: the menu bar icon's face says so (crates/mini-desktop/src/glance.rs). Says nothing about what. */
  busy?: true;
  // The menu bar's "ask, see, start" parts. Each is optional and absent when it has nothing, so a presenter that does not know them
  // (the notch island, an older page) draws what it always did.
  work?: GlanceWork[];
  recent?: GlanceRecent[];
  /** Where the box can send words now: the apps that are installed and on. Absent while locked or presenting. */
  ask?: GlanceAskTo[];
  /** The bots that can be talked to from the box. */
  bots?: GlanceBot[];
  /** The apps pinned to the sidebar, in the person's order, to open from the control panel. Absent while locked. */
  apps?: GlanceApp[];
  /** Voice can be started. */
  voice?: true;
  /** The conversation held in the menu bar, and what the box last made (a note, an app draft). Never while presenting or locked. */
  chat?: GlanceChat;
  made?: GlanceMade;
  /** The person is talking to Mini in the menu bar window. */
  talk?: GlanceTalk;
  /** What they were saying when that window closed: it goes in the box, not sent. */
  said?: GlanceSaid;
  /** Shown while presenting too, so Presenting can be turned off from here. Absent while locked. */
  switches?: GlanceSwitches;
  /**
   * The desktop lets a hidden menu bar window go after a minute (native.rs `AUX_KEEP_HIDDEN`); the next one starts from this. Held in
   * the main shell's memory only. The words are left out while presenting, and forgotten on a lock.
   */
  keep?: GlanceKeep;
}

export interface GlanceInput {
  audience: GlanceAudience;
  requests: readonly ApprovalRequest[];
  /** Already passed through `buildPresented` with the current audience. */
  activities: readonly PresentedActivity[];
  status: readonly GlanceStatus[];
  /** Already redacted for the menu bar surface. */
  widgets: readonly GlanceWidget[];
  unfolds?: readonly string[];
  unfolded?: GlanceUnfolded | null;
  actions: readonly GlanceAction[];
  nameOf: (appId: string) => string;
  /**
   * What the host left after it refused a decision made here, by request id (`DecideRefusal.keep`). A row whose Allow once was
   * refused offers Review only from then on.
   */
  refused?: Readonly<Record<string, readonly OfferId[]>>;
  work?: readonly GlanceWork[];
  recent?: readonly GlanceRecent[];
  ask?: readonly GlanceAskTo[];
  voice?: boolean;
  apps?: readonly GlanceApp[];
  bots?: readonly GlanceBot[];
  chat?: GlanceChat | null;
  made?: GlanceMade | null;
  talk?: GlanceTalk | null;
  mic?: MicRequest | null;
  said?: GlanceSaid | null;
  switches?: GlanceSwitches;
  keep?: GlanceKeep;
  /** Something is at work (`atWork`), steadied so the icon does not flicker. */
  busy?: boolean;
  /** Labs Stain is on: a request that carries values a page showed says so on its row (`GlanceRequest.stain`). */
  stainLab?: boolean;
}

/**
 * `{ request }` opens that request's full card in Mini (the review dialog). `{ library }` opens that app's own page in the Library,
 * and only from a widget row that offers it (`GlanceWidget.library`).
 */
export type GlanceTarget = "mini" | "requests" | "customize" | "apps" | "progress" | { appId: string } | /** A row of the unfolded widget: the thing it names. */ { appId: string; widget: string; row: string } | { request: string } | { library: string; areas?: string[] }
  | "chat" | "made" | /** Where a talk's problem is put right (`GlanceTalk.error.fix`). */ "fix" | { work: string } | { recent: string };
export type GlanceAct =
  | { kind: "decide"; id: string; decision: "allow" | "deny" }
  | { kind: "activity"; key: string; action: string }
  | { kind: "action"; appId: string; id: string }
  /** The button of a widget's row, named as the row showed it: if the widget has changed since (Pause became Resume), nothing runs. */
  | { kind: "widget"; appId: string; widget: string; id: string; label: string; /** A button of the unfolded widget: the row it is on (`GlanceUnfoldRow.key`). */ row?: string }
  /** Open a widget's row in place, or fold it again. One is open at a time. */
  | { kind: "unfold"; appId: string; widget: string; on: boolean }
  /** A line typed in the unfolded widget's own box, for its `add` action (named by id) and nothing else. */
  | { kind: "widgetAdd"; appId: string; widget: string; id: string; text: string; /** `YYYY-MM-DD`: the day read out of the words, for a box that takes one. */ day?: string; /** The same for a time with its repeat, and for a length in minutes. */ when?: WidgetWhen; minutes?: number }
  | { kind: "open"; target: GlanceTarget }
  /** Words typed in the menu bar's box: ask the Agent (with what the person copied, if they added it), start an app draft, or save a note. */
  | { kind: "ask"; to: GlanceAskTo; text: string; /** Chat only: the bot it is for. */ bot?: string; /** Chat only. */ files?: GlanceFile[] }
  /** The conversation in the menu bar: stop its run, or put it away (it stays in the Agent's own list). */
  | { kind: "chat"; op: "stop" | "clear" }
  /** Words for the run that is going: it takes them at its next step, without waiting for its answer. */
  | { kind: "steer"; text: string }
  /** Bring a recent chat into the menu bar window and go on in it. */
  | { kind: "resume"; key: string }
  | { kind: "made"; op: "clear" }
  /** Stop a run listed under Working now. */
  | { kind: "stop"; key: string }
  /** A switch of the control panel, set to what the person wants (not flipped, so pressing twice does no harm). */
  | { kind: "switch"; name: GlanceSwitch; on: boolean; /** Do Not Disturb on until then (ms); absent: until it is turned off. */ until?: number }
  /** Talk in the menu bar window: begin (with a bot, or Mini), its one button, try again, end; `took`: the words left over are in the box. */
  | { kind: "talk"; op: "start"; bot?: string }
  | { kind: "talk"; op: "tap" | "retry" | "end" }
  | { kind: "talk"; op: "took"; id: string }
  /** The microphone the window was asked to record with (`GlanceTalk.mic`). */
  | { kind: "mic"; id: string; said: MicSaid }
  /** The window closed with this in it. */
  | { kind: "keep"; keep: GlanceKeep };

const cut = (s: unknown, max = GLANCE_TEXT_MAX): string => (typeof s === "string" ? s.trim().slice(0, max) : "");
const opt = (s: unknown, max = GLANCE_TEXT_MAX): string | undefined => cut(s, max) || undefined;
/** A kit icon name. Images are not carried for activities and actions, which keeps the model small. */
const kitIcon = (s: unknown): string | undefined => (typeof s === "string" && /^[a-z0-9-]{1,40}$/.test(s) ? s : undefined);

/** Kinds that need the full sheet in Mini: a secret, a consent screen, or an answer to type. */
const NEEDS_MINI: readonly RequestKind[] = ["credential", "install", "update", "question", "agent_connect"];
/** The longest a cell may be on the line: a card cell's headline (TRUST-SPEC 5.5 rule 2). */
export const GLANCE_CELL_MAX = 40;
/** What a presenting row says (TRUST-SPEC 5.11: presenting hides everything but "Needs you"). */
export const GLANCE_HIDDEN = "Needs you";

/** The Agent ID cell for an agent outside the server's workspace fence: it gets no ID there. */
export const GLANCE_NO_AGENT_ID = "No agent ID here";

/**
 * The short Agent ID of a card (`card.agentId`), or none. Checked again here, as `hostCard` does, so a malformed one is dropped:
 * text, server and agent must be strings, and the agent must not be empty.
 */
export function agentOf(card: ApprovalCard): GlanceAgentId | undefined {
  const a: unknown = card.agentId;
  if (!a || typeof a !== "object") return undefined;
  const { text, server, agent, outside } = a as Record<string, unknown>;
  if (typeof text !== "string" || typeof server !== "string" || typeof agent !== "string") return undefined;
  const out = outside === true;
  const short = out ? GLANCE_NO_AGENT_ID : safeText(agent.replace(/\s+/g, " ").trim()).slice(0, GLANCE_CELL_MAX);
  if (!short) return undefined;
  const full = safeText(text.replace(/\s+/g, " ").trim()).slice(0, GLANCE_TEXT_MAX) || short;
  return { short, text: full, ...(out ? { outside: true as const } : {}) };
}

/** A cell's headline when it fits one line of the Line form: known, not empty, one line, at most 40 characters. */
export function fits(c: CardCell | undefined): string | undefined {
  if (!c || c.unknown || typeof c.text !== "string") return undefined;
  const t = safeText(c.text.trim());
  return t && t.length <= GLANCE_CELL_MAX && !/[\r\n]/.test(t) ? t : undefined;
}

/** The Line form of a card, or none when What, Where or Undo is unknown or does not fit (then the row offers Review only). */
export function lineOf(card: ApprovalCard): GlanceLine | undefined {
  const what = fits(card.what), where = fits(card.where), undo = fits(card.undo);
  if (!what || !where || !undo) return undefined;
  const agent = agentOf(card);
  return { what, where, cost: fits(card.cost) ?? "Not stated", undo, undoState: card.undo.state, ...(agent ? { agent } : {}) };
}

/**
 * Whether a request may be decided on a glance surface (spec 5.11, `inPlace`): a card the host built, a line that shows What,
 * Where and Undo, risk below high, all four cells known and nothing flagged or blocked (`inPlace` in trustModel), an Allow once
 * on the card, a kind that needs no sheet, and no refusal from the host that took Allow once away. A request with no host card
 * (a legacy row, or one the shell would build itself) is reviewed in Mini.
 */
export function glanceInPlace(r: ApprovalRequest, card: ApprovalCard | undefined, line: GlanceLine | undefined, refused?: readonly OfferId[]): boolean {
  if (!card || !line || NEEDS_MINI.includes(r.kind)) return false;
  if (refused && !refused.includes("once")) return false;
  return cellsAllowInPlace(card) && card.offers.some((o) => o.id === "once" && o.decision === "allow_once");
}

/** The host's card for a request, narrowed the way every card is (`cardFor`), or none when the host built none. */
const hostCardOf = (r: ApprovalRequest): ApprovalCard | undefined => (hostCard(r) ? cardFor(r) : undefined);

function request(r: ApprovalRequest, input: GlanceInput, card: ApprovalCard | undefined): GlanceRequest {
  const risk = card?.risk ?? r.risk;
  if (input.audience === "presenting") return { id: r.id, appId: "", appName: "Mini", summary: GLANCE_HIDDEN, risk, inPlace: false, hidden: true };
  // A request another app raised is that app's: its name and icon, and what it wants without saying the name again.
  const asker = askerOf(r);
  const appId = (r.actor?.kind === "app" ? r.actor.appId : r.appId) ?? "";
  const words = card ? safeText(card.title) : summaryShown(r);
  const line = card ? lineOf(card) : undefined;
  const stain = opt(requestStainHint(r, input.stainLab === true));
  return {
    id: r.id, appId, appName: asker ? cut(asker) : appId ? cut(input.nameOf(appId)) : "Mini",
    summary: cut(asker && words.startsWith(`${asker} wants to `) ? words.slice(asker.length + 1) : words), risk, inPlace: glanceInPlace(r, card, line, input.refused?.[r.id]),
    ...(line ? { line: { ...line, what: cut(line.what), where: cut(line.where), cost: cut(line.cost), undo: cut(line.undo) } } : {}),
    ...(stain ? { stain } : {}),
  };
}

function activity(a: PresentedActivity): GlanceActivity {
  const out: GlanceActivity = {
    key: a.key, appId: a.appId, appName: cut(a.appName), title: cut(a.title),
    actions: (a.actions ?? []).slice(0, GLANCE_ACTIVITY_ACTIONS_MAX).map((x) => ({ id: x.id, label: cut(x.label, 40) })),
  };
  const subtitle = opt(a.subtitle), icon = kitIcon(a.compact?.icon) ?? kitIcon(a.icon), tint = opt(a.compact?.tint ?? a.tint, 16), compact = opt(a.compact?.text, 24);
  if (subtitle) out.subtitle = subtitle;
  if (icon) out.icon = icon;
  if (tint) out.tint = tint;
  if (compact) out.compact = compact;
  const p = (a as { progress?: number | null }).progress;
  if (p === null || (typeof p === "number" && Number.isFinite(p))) out.progress = p === null ? null : Math.min(1, Math.max(0, p));
  if (a.endedAt != null) out.ended = true;
  else if (typeof a.endsAt === "number" && !a.stale) out.endsAt = a.endsAt;
  return out;
}

/**
 * An activity while presenting. A proactive one has been through the shared redaction already (islandActivities.ts `forAudience`);
 * any other keeps only whose it is and how far it is, so a job's own words are never on a shared screen.
 */
function unnamed(a: GlanceActivity): GlanceActivity {
  const { subtitle: _s, compact: _c, endsAt: _e, ...rest } = a;
  return { ...rest, title: a.appName, actions: [] };
}

/** The Agent's old-style island entry: the menu bar lists its runs themselves (`work`), so this would say the same run twice. */
const AGENT_ENTRY = `${MINI.agent}/@island`;
/** What the menu bar lists as at work beside the runs, and how many are really going (a finished one is shown for a moment, not counted). */
export function menubarActivities(m: GlanceModel): { shown: GlanceActivity[]; going: number } {
  const shown = m.activities.filter((a) => a.key !== AGENT_ENTRY);
  return { shown, going: Math.max(0, m.counts.activities - m.activities.filter((a) => a.ended || a.key === AGENT_ENTRY).length) };
}

/** Activities that are the person's own and not Mini at work: a timer running down, music, a call. */
const NOT_WORK: readonly string[] = ["timer", "media", "recording", "call"];
/**
 * Is anything at work right now? Activities still going, runs, and the answer being written in the menu bar. What waits for the
 * person is not work: the icon has its own mark for that.
 */
export function atWork(o: { activities: readonly PresentedActivity[]; work: readonly GlanceWork[]; chat?: GlanceChat | null }): boolean {
  return o.activities.some((a) => a.endedAt == null && !a.stale && !NOT_WORK.includes(a.kind) && (!a.legacy || a.legacy.state === "working"))
    || o.work.some((w) => !w.waiting)
    || (o.chat?.busy === true && o.chat.turns[o.chat.turns.length - 1]?.state !== "waiting");
}

export function buildGlance(input: GlanceInput): GlanceModel {
  const pending = input.requests.filter((r) => r.status === "pending").sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const cards = new Map(pending.map((r) => [r.id, hostCardOf(r)] as const));
  const urgent = pending.filter((r) => (cards.get(r.id)?.risk ?? r.risk) === "high").length;
  const counts: GlanceCounts = { requests: pending.length, urgent, activities: input.activities.length };
  const busy = input.busy ? { busy: true as const } : {};
  if (input.audience === "locked") {
    return { v: GLANCE_VERSION, audience: "locked", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [], counts, ...busy };
  }
  const shown = pending.slice(0, GLANCE_REQUESTS_MAX);
  const open = input.audience !== "presenting";
  const work = (input.work ?? []).slice(0, GLANCE_WORK_MAX).map((w) => (open ? { ...w, title: cut(w.title), line: cut(w.line) } : { ...w, title: w.appName, line: w.waiting ? GLANCE_HIDDEN : "Working" }));
  const recent = open ? (input.recent ?? []).slice(0, GLANCE_RECENT_MAX).map((r) => ({ ...r, title: cut(r.title) })) : [];
  const chat = open && input.chat ? chatForGlance(input.chat) : undefined;
  return {
    v: GLANCE_VERSION,
    audience: input.audience,
    requests: shown.map((r) => request(r, input, cards.get(r.id))),
    requestsMore: pending.length - shown.length,
    activities: input.activities.slice(0, GLANCE_ACTIVITIES_MAX).map((a) => (open || (a as { proactive?: unknown }).proactive ? activity(a) : unnamed(activity(a)))),
    status: input.status.slice(0, GLANCE_STATUS_MAX).map((s) => ({ ...s, text: opt(s.text, 40) })).map(dropUndefined),
    widgets: input.widgets.slice(0, GLANCE_WIDGETS_MAX).map((w) => widgetRow(w, open)),
    ...(open ? unfoldFor(input) : {}),
    actions: input.actions.slice(0, GLANCE_ACTIONS_MAX).map((a) => dropUndefined({ appId: a.appId, id: a.id, label: cut(a.label, 40), icon: kitIcon(a.icon) })),
    counts,
    ...busy,
    ...(work.length ? { work } : {}),
    ...(recent.length ? { recent } : {}),
    ...(open && input.ask?.length ? { ask: [...input.ask] } : {}),
    ...(open && input.ask?.includes("agent") && input.bots?.length ? { bots: [...input.bots] } : {}),
    ...(input.apps?.length ? { apps: input.apps.slice(0, GLANCE_APPS_MAX).map((a) => ({ appId: a.appId, name: cut(a.name, 40) })) } : {}),
    ...(input.voice ? { voice: true as const } : {}),
    ...(chat ? { chat } : {}),
    ...(input.switches ? { switches: dropUndefined({ dnd: input.switches.dnd, presenting: input.switches.presenting, dndEnds: opt(input.switches.dndEnds, 40) }) } : {}),
    ...(open && input.talk ? { talk: { ...input.talk, ...(input.mic ? { mic: input.mic } : {}) } } : {}),
    ...(open && input.said ? { said: input.said } : {}),
    ...keepFor(input.keep, open),
    ...(open && input.made ? { made: { ...input.made, title: cut(input.made.title), ...(input.made.line ? { line: cut(input.made.line) } : {}) } } : {}),
  };
}

/** A widget row by name (`GlanceModel.unfolds`). */
export const widgetKey = (w: { appId: string; widget: string }): string => `${w.appId}/${w.widget}`;

/** Which rows open in place, and what is under the open one: only for a row that is published, runs, and opens. */
function unfoldFor(input: GlanceInput): { unfolds?: string[]; unfolded?: GlanceUnfolded } {
  const there = new Set(input.widgets.slice(0, GLANCE_WIDGETS_MAX).filter((w) => w.library !== true).map(widgetKey));
  const unfolds = (input.unfolds ?? []).filter((k) => there.has(k));
  const u = input.unfolded;
  return { ...(unfolds.length ? { unfolds } : {}), ...(u && unfolds.includes(widgetKey(u)) ? { unfolded: u } : {}) };
}

function keepFor(k: GlanceKeep | undefined, open: boolean): { keep?: GlanceKeep } {
  const keep: GlanceKeep = { ...(open && k?.text ? { text: k.text, ...(k.to ? { to: k.to } : {}) } : {}), ...(open && k?.files ? { files: true as const } : {}), ...(k?.view ? { view: k.view } : {}) };
  return Object.keys(keep).length ? { keep } : {};
}

/**
 * A widget's button as its row shows it: a label made safe and cut like the widget's own glance words (24 characters), and the
 * action's id. None when either is missing.
 */
export function glanceButton(a: unknown): GlanceWidgetButton | undefined {
  if (!isRec(a) || !id(a.id)) return undefined;
  const label = glanceOf({ glance: { text: a.label } }).text;
  return label ? { id: a.id, label } : undefined;
}

/** A widget row as published: words cut to fit; `library` and its `areas` (round one hundred and forty-five) only together. */
function widgetRow(w: GlanceWidget, open: boolean): GlanceWidget {
  const row: GlanceWidget = { appId: w.appId, widget: w.widget, title: cut(w.title, 40), text: cut(w.text), ...(open && w.library !== true && w.endsAt !== undefined ? { endsAt: w.endsAt } : {}) };
  const button = open && w.library !== true ? glanceButton(w.button) : undefined;
  if (button) return { ...row, button };
  if (w.library !== true) return row;
  const areas = validAreas(w.areas);
  return { ...row, library: true, ...(areas?.length ? { areas } : {}) };
}

function dropUndefined<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

const knowsBot = (model: GlanceModel, bot?: string): boolean => bot === undefined || model.chat?.with?.id === bot || !!model.bots?.some((b) => b.id === bot);

const openUnder = (model: GlanceModel, w: { appId: string; widget: string }) =>
  (model.audience !== "presenting" && model.unfolded && widgetKey(model.unfolded) === widgetKey(w) ? model.unfolded : undefined);

/** Is this press something the model on screen offers? The main shell asks before it acts, so a stale or made-up message does nothing. */
export function glanceAllows(model: GlanceModel, act: GlanceAct): boolean {
  if (act.kind === "open") {
    if (model.audience === "locked") return act.target === "mini";
    const t = act.target;
    if (t === "chat") return !!model.chat?.canOpen;
    if (t === "made") return !!model.made?.canOpen;
    if (t === "fix") return !!model.talk?.error?.fix;
    if (typeof t !== "object") return true;
    if ("work" in t) return !!model.work?.some((w) => w.key === t.work);
    if ("recent" in t) return !!model.recent?.some((r) => r.key === t.recent);
    if ("request" in t) return model.requests.some((r) => r.id === t.request);
    // Open in Library only from a row on screen that offers it (a widget stopped because its area was taken back).
    // Round one hundred and forty-five: the areas it names must be ones that row stopped for.
    if ("library" in t) return model.widgets.some((w) => w.appId === t.library && w.library === true && (t.areas ?? []).every((a) => w.areas?.includes(a) ?? false));
    if ("row" in t) return !!openUnder(model, t)?.rows.some((r) => r.key === t.row && r.opens);
    return true;
  }
  if (model.audience === "locked") return false;
  switch (act.kind) {
    case "decide": {
      // Allow once and Don't allow are offered together, and only on a row that shows its line (spec 5.11); otherwise Review.
      const r = model.requests.find((x) => x.id === act.id);
      return !!r && r.inPlace;
    }
    case "activity": return !!model.activities.find((a) => a.key === act.key)?.actions.some((x) => x.id === act.action);
    case "action": return model.actions.some((a) => a.appId === act.appId && a.id === act.id);
    case "widget": {
      if (model.audience === "presenting") return false;
      const under = openUnder(model, act), isIt = (b?: GlanceWidgetButton) => b?.id === act.id && b.label === act.label;
      if (act.row !== undefined) return !!under?.rows.some((r) => r.key === act.row && isIt(r.button));
      return model.widgets.some((w) => w.appId === act.appId && w.widget === act.widget && isIt(w.button)) || !!under?.actions.some(isIt);
    }
    case "unfold": return !act.on || !!model.unfolds?.includes(widgetKey(act));
    case "widgetAdd": { const add = openUnder(model, act)?.add; return add?.id === act.id && (act.day === undefined || add.day === true) && (act.when === undefined || add.when === true) && (act.minutes === undefined || add.minutes === true); }
    // One question at a time: a new one waits for the answer on screen (or its Stop).
    case "ask": return !!model.ask?.includes(act.to) && (act.to === "agent" || act.bot === undefined) && knowsBot(model, act.bot) && !(act.to === "agent" ? model.chat?.busy : model.made?.busy);
    case "steer": return model.chat?.busy === true;
    case "talk": return act.op === "start" ? !!model.voice && !!model.ask?.includes("agent") && !model.talk && !model.chat?.busy && knowsBot(model, act.bot)
      : act.op === "took" ? model.said?.id === act.id : !!model.talk;
    case "mic": return model.talk?.mic?.id === act.id;
    case "chat": return !!model.chat && (act.op === "stop" ? model.chat.busy === true : !model.chat.busy);
    case "made": return !!model.made && !model.made.busy;
    case "switch": return !!model.switches && (act.until === undefined || (act.until > Date.now() && act.until <= Date.now() + DND_MAX_MS));
    case "keep": return true;
    case "resume": return !model.chat?.busy && !!model.recent?.some((r) => r.key === act.key && r.here);
    case "stop": return !!model.work?.some((w) => w.key === act.key && w.canStop);
  }
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ID_MAX;
/** Area ids as they may ride on a row or a press: a short list of ids, each once; anything else is not a list of areas. */
const validAreas = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= GLANCE_AREAS_MAX && v.every(id) ? [...new Set(v as string[])] : null;

/** The longest recording a window may hand over, as base64: two minutes fit in it several times. The desktop takes 2 MB of one message. */
export const GLANCE_CLIP_B64 = 1_900_000;
const MIME = /^audio\/[a-z0-9.+-]{1,40}(;\s?codecs=[A-Za-z0-9.,"-]{1,60})?$/;
function micSaid(raw: unknown): MicSaid | null {
  if (!isRec(raw)) return null;
  const mime = typeof raw.mime === "string" && MIME.test(raw.mime) ? raw.mime : "";
  switch (raw.op) {
    case "open": return mime ? { op: "open", mime } : null;
    case "level": return typeof raw.v === "number" && Number.isFinite(raw.v) ? { op: "level", v: Math.min(1, Math.max(0, raw.v)) } : null;
    case "clip": return mime && typeof raw.audio === "string" && raw.audio.length <= GLANCE_CLIP_B64 && /^[A-Za-z0-9+/]*={0,2}$/.test(raw.audio) ? { op: "clip", mime, audio: raw.audio } : null;
    case "error": return { op: "error", name: cut(raw.name, 40) || "Error", message: cut(raw.message, 300) };
    default: return null;
  }
}

export function parseGlanceAct(raw: unknown): GlanceAct | null {
  if (!isRec(raw)) return null;
  switch (raw.kind) {
    case "decide": return id(raw.id) && (raw.decision === "allow" || raw.decision === "deny") ? { kind: "decide", id: raw.id, decision: raw.decision } : null;
    case "activity": return id(raw.key) && id(raw.action) ? { kind: "activity", key: raw.key, action: raw.action } : null;
    case "action": return id(raw.appId) && id(raw.id) ? { kind: "action", appId: raw.appId, id: raw.id } : null;
    case "widget": return id(raw.appId) && id(raw.widget) && id(raw.id) && id(raw.label) && (raw.row === undefined || id(raw.row))
      ? { kind: "widget", appId: raw.appId, widget: raw.widget, id: raw.id, label: raw.label, ...(raw.row === undefined ? {} : { row: raw.row }) } : null;
    case "unfold": return id(raw.appId) && id(raw.widget) && typeof raw.on === "boolean" ? { kind: "unfold", appId: raw.appId, widget: raw.widget, on: raw.on } : null;
    case "widgetAdd": {
      const text = parseAddText(raw.text);
      return text && id(raw.appId) && id(raw.widget) && id(raw.id) && (raw.day === undefined || (typeof raw.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.day)))
        && (raw.when === undefined || readWidgetWhen(raw.when)) && (raw.minutes === undefined || readLength(raw.minutes))
        ? { kind: "widgetAdd", appId: raw.appId, widget: raw.widget, id: raw.id, text, ...(raw.day === undefined ? {} : { day: raw.day }), ...(raw.when === undefined ? {} : { when: readWidgetWhen(raw.when) }), ...(raw.minutes === undefined ? {} : { minutes: readLength(raw.minutes) }) } : null;
    }
    case "open": {
      const t = raw.target;
      if (t === "mini" || t === "requests" || t === "customize" || t === "apps" || t === "progress" || t === "chat" || t === "made" || t === "fix") return { kind: "open", target: t };
      if (isRec(t) && id(t.request)) return { kind: "open", target: { request: t.request } };
      if (isRec(t) && id(t.work)) return { kind: "open", target: { work: t.work } };
      if (isRec(t) && id(t.recent)) return { kind: "open", target: { recent: t.recent } };
      if (isRec(t) && id(t.library)) {
        if (t.areas === undefined) return { kind: "open", target: { library: t.library } };
        // Round one hundred and forty-five: a malformed list of areas makes the whole press unreadable, never a wider one.
        const areas = validAreas(t.areas);
        if (!areas) return null;
        return { kind: "open", target: areas.length ? { library: t.library, areas } : { library: t.library } };
      }
      if (isRec(t) && t.row !== undefined) return id(t.appId) && id(t.widget) && id(t.row) ? { kind: "open", target: { appId: t.appId, widget: t.widget, row: t.row } } : null;
      return isRec(t) && id(t.appId) ? { kind: "open", target: { appId: t.appId } } : null;
    }
    case "ask": {
      const text = parseAskText(raw.text);
      if (!text || (raw.to !== "agent" && raw.to !== "builder" && raw.to !== "notes")) return null;
      if (raw.bot !== undefined && !(raw.to === "agent" && id(raw.bot))) return null;
      const bot = raw.bot === undefined ? {} : { bot: raw.bot as string };
      if (raw.files === undefined) return { kind: "ask", to: raw.to, text, ...bot };
      // Only the Agent takes files. One that cannot be read refuses the whole press: the words alone would mean something else.
      const files = raw.to === "agent" ? parseGlanceFiles(raw.files) : null;
      return files && { kind: "ask", to: raw.to, text, ...bot, files };
    }
    case "steer": { const text = parseAskText(raw.text); return text ? { kind: "steer", text } : null; }
    case "chat": return raw.op === "stop" || raw.op === "clear" ? { kind: "chat", op: raw.op } : null;
    case "made": return raw.op === "clear" ? { kind: "made", op: "clear" } : null;
    case "switch": return (raw.name === "dnd" || raw.name === "presenting") && typeof raw.on === "boolean" && (raw.until === undefined || (raw.name === "dnd" && raw.on && typeof raw.until === "number" && Number.isFinite(raw.until)))
      ? { kind: "switch", name: raw.name, on: raw.on, ...(raw.until === undefined ? {} : { until: raw.until as number }) } : null;
    case "talk":
      if (raw.op === "start") return raw.bot === undefined ? { kind: "talk", op: "start" } : id(raw.bot) ? { kind: "talk", op: "start", bot: raw.bot } : null;
      if (raw.op === "took") return id(raw.id) ? { kind: "talk", op: "took", id: raw.id } : null;
      return raw.op === "tap" || raw.op === "retry" || raw.op === "end" ? { kind: "talk", op: raw.op } : null;
    case "mic": { const said = id(raw.id) ? micSaid(raw.said) : null; return said && { kind: "mic", id: raw.id as string, said }; }
    case "keep": {
      if (!isRec(raw.keep)) return null;
      const { text, to, view, files } = raw.keep, words = parseAskText(text);
      return { kind: "keep", keep: { ...(words ? { text: words, ...(to === "agent" || to === "builder" || to === "notes" ? { to } : {}) } : {}), ...(files === true ? { files } : {}), ...(view === "panel" ? { view } : {}) } };
    }
    case "resume": return id(raw.key) ? { kind: "resume", key: raw.key } : null;
    case "stop": return id(raw.key) ? { kind: "stop", key: raw.key } : null;
    default: return null;
  }
}

/** A model as it arrives in a presenter window. The sender is Mini itself, so this checks shape, not every field. */
export function parseGlance(raw: unknown): GlanceModel | null {
  if (!isRec(raw) || raw.v !== GLANCE_VERSION || !AUDIENCES.includes(raw.audience as GlanceAudience)) return null;
  for (const k of ["requests", "activities", "status", "widgets", "actions"]) if (!Array.isArray(raw[k])) return null;
  const c = raw.counts;
  if (!isRec(c) || typeof c.requests !== "number" || typeof c.urgent !== "number" || typeof c.activities !== "number") return null;
  if (typeof raw.requestsMore !== "number") return null;
  if (raw.unfolded !== undefined && (!isRec(raw.unfolded) || !Array.isArray(raw.unfolded.rows) || !Array.isArray(raw.unfolded.actions))) return null;
  for (const k of ["work", "recent", "ask", "bots", "unfolds"]) if (raw[k] !== undefined && !Array.isArray(raw[k])) return null;
  if (raw.chat !== undefined && (!isRec(raw.chat) || !Array.isArray(raw.chat.turns))) return null;
  for (const k of ["switches", "keep", "talk", "said"]) if (raw[k] !== undefined && !isRec(raw[k])) return null;
  return raw as unknown as GlanceModel;
}
