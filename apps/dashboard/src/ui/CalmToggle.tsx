// Only what changed (Labs, `labsCalmboard`): the toggle in the Dashboard's bar and the record behind it. App.tsx mounts it only
// while the lab is on. It reads the tiles' own state signals, asks no app for anything, and keeps digests (core/calm.ts) in this
// workspace's storage. A look begins when the Dashboard comes on screen and ends when it goes; what was on screen then is what the
// next look today is compared with. The marks go to ui/Grid.tsx through `calmMarks`; unmounting takes them away.
import { effect } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { ToolbarButton } from "@mini/kit";
import { CALM_KEY, SAME_LOOK_MS, baseFor, calmLine, digestOf, fromToday, marksOf, parseCalm, type CalmMark, type CalmRecord, type Look } from "../core/calm";
import type { Store } from "../store";
import { waitingCount } from "./builtins";
import { calmMarks } from "./ctx";
import { audience, redact } from "./Redacted";

/** While the Dashboard is on screen its record is written at most this often (and always when it goes). */
const SAVE_MS = 30_000;
const NONE: ReadonlyMap<string, CalmMark> = new Map();

export function CalmToggle({ store }: { store: Store }) {
  const [on, setOn] = useState<boolean | null>(null); // null until the record is read
  const [line, setLine] = useState("");
  const [flip, setFlip] = useState<((v: boolean) => void) | null>(null);
  void store.doc.value; // subscribe: another workspace comes with another layout, and has a record of its own
  const ws = store.docWorkspace;

  useEffect(() => {
    let gone = false, stop = () => {};
    void Promise.resolve().then(() => store.kv.get(CALM_KEY, ws)).then(parseCalm, () => parseCalm(null)).then((r) => {
      if (gone) return;
      const watch = watchCalm(store, ws, r, (v, words) => { setOn(v); setLine(words); });
      setFlip(() => watch.flip);
      stop = watch.stop;
    });
    return () => { gone = true; stop(); setOn(null); };
  }, [store, ws]);

  if (on === null || !flip || store.editing.value) return null;
  return (
    <>
      {on && <span class="muted org-note calm-line" role="status">{line}</span>}
      <ToolbarButton kind="ghost" icon="eye" pressed={on} title="Soften the tiles that say the same as when you last looked today" onClick={() => flip(!on)}>Only what changed</ToolbarButton>
    </>
  );
}

/** Follow the tiles from a stored record. `draw` hears whether it is on, and the line beside the toggle. */
export function watchCalm(store: Store, ws: string, record: CalmRecord, draw: (on: boolean, line: string) => void, now: () => number = Date.now): { flip(on: boolean): void; stop(): void } {
  let base = baseFor(record, now());
  let on = record.on;
  /** What each tile last said. A tile that cannot be read now keeps what it said before, so the next look compares with that. */
  let tiles = new Map(Object.entries(fromToday(record.seen, now())?.tiles ?? {}));
  // Started off screen: nobody is looking yet, so the last look still ended when the record says it did.
  let left: number | null = store.hiddenSince.peek() === null ? null : record.seen?.at ?? now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const known = new WeakMap<object, string | null>();

  const save = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    const seen: Look = { at: left ?? now(), tiles: Object.fromEntries(tiles) };
    const r: CalmRecord = { on, base, seen };
    Promise.resolve().then(() => store.kv.set(CALM_KEY, r, ws)).catch(() => { /* best effort: the next look has less to compare with */ });
  };

  const scan = () => {
    const doc = store.doc.value, away = store.hiddenSince.value;
    void store.minute.value; // midnight ends what today is compared with
    void audience.value; // subscribe: `redact` reads the current audience
    if (!doc || store.docWorkspace !== ws) return;
    if (away !== null) { if (left === null) { left = away; save(); } return; }
    const t = now();
    if (left !== null) {
      if (t - left >= SAME_LOOK_MS) base = tiles.size ? { at: left, tiles: Object.fromEntries(tiles) } : null;
      left = null;
    }
    base = fromToday(base, t);
    const next = new Map<string, string>(), sure = new Map<string, string>();
    let loading = false;
    const aside = store.dayParts.aside.value; // kept for another part of the day (Labs): not on screen, so not part of this look
    for (const inst of doc.items) {
      if (aside.has(inst.id)) continue;
      const st = store.state(inst.id).value, before = tiles.get(inst.id);
      if (before !== undefined) next.set(inst.id, before);
      if (st.status === "loading" && st.data === undefined && !st.late) loading = true;
      if (st.status !== "ok" || st.host || typeof st.data !== "object" || st.data === null || store.takenText(inst, st)) continue;
      let d = known.get(st.data);
      if (d === undefined) { d = digestOf(inst.ref, st.data); known.set(st.data, d); }
      if (d === null) continue;
      next.set(inst.id, d);
      // Hidden for the audience: neither softened nor called changed. Something waiting for the person never goes soft.
      const open = inst.ref.t === "builtin" || redact(st.data, store.decl(inst)?.privacy).level === "full";
      const waits = inst.ref.t === "builtin" && !!waitingCount(inst.ref.id, st.data) && base?.tiles[inst.id] === d;
      if (open && !waits) sure.set(inst.id, d);
    }
    const moved = next.size !== tiles.size || [...next].some(([id, d]) => tiles.get(id) !== d);
    tiles = next;
    if (moved && !timer) timer = setTimeout(save, SAVE_MS);
    const marks = on ? marksOf(base, sure) : NONE;
    const cur = calmMarks.peek();
    if (marks.size !== cur.size || [...marks].some(([id, m]) => cur.get(id) !== m)) calmMarks.value = marks;
    draw(on, calmLine(base, marks, loading));
  };
  let stop = effect(scan);
  return {
    flip(v) { on = v; stop(); stop = effect(scan); save(); },
    stop() { stop(); save(); calmMarks.value = NONE; },
  };
}
