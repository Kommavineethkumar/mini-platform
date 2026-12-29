// Records of made apps on the cards of one of Mini's own apps, kept as they are now (docs/design/made-app-links.md): asked about when a card
// comes into the view, when the person comes back, once a minute while the view is in sight, and soon after Mini says that somebody
// changed one. A status changed on a card stands there at once, and Undo is offered for a moment. Without a framework: a view
// subscribes to the one record its card shows, so a change draws that card again and no other. What was read is held in memory only.
import { type Looked, RECORD_LIMITS, type RecordCard, type RecordChoice, type RecordRef, withChoice } from "@mini/types/recordCard";
import type { MiniShared } from "./shared";

/** A teammate typing in a record writes it again and again: it is read once they rest this long. */
export const HEARD_MS = 300;
export const EACH_MS = 60_000, UNDO_MS = 10_000;

export const refKey = (r: RecordRef): string => `${r.app} ${r.key}`;
/** What the last change of a status left to say on its card. */
export interface Said { text: string; bad?: true; undo?: () => void; /** The status it speaks of: with another one it no longer holds. */ at?: string | number | boolean | null }

/** How a record is after an answer, over what was known: out of reach, the last of it stays. Without an answer it could not be read. */
export function lookedNow(r: RecordRef, was: Looked | undefined, looked: readonly Looked[] | null): Looked {
  const now = looked?.find((l) => refKey(l) === refKey(r)) ?? { app: r.app, key: r.key, is: "away" as const }, last = was?.is === "here" || was?.is === "away" ? was.record : undefined;
  return now.is === "away" && !now.record && last ? { ...now, record: last } : now;
}

export type RecordHost = Pick<MiniShared, "look" | "set"> & Partial<Pick<MiniShared, "onRecords">>;
export interface RecordWatch {
  /** The records on show. One that was not there is asked about now; one that is gone is forgotten. */
  want(refs: readonly RecordRef[]): void;
  /** How it is now, with a status on its way where it is going. Undefined until Mini has answered. */
  of(key: string): Looked | undefined;
  said(key: string): Said | undefined;
  change(r: RecordCard, to: RecordChoice): void;
  /** Called when what is known of that record changed; without a key, of any. Returns the stop function. */
  subscribe(fn: () => void, key?: string): () => void;
  /** Hears Mini and the window from here on. Returns the stop function. */
  start(): () => void;
}

/** `host`: Mini's side, or null in a Mini without it. */
export function recordWatch(host: () => RecordHost | null): RecordWatch {
  let refs = new Map<string, RecordRef>(), alive = false, round = 0;
  const states = new Map<string, Looked>(), going = new Map<string, RecordChoice>(), said = new Map<string, Said>();
  const listeners = new Map<() => void, string | undefined>(), timers = new Set<ReturnType<typeof setTimeout>>();
  /** What was changed from here, and when: an answer that was on its way by then is older than that. */
  const changed = new Map<string, number>(), busy = new Set<string>();

  const tell = (keys: ReadonlySet<string>): void => { if (keys.size) for (const [fn, key] of [...listeners]) if (key === undefined || keys.has(key)) fn(); };
  const say = (key: string, words: Said | null): void => { if (words) said.set(key, words); else if (!said.delete(key)) return; tell(new Set([key])); };

  async function look(some: readonly RecordRef[]): Promise<void> {
    const h = host();
    if (!h || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
    for (let i = 0; i < some.length; i += RECORD_LIMITS.look) {
      const part = some.slice(i, i + RECORD_LIMITS.look), at = ++round, looked = await h.look(part).catch(() => null), news = new Set<string>();
      if (!alive) return;
      for (const r of part) {
        const key = refKey(r), was = states.get(key);
        if (!refs.has(key) || (changed.get(key) ?? 0) >= at) continue;
        const now = lookedNow(r, was, looked);
        if (JSON.stringify(now) === JSON.stringify(was)) continue;
        states.set(key, now);
        news.add(key);
        // A teammate gave it another status, or the team is back: what was said here is over.
        const words = said.get(key);
        if (words && now.is === "here" && (words.bad ? was?.is === "away" : now.record.status?.value !== words.at)) said.delete(key);
      }
      tell(news);
    }
  }

  /** `to` null: back to no status, for Undo of the first one. */
  async function set(r: RecordCard, to: RecordChoice | null, back: boolean): Promise<void> {
    const h = host(), key = refKey(r), was = r.status;
    if (!h || !was || busy.has(key) || was.value === (to?.value ?? null)) return;
    busy.add(key);
    said.delete(key);
    const shown: RecordChoice = to ?? { label: "", value: "", done: false };
    going.set(key, shown);
    tell(new Set([key]));
    // Sent with the value it had, so a teammate's change in between stays.
    const got = await h.set({ app: r.app, key: r.key, fields: { [was.field]: to?.value ?? null }, expect: { [was.field]: was.value } }).catch(() => ({ ok: false as const, why: "Mini did not answer. Try again." }));
    busy.delete(key);
    going.delete(key);
    if (!alive) return;
    changed.set(key, ++round);
    const now = withChoice(r, shown), after: RecordCard = to || !now.status ? now : { ...now, status: { ...now.status, value: null } };
    if (got.ok) states.set(key, { app: r.app, key: r.key, is: "here", record: after });
    const old = was.value === null ? null : { label: was.label, value: was.value, done: was.done };
    const at = to?.value ?? null;
    const words: Said = !got.ok ? { text: `It was not changed. ${got.why}`, bad: true } : back ? { text: to ? `Back to ${to.label}` : "Back to no status", at } : { text: `Now ${shown.label}`, at, undo: () => { void set(after, old, true); } };
    say(key, words);
    if (got.ok) { const timer = setTimeout(() => { timers.delete(timer); if (said.get(key) === words) say(key, null); }, UNDO_MS); timers.add(timer); }
    await look([r]);
  }

  return {
    want(next) {
      const was = refs;
      refs = new Map(next.map((r) => [refKey(r), { app: r.app, key: r.key }]));
      for (const key of states.keys()) if (!refs.has(key)) states.delete(key);
      const fresh = [...refs].flatMap(([key, r]) => (was.has(key) && states.has(key) ? [] : [r]));
      if (alive && fresh.length) void look(fresh);
    },
    of(key) {
      const now = states.get(key), to = going.get(key);
      return to && now?.is === "here" ? { ...now, record: withChoice(now.record, to) } : now;
    },
    said: (key) => said.get(key),
    change: (r, to) => { void set(r, to, false); },
    subscribe(fn, key) { listeners.set(fn, key); return () => { listeners.delete(fn); }; },
    start() {
      alive = true;
      const all = (): void => { void look([...refs.values()]); }, stale = new Set<string>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const heard = host()?.onRecords?.(({ app, keys }) => {
        for (const [key, r] of refs) if (!app || (r.app === app && (!keys || keys.includes(r.key)))) stale.add(key);
        clearTimeout(timer);
        timer = setTimeout(() => { const some = [...stale].flatMap((k) => refs.get(k) ?? []); stale.clear(); void look(some); }, HEARD_MS);
      });
      const each = setInterval(all, EACH_MS);
      document.addEventListener("visibilitychange", all);
      window.addEventListener("focus", all);
      all();
      return () => {
        alive = false;
        heard?.();
        clearTimeout(timer);
        clearInterval(each);
        for (const t of timers) clearTimeout(t);
        timers.clear();
        document.removeEventListener("visibilitychange", all);
        window.removeEventListener("focus", all);
      };
    },
  };
}
