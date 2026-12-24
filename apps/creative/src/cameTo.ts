// What a session came to: one line ("3 decided, 5 actions") and the words of the cards that say it. The list says the line
// (waitingFor.ts), and each session's row in Mini's sidebar carries both (sideSessions.ts), so Mini's search finds a session by
// what it decided and its home page says the line, also while Creative is closed. No app and no agent can ask Creative for them.
//
// The last result of each session is kept on this device (kept.ts), written when its cards were read for the list or changed
// while it is open here, so a session that is not among the newest few keeps its own. It goes when the session leaves the list.
import { useEffect, useRef, useState } from "preact/hooks";
import { onDevice } from "./kept";
import { boardOf, isTask, rulesOf, type Entry, type Item, type Kind, type LaneView } from "./model";
import { downOf, roundOf, roundOn, withoutDown } from "./round";

export interface CameTo { line?: string; points?: string[] }

/** What a sidebar row takes (`about`, CONTRACT § 3.4). */
export const POINTS_MOST = 12;
export const POINT_LONGEST = 160;

/** The lanes that say what each kind of session came to, the most telling first. */
const TELLING: Record<Kind, readonly string[]> = { meeting: ["actions"], brainstorm: ["decided"], build: ["done", "todo"], review: ["change"] };

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The counts of the lanes that say what came of a session, two at most; empty when it has come to nothing yet. */
function countsOf(lanes: readonly LaneView[], kind: Kind): string {
  const lane = (id: string) => lanes.find((l) => l.lane.id === id)?.cards ?? [];
  // On a brainstorm, a decision that asks for something is a decision: it is counted once.
  const actions = lanes.reduce((n, { lane: l, cards }) => n + (kind === "brainstorm" && l.id === "decided" ? 0 : cards.filter((c) => isTask(l, c.card)).length), 0);
  const n = (many: number, words: string) => (many > 0 ? `${many} ${words}` : "");
  return {
    meeting: [n(actions, actions === 1 ? "action" : "actions")],
    brainstorm: [n(lane("decided").length, "decided"), n(actions, actions === 1 ? "action" : "actions")],
    build: [n(lane("done").length, "done"), n(lane("doing").length, "being built"), n(lane("todo").length, "to build")],
    review: [n(lane("change").length, "to change"), n(lane("question").length, lane("question").length === 1 ? "question" : "questions"), n(lane("good").length, lane("good").length === 1 ? "works well" : "work well")],
  }[kind].filter(Boolean).slice(0, 2).join(", ");
}

/** What a session came to, in one short line: "3 decided, 5 actions", "4 actions", "2 done, 3 to build", "4 to change, 6 work well";
 *  how many cards it has when none of its lanes says so yet, and null when it has none. */
export function resultOf(entries: readonly Entry<Item>[], kind: Kind, me: string): string | null {
  const board = boardOf(entries, kind, me);
  return board.cards === 0 ? null : countsOf(board.lanes, kind) || count(board.cards, "card", "cards");
}

/** A card's words on one line, cut by whole characters: half an emoji would not get past the host. */
function pointOf(text: string): string {
  const chars = [...text.replace(/\s+/g, " ").trim()];
  return chars.length > POINT_LONGEST ? `${chars.slice(0, POINT_LONGEST - 1).join("").trimEnd()}…` : chars.join("");
}

/** The line and the words of the cards behind it: the telling lanes, then what else asks for something. In each the most votes come
 *  first, but while votes are hidden the order is the one they were written in, which gives nothing away. Null: nothing came of it. */
export function cameTo(entries: readonly Entry<Item>[], kind: Kind, me: string, now: number): CameTo | null {
  // Cards still face down in a writing round are nobody's result yet.
  const up = withoutDown([...entries], downOf(entries, roundOf(entries), me, now));
  const { lanes } = boardOf(up, kind, me, !rulesOf(up).hidden);
  const telling = TELLING[kind];
  const cards = [
    ...telling.flatMap((id) => lanes.find((l) => l.lane.id === id)?.cards ?? []),
    ...lanes.filter((l) => !telling.includes(l.lane.id)).flatMap((l) => l.cards.filter((c) => isTask(l.lane, c.card))),
  ];
  const points = new Map<string, string>();
  for (const c of cards) {
    if (points.size >= POINTS_MOST) break;
    const words = pointOf(c.card.text), same = words.toLowerCase();
    if (words && !points.has(same)) points.set(same, words);
  }
  const line = countsOf(lanes, kind);
  return line || points.size ? { ...(line ? { line } : {}), ...(points.size ? { points: [...points.values()] } : {}) } : null;
}

// ------------------------------------------------------------------ the last result of each session, on this device

const PLACE = (scope: string) => `creative.cameTo.${scope}.`;
const told = new Set<() => void>();
const tell = () => { for (const f of [...told]) f(); };

const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
export function keptCameTo(scope: string, session: string): CameTo | null {
  const raw = onDevice.getItem(PLACE(scope) + session);
  if (!raw) return null;
  try {
    const { line, points } = (JSON.parse(raw) ?? {}) as { line?: unknown; points?: unknown };
    const out: CameTo = { ...(typeof line === "string" && line ? { line } : {}), ...(texts(points) && points.length ? { points } : {}) };
    return out.line || out.points ? out : null;
  } catch { return null; }
}

/** Keeps what these sessions came to; null for one that came to nothing. Said once, however many there are. */
export function keepCameTo(scope: string, results: Iterable<readonly [session: string, result: CameTo | null]>): void {
  let changed = false;
  for (const [session, result] of results) {
    const key = PLACE(scope) + session, next = result && JSON.stringify(result);
    if (onDevice.getItem(key) === next) continue;
    if (next) onDevice.setItem(key, next); else onDevice.removeItem(key);
    changed = true;
  }
  if (changed) tell();
}

/** Lets go of the results of sessions that are not listed. */
export function tidyCameTo(scope: string, listed: ReadonlySet<string>, open?: string): void {
  const place = PLACE(scope), gone = onDevice.keys(place).map((k) => k.slice(place.length)).filter((s) => !listed.has(s) && s !== open);
  keepCameTo(scope, gone.map((s) => [s, null] as const));
}

/** Draws again when a result kept here changes, or when those that were stored have come in. */
export function useCameTo(): void {
  const [, again] = useState(0);
  useEffect(() => {
    const f = () => again((n) => n + 1);
    told.add(f);
    const off = onDevice.onArrive(f);
    return () => { told.delete(f); off(); };
  }, []);
}

/** While people write and vote, the result of the open session is worked out this often at most. */
export const KEEP_MS = 4000;

/** Keeps what the open session came to: a moment after its cards change, when a writing round ends, and as the person leaves or
 *  looks away. `scope` is absent until the cards are here. */
export function useKeepCameTo(o: { scope: string | undefined; session: string; entries: readonly Entry<Item>[]; kind: Kind; me: string }): void {
  const latest = useRef(o);
  latest.current = o;
  const due = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useRef(() => {});
  const { scope, session } = o;
  useEffect(() => {
    if (!scope) return;
    const whose = onDevice.turn;
    let over: ReturnType<typeof setTimeout> | undefined;
    const now = () => {
      if (due.current) { clearTimeout(due.current); due.current = null; }
      clearTimeout(over);
      const { entries, kind, me, scope: at, session: which } = latest.current, t = Date.now();
      // The workspace or the person has changed meanwhile: these cards are not theirs to keep.
      if (at !== scope || which !== session || onDevice.turn !== whose) return;
      keepCameTo(scope, [[session, cameTo(entries, kind, me, t)]]);
      const round = roundOf(entries);
      if (roundOn(round, t)) over = setTimeout(now, round.ends - t + 1);
    };
    save.current = now;
    const leave = () => { if (due.current) now(); };
    const hidden = () => { if (document.visibilityState === "hidden") leave(); };
    addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      removeEventListener("pagehide", leave); document.removeEventListener("visibilitychange", hidden);
      leave();
      if (due.current) { clearTimeout(due.current); due.current = null; }
      clearTimeout(over);
      save.current = () => {};
    };
  }, [scope, session]);
  useEffect(() => {
    if (scope && !due.current) due.current = setTimeout(() => save.current(), KEEP_MS);
  }, [scope, session, o.entries, o.kind]);
}
