// Fork the moment, desk scope (labs.fork; docs/design/mini-vision/frontier.html#fork-moment, shell.html#rewind-desk, CRITIQUE.md
// "Time travel"): from Rewind the desk's scrubber, open a new Room laid out as the desk was at a moment on the tape, while
// the desk you are on stays as it is. Pure: the store (state/forkMomentStore.ts) builds the room, puts it on screen and
// keeps the branch in Rooms.
//
// Only what Rewind the desk already keeps is used (state/deskTape.ts): the split, which app and view stood in each column
// and the dock, their params, and each pane's address (scheme, host and path). Nothing new is recorded. The tape knows no
// agent log, so this is the desk scope only: no agent step is run again and no action is replayed.
//
// How far each pane can honestly be put back:
//   - a page (a view that opens a web address, the Browser) reopens at its address: "page";
//   - a core page (Settings, Library) opens as it was: "same";
//   - any other view opens as it is now, its current saved version, never as it was then: "now", with a note on the pane;
//   - a private pane, or one from while Mini was locked or Presenting, stays empty, and so does an app that is not
//     installed here: "empty", with a note on the pane saying why.
import { addressLabel, type TapeDock, type TapeMoment, type TapePane } from "./deskTape";
import { CORE } from "./layout";
import { isPrivateView, recallWhen, type RecallParams } from "./layoutRecall";
import { MAX_NAME, cleanName, parseSavedLayout, type SavedLayout } from "./savedLayouts";

/** Where a pane of the fork sits (the same keys a room uses: state/rooms.ts `PaneKey`, without the side panel). */
export type ForkKey = "c0" | "c1" | "c2" | "dock";
const FORK_KEYS: readonly ForkKey[] = ["c0", "c1", "c2", "dock"];

/** How a pane came back: at its address, as it was, as it is now, or not at all. */
export type ForkHow = "page" | "same" | "now" | "empty";
export interface ForkPane {
  key: ForkKey;
  /** The app that stood there (empty for a private pane, whose app is not on the tape). */
  appId: string;
  how: ForkHow;
  /** The plain note the pane wears, for "now" and "empty" (it could not be put back as it was). */
  note?: string;
}

/** What makes a room a fork. Kept with the room (state/rooms.ts `Room.fork`). */
export interface ForkInfo {
  /** The time of the moment it was forked from. */
  at: number;
  /** When the fork was made. */
  madeAt: number;
  /** The room on screen when it was forked (the desk left untouched), if any. */
  from?: string;
  /** That desk's name for the branch view: a room's name, or "the desk". */
  fromName: string;
  /** The desk left behind, when it was in no room, so the branch can draw it and go back to it. */
  back?: SavedLayout;
  panes: ForkPane[];
  /** The person pressed Keep: it is an ordinary room now, with no branch view and no pane notes. */
  kept?: boolean;
}

/** What the plan needs to know of this Mini. */
export interface ForkEnv {
  /** The view can open here (the app is installed and enabled). */
  available: (appId: string, viewId: string) => boolean;
  /** The view opens a web address it is given as `url` (the Browser). */
  opensAddress: (appId: string) => boolean;
  /** The app's name now, or its name as recorded. */
  appName?: (appId: string, recorded: string) => string;
  now: number;
  locale?: string;
  /** The most columns this window fits; a pane in a column past it cannot be put back. Unset: no limit. */
  maxCols?: number;
  /** The names rooms already have here, so the fork's name is one of its own. */
  taken?: readonly string[];
}

/** Params that could start something rather than show it: never carried into a fork, so nothing is run or replayed. */
const ACTION_KEY = /replay|rerun|autorun|autostart|autoplay|resume|execute|^run$|^start$|^send$|^submit$/i;
/**
 * Params that name a tab or view that exists now (the Browser's tab routing): never carried into a page the fork reopens,
 * which gets its own view of the address (`fresh`) rather than taking or focusing the tab that has it elsewhere.
 */
const TAB_KEY = /^(tabId|adoptFrom|moveTab|routedTo|routedFallback|instance|popElement|seam)$/;

/** "2:20 PM", "2:20 PM yesterday" or "Monday 2:20 PM": when the moment was, as a fork's name says it. */
export function forkWhen(at: number, now: number, locale?: string): string {
  const w = recallWhen(at, now, locale);
  const m = /^(Today|Yesterday|[^,]+), (.+)$/.exec(w);
  const day = m?.[1], clock = m?.[2];
  if (!day || !clock) return w;
  if (day === "Today") return clock;
  if (day === "Yesterday") return `${clock} yesterday`;
  return `${day} ${clock}`;
}

/**
 * "Fork of Research at 2:20 PM": the room's name is shortened, never the time, so the name fits a room's 60 characters. When
 * another room already has that name (`taken`, letter case aside), as when the same moment is forked twice, it is numbered:
 * "Fork of Research at 2:20 PM (2)".
 */
export function forkName(roomName: string | undefined, at: number, now: number, locale?: string, taken: readonly string[] = []): string {
  const room = cleanName(roomName ?? "") || "the desk";
  const when = ` at ${forkWhen(at, now, locale)}`;
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  for (let n = 1; ; n++) {
    const tail = n === 1 ? when : `${when} (${n})`;
    const room2 = `Copy of ${room}`.length + tail.length > MAX_NAME ? `${room.slice(0, Math.max(1, MAX_NAME - tail.length - "Copy of ".length - 1)).trimEnd()}…` : room;
    const name = cleanName(`Copy of ${room2}${tail}`);
    if (!lower.has(name.toLowerCase())) return name;
  }
}

function cleanParams(p: RecallParams | undefined): RecallParams | undefined {
  if (!p) return undefined;
  const out: RecallParams = {};
  for (const [k, v] of Object.entries(p)) if (!ACTION_KEY.test(k)) out[k] = v;
  return Object.keys(out).length ? out : undefined;
}

/** One pane of the moment: how it comes back, and the view the fork opens for it (null when it stays empty). */
function planPane(p: TapePane | TapeDock, key: ForkKey, env: ForkEnv, when: string): { pane: ForkPane; view: { appId: string; viewId: string; params?: RecallParams } | null } {
  if (p.blank || isPrivateView(p)) {
    return { pane: { key, appId: "", how: "empty", note: `Private then, or Mini was locked or Presenting, so nothing of this pane was kept. Left empty.` }, view: null };
  }
  const name = (env.appName ?? ((_a: string, r: string) => r))(p.appId, p.app) || p.app || p.appId;
  if (p.appId !== CORE && !env.available(p.appId, p.viewId)) {
    return { pane: { key, appId: p.appId, how: "empty", note: `${name} is not installed here, so this pane is empty.` }, view: null };
  }
  const params = cleanParams(p.params);
  if (p.appId === CORE) return { pane: { key, appId: p.appId, how: "same" }, view: { appId: p.appId, viewId: p.viewId, ...(params ? { params } : {}) } };
  if (p.address && env.opensAddress(p.appId)) {
    // `fresh`: the Browser opens a tab of its own for the address in this view, even when a tab elsewhere already has it, so
    // the fork never takes that tab from the desk you left or sends you to it (apps/browser/src/viewHandoff.ts).
    const keep = Object.fromEntries(Object.entries(params ?? {}).filter(([k]) => !TAB_KEY.test(k)));
    return { pane: { key, appId: p.appId, how: "page" }, view: { appId: p.appId, viewId: p.viewId, params: { ...keep, url: p.address, fresh: true } } };
  }
  const note = p.address
    ? `${name} opens as it is now, not at ${addressLabel(p.address)} as it was at ${when}.`
    : `${name} opens as it is now, its current saved version, not as it was at ${when}.`;
  return { pane: { key, appId: p.appId, how: "now", note }, view: { appId: p.appId, viewId: p.viewId, ...(params ? { params } : {}) } };
}

export interface ForkPlan {
  name: string;
  /** The room's layout (a bundle): only the panes that can open, each with what reopens it. */
  layout: SavedLayout;
  panes: ForkPane[];
}

/** Plan a fork of moment `m`: the name, the layout the room opens with, and how each pane comes back. Null when nothing of it can open. */
export function forkPlan(m: TapeMoment, env: ForkEnv, o: { id: string }): ForkPlan | null {
  const when = forkWhen(m.at, env.now, env.locale);
  const panes: ForkPane[] = [];
  const open: NonNullable<SavedLayout["panes"]> = [];
  const fits = Math.max(1, Math.min(m.mode, env.maxCols ?? m.mode));
  const saved: SavedLayout = {
    id: o.id, name: forkName(m.room, m.at, env.now, env.locale, env.taken), kind: "bundle", pinned: false, mode: m.mode, weights: [...m.weights],
    panes: open, createdAt: env.now, updatedAt: env.now,
  };
  for (const p of [...m.panes].sort((a, b) => a.col - b.col)) {
    const r = planPane(p, `c${p.col}` as ForkKey, env, when);
    if (r.view && p.col >= fits) {
      const name = (env.appName ?? ((_a: string, rec: string) => rec))(p.appId, p.app) || p.app || p.appId;
      panes.push({ key: r.pane.key, appId: p.appId, how: "empty", note: `This window has no room for ${name}'s pane, so it is left out.` });
      continue;
    }
    panes.push(r.pane);
    if (r.view) open.push({ col: p.col, ...r.view, size: m.weights[p.col] });
  }
  if (m.dock) {
    const r = planPane(m.dock, "dock", env, when);
    panes.push(r.pane);
    if (r.view) saved.dock = { size: m.dock.size, span: m.dock.span, ...r.view };
  }
  if (!open.length && !saved.dock) return null;
  return { name: saved.name, layout: saved, panes };
}

/** The panes a fork could not put back as they were (their notes), in screen order. */
export const forkNotes = (f: ForkInfo): ForkPane[] => f.panes.filter((p) => p.note);

/** "2 of 3 panes reopened at their address or as they were. 1 opens as it is now." for the branch view. */
export function forkSummary(f: ForkInfo): string {
  const n = (h: ForkHow) => f.panes.filter((p) => p.how === h).length;
  const back = n("page") + n("same"), now = n("now"), empty = n("empty");
  const total = f.panes.length;
  const parts = [`${back} of ${total} ${total === 1 ? "pane" : "panes"} put back as ${back === 1 ? "it was" : "they were"}${n("page") ? ", pages at their address" : ""}.`];
  if (now) parts.push(`${now} ${now === 1 ? "opens" : "open"} as ${now === 1 ? "it is" : "they are"} now.`);
  if (empty) parts.push(`${empty} left empty.`);
  return parts.join(" ");
}

/** The note a pane of a fork room wears, when there is one: the pane at `key` showing app `appId` (null for an empty column). */
export function paneNote(f: ForkInfo | undefined, key: string | null, appId: string | null): ForkPane | null {
  if (!f || f.kept || !key) return null;
  const p = f.panes.find((x) => x.key === key);
  if (!p?.note) return null;
  if (appId === null) return p.how === "empty" ? p : null;
  return p.how === "now" && p.appId === appId ? p : null;
}

// ------------------------------------------------------------------ parsing (with the room, state/rooms.ts)

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const HOWS: readonly ForkHow[] = ["page", "same", "now", "empty"];

/** A stored fork, re-checked, or undefined. */
export function parseFork(v: unknown): ForkInfo | undefined {
  if (!isObj(v)) return undefined;
  const at = num(v.at), madeAt = num(v.madeAt);
  if (at === undefined || madeAt === undefined) return undefined;
  const panes: ForkPane[] = (Array.isArray(v.panes) ? v.panes : []).flatMap((x) => {
    if (!isObj(x) || !FORK_KEYS.includes(x.key as ForkKey) || !HOWS.includes(x.how as ForkHow)) return [];
    const appId = typeof x.appId === "string" && x.appId.length <= 128 ? x.appId : "";
    const note = typeof x.note === "string" && x.note.length <= 300 ? x.note : undefined;
    return [{ key: x.key as ForkKey, appId, how: x.how as ForkHow, ...(note ? { note } : {}) }];
  }).slice(0, FORK_KEYS.length);
  const out: ForkInfo = { at, madeAt, fromName: cleanName(typeof v.fromName === "string" ? v.fromName : "") || "the desk", panes };
  if (typeof v.from === "string" && /^rm_[a-z0-9]{4,16}$/.test(v.from)) out.from = v.from;
  const back = v.back === undefined ? null : parseSavedLayout(v.back);
  if (back && back.kind === "bundle") out.back = back;
  if (v.kept === true) out.kept = true;
  return out;
}
