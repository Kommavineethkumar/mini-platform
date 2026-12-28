// How the records in the open note's Preview are now (model.ts): asked when the note opens or gets another one, when the person comes back,
// once a minute while it is in sight, and soon after Mini says that somebody changed one. Held in memory while the note is open.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type MiniShared } from "@mini/sdk";
import { type RecordCard, type RecordChoice, type RecordRef, withChoice } from "@mini/types/recordCard";
import { nextStates, recordsIn, refKey, setTo, type RecordStates } from "./model";

/** A teammate typing in a record writes it again and again: it is read once they rest this long. */
const HEARD_MS = 300, EACH_MS = 60_000, UNDO_MS = 10_000;
const NONE: RecordStates = new Map();

/** Mini's side of it, or null where this Mini has none: a link then stays a link. */
export function sharedHere(): MiniShared | null {
  try { const s = (mini as Partial<typeof mini>).shared; return typeof s?.look === "function" ? s : null; } catch { return null; }
}

/** What the last change of a status left to say on its card. */
export interface Said { text: string; bad?: true; undo?: () => void }
export interface RecordCards {
  states: RecordStates;
  said: ReadonlyMap<string, Said>;
  change(r: RecordCard, to: RecordChoice): void;
}

export function useRecordCards(text: string, on: boolean, workspace: string | undefined): RecordCards {
  const refs = useMemo(() => (on ? recordsIn(text, workspace) : []), [text, on, workspace]), key = refs.map(refKey).sort().join("\n");
  const [states, setStates] = useState<RecordStates>(NONE), [going, setGoing] = useState<ReadonlyMap<string, RecordChoice>>(new Map()), [said, setSaid] = useState<ReadonlyMap<string, Said>>(new Map());
  const want = useRef(refs), known = useRef(states);
  want.current = refs;
  known.current = states;

  const self = useMemo(() => {
    let alive = false, round = 0;
    /** What was changed from here, and when: an answer that was on its way by then is older than that. */
    const changed = new Map<string, number>(), timers = new Set<ReturnType<typeof setTimeout>>();
    const look = async (some: readonly RecordRef[]): Promise<void> => {
      const s = sharedHere(), at = ++round;
      if (!s || !some.length || document.visibilityState === "hidden") return;
      const looked = await s.look(some).catch(() => null), fresh = some.filter((r) => (changed.get(refKey(r)) ?? 0) < at);
      if (alive) setStates((was) => nextStates(was, fresh, looked));
    };
    const tell = (k: string, said: Said | null) => { if (alive) setSaid((m) => { const next = new Map(m); if (said) next.set(k, said); else next.delete(k); return next; }); };
    const busy = new Set<string>();
    /** `to` null: back to no status, for Undo of the first one. */
    const set = async (r: RecordCard, to: RecordChoice | null, back: boolean): Promise<void> => {
      const s = sharedHere(), k = refKey(r), was = r.status;
      if (!s || !was || busy.has(k) || was.value === (to?.value ?? null)) return;
      busy.add(k);
      tell(k, null);
      const shown: RecordChoice = to ?? { label: "", value: "", done: false };
      setGoing((m) => new Map(m).set(k, shown));
      const got = await s.set(setTo(r, was.field, to?.value ?? null, was.value)).catch(() => ({ ok: false as const, why: "Mini did not answer. Try again." }));
      busy.delete(k);
      if (!alive) return;
      changed.set(k, ++round);
      const now = withChoice(r, shown), after: RecordCard = to || !now.status ? now : { ...now, status: { ...now.status, value: null } };
      if (got.ok) setStates((m) => new Map(m).set(k, { app: r.app, key: r.key, is: "here", record: after }));
      setGoing((m) => { const next = new Map(m); next.delete(k); return next; });
      const old = was.value === null ? null : { label: was.label, value: was.value, done: was.done };
      const say: Said = !got.ok ? { text: `It was not changed. ${got.why}`, bad: true } : back ? { text: to ? `Back to ${to.label}` : "Back to no status" } : { text: `Now ${shown.label}`, undo: () => { void set(after, old, true); } };
      tell(k, say);
      if (got.ok) { const timer = setTimeout(() => { timers.delete(timer); if (alive) setSaid((m) => { if (m.get(k) !== say) return m; const next = new Map(m); next.delete(k); return next; }); }, UNDO_MS); timers.add(timer); }
      await look([r]);
    };
    return { look, set, start: () => { alive = true; }, stop: () => { alive = false; for (const t of timers) clearTimeout(t); timers.clear(); } };
  }, []);
  useEffect(() => { self.start(); return self.stop; }, [self]);

  useEffect(() => {
    setStates((was) => (key ? new Map(want.current.flatMap((r) => { const s = was.get(refKey(r)); return s ? [[refKey(r), s] as const] : []; })) : NONE));
    void self.look(want.current.filter((r) => !known.current.has(refKey(r))));
  }, [self, key]);
  useEffect(() => {
    if (!key) return;
    const all = () => { void self.look(want.current); }, stale = new Map<string, RecordRef>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const heard = sharedHere()?.onRecords?.(({ app, keys }) => {
      for (const r of want.current) if (!app || (r.app === app && (!keys || keys.includes(r.key)))) stale.set(refKey(r), r);
      clearTimeout(timer);
      timer = setTimeout(() => { const some = [...stale.values()]; stale.clear(); void self.look(some); }, HEARD_MS);
    });
    const each = setInterval(all, EACH_MS);
    document.addEventListener("visibilitychange", all);
    window.addEventListener("focus", all);
    return () => { heard?.(); clearTimeout(timer); clearInterval(each); document.removeEventListener("visibilitychange", all); window.removeEventListener("focus", all); };
  }, [self, key]);

  return useMemo(() => ({
    said, change: (r: RecordCard, to: RecordChoice) => { void self.set(r, to, false); },
    // A status on its way stands where it is going.
    states: !going.size ? states : new Map([...states].map(([k, s]) => { const to = going.get(k); return [k, to && s.is === "here" ? { ...s, record: withChoice(s.record, to) } : s] as const; })),
  }), [self, states, going, said]);
}
