// Half-remembered, who (labs.recall; docs/design/mini-vision/command.html#recall "Then add the day, its shape and who, each
// with how sure you are"; CRITIQUE.md §7 "its clues (shape: table or chart, who) are not in its listed metadata"). The layout
// record keeps, for each view, which other app put it on screen, when Mini itself can vouch for that, and nothing else:
//   - a view opened by an intent carries `from`, stamped by the host with the sending app's id (CONTRACT § 3.8);
//   - a hand-off carries `kinFrom: { appId }`, stamped by the shell with the calling app's id (`stampKinSource`).
// Neither is a value the receiving app chose, and only an app id is kept: never a person, an address or the data handed over.
// A view with neither, in a layout recorded since this round (`RecallEntry.who`), is one the person opened themselves ("Me").
// For a layout recorded before, a view with no sender is not known either way.
//
// Who is a clue in the sketch (state/recallSketch.ts): Me, the Agent, or another app ("From Terminal"), a maybe until the
// person marks it sure. It only ranks and filters what is already kept on this device; nothing is fetched or sent.
// Pure: layoutRecall.ts calls `senderOf` when it records a view; the sketch calls the rest.
import type { RecallEntry, RecallView } from "./layoutRecall";

/** A clue for who put the thing on screen: the person ("me"), or the id of the app that sent or handed it over. */
export type WhoClue = "me" | string;
export const WHO_ME = "me";

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const tail = (appId: string) => appId.toLowerCase().split(".").pop() ?? appId;
const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const appIdOk = (v: unknown, self: string): string | undefined => (typeof v === "string" && SAFE.test(v) && v !== self && v !== "core" ? v : undefined);

/** Is this app the Agent? */
export const isAgentApp = (appId: string): boolean => tail(appId) === "agent";

/**
 * The app that put this view on screen, from what the host or the shell stamped on its params, or undefined. An intent's
 * `from` counts only beside its `intent` (that pair is the host's delivery); a hand-off's `kinFrom.appId` is the shell's stamp.
 * A view never names itself as its sender.
 */
export function senderOf(i: { appId: string; params?: unknown }): string | undefined {
  const p = rec(i.params);
  if (!p) return undefined;
  if (typeof p.intent === "string") { const from = appIdOk(p.from, i.appId); if (from) return from; }
  return appIdOk(rec(p.kinFrom)?.appId, i.appId);
}

/**
 * Who put a kept view on screen: an app id, "me" (no sender, in a layout recorded with who kept), or undefined (not known).
 * A view recorded before who was kept still names an intent's sender through its kept `from` and `intent` params.
 */
export function whoOf(e: Pick<RecallEntry, "who">, v: Pick<RecallView, "appId" | "by" | "params">): WhoClue | undefined {
  const by = v.by ?? senderOf(v);
  if (by) return by;
  return e.who ? WHO_ME : undefined;
}

/** How well a kept view fits a who clue: 1 it fits, 0 it does not, 0.5 not known (a layout recorded before who was kept). */
export function whoFit(e: Pick<RecallEntry, "who">, v: Pick<RecallView, "appId" | "by" | "params">, want: WhoClue): number {
  const got = whoOf(e, v);
  if (got === undefined) return 0.5;
  return got === want ? 1 : 0;
}

type AppName = (appId: string) => string;
/** An app's name, or the last part of its id in title case when it is not installed ("dev.mini.terminal" is "Terminal"). */
const nameOr = (appId: string, appName: AppName): string => appName(appId) || (tail(appId).charAt(0).toUpperCase() + tail(appId).slice(1));
/** How a who clue reads on a chip and in the How sure row: "Me", "The Agent", "From Terminal". */
export function whoLabel(who: WhoClue, appName: AppName): string {
  if (who === WHO_ME) return "Me";
  if (isAgentApp(who)) return "The Agent";
  return `From ${nameOr(who, appName)}`;
}
/** How a result says who in a sentence: "you opened it", "from the Agent", "from Terminal". */
export function whoPhrase(who: WhoClue, appName: AppName): string {
  if (who === WHO_ME) return "you opened it";
  if (isAgentApp(who)) return "from the Agent";
  return `from ${nameOr(who, appName)}`;
}
/** What a result missed: "from Terminal, not you", "you opened it, not the Agent", "not known who opened it". */
export function whoMiss(got: WhoClue | undefined, want: WhoClue, appName: AppName): string {
  if (got === undefined) return "not known who opened it";
  const not = want === WHO_ME ? "you" : isAgentApp(want) ? "the Agent" : nameOr(want, appName);
  return `${whoPhrase(got, appName)}, not ${not}`;
}

/**
 * The who chips the sketch offers: Me first, then the Agent and the other apps that sent something in the record, most
 * often first (at most `max` in all). Ids only; the form names them.
 */
export function whoChoices(entries: readonly Pick<RecallEntry, "panes" | "dock" | "who">[], max = 5): WhoClue[] {
  const count = new Map<string, number>();
  for (const e of entries) {
    for (const v of [...e.panes, ...(e.dock ? [e.dock] : [])]) {
      const w = whoOf(e, v);
      if (w && w !== WHO_ME) count.set(w, (count.get(w) ?? 0) + 1);
    }
  }
  const apps = [...count.entries()].sort((a, b) => Number(isAgentApp(b[0])) - Number(isAgentApp(a[0])) || b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id);
  return [WHO_ME, ...apps].slice(0, Math.max(1, max));
}

// ------------------------------------------------------------------ typed ("the page from the Agent", "a PDF I opened myself")

const SURE_BEFORE = new Set(["definitely", "certainly", "surely", "absolutely", "sure"]);
const MAYBE_BEFORE = new Set(["maybe", "probably", "perhaps", "possibly"]);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * A who clue typed in the search, read only against the senders the record holds (`senders`, with their names) and "me":
 * "from the Agent", "the Agent sent", "sent by Terminal", "from Notes", "I opened it myself". Names are matched as typed. A how-sure word just before
 * it ("definitely from the Agent") or "for sure" just after marks it sure; "maybe", "probably" or "I think" before it marks
 * it a maybe, as the rest of the search does. Returns the clue, its level and the words left, or null.
 */
export function readWho(query: string, senders: readonly { id: string; name: string }[]): { who: WhoClue; sure: boolean; rest: string } | null {
  const raw = query.split(/\s+/).filter(Boolean);
  const w = raw.map(norm);
  // How many words from `at` name sender `s` ("the Agent", "Terminal"), or 0.
  const nameFits = (at: number, s: { id: string; name: string }): number => {
    const name = isAgentApp(s.id) ? "agent" : norm(s.name.split(/\s+/)[0] ?? "");
    const k = w[at] === "the" ? at + 1 : at;
    return name && w[k] === name ? k + 1 - at : 0;
  };
  let hit: { from: number; to: number; who: WhoClue } | undefined;
  for (let i = 0; i < w.length && !hit; i++) {
    // Me: "myself", with "I opened (it)" or "opened it" before it taken too.
    if (w[i] === "myself") {
      let from = i;
      if (w[from - 1] === "it") from--;
      if (w[from - 1] === "opened") from--;
      if (w[from - 1] === "i") from--;
      hit = { from, to: i + 1, who: WHO_ME };
      break;
    }
    for (const s of senders) {
      if (s.id === WHO_ME) continue;
      // "from X", "sent from X", "sent by X" (a bare "by" is a side word: "by the side of").
      if (w[i] === "from" || (w[i] === "by" && w[i - 1] === "sent")) {
        const n = nameFits(i + 1, s);
        if (n) { hit = { from: w[i - 1] === "sent" ? i - 1 : i, to: i + 1 + n, who: s.id }; break; }
      }
      // "X sent (me)".
      const n = nameFits(i, s);
      if (n && w[i + n] === "sent") { hit = { from: i, to: i + n + 1 + (w[i + n + 1] === "me" ? 1 : 0), who: s.id }; break; }
    }
  }
  if (!hit) return null;
  let { from, to } = hit;
  let sure = false;
  if (SURE_BEFORE.has(w[from - 1] ?? "")) { sure = true; from--; }
  else if (MAYBE_BEFORE.has(w[from - 1] ?? "")) from--;
  else if (w[from - 1] === "think" && w[from - 2] === "i") from -= 2;
  if (w[to] === "for" && (w[to + 1] === "sure" || w[to + 1] === "certain")) { sure = true; to += 2; }
  return { who: hit.who, sure, rest: [...raw.slice(0, from), ...raw.slice(to)].join(" ") };
}
