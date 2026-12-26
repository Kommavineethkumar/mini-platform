// What Schedule has for the plans the person is in (keepFree.ts), read when that can have changed: a plan of theirs comes, goes or moves,
// Focus comes back into view, or something was pressed here. With no plan of theirs nothing is asked, and nothing is written but on a press.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { actionIds, samePlace } from "./focusTasks";
import { here } from "./FocusTasksView";
import type { PlanRow } from "./focusTogether";
import { ABOUT_ACTION, ADD_ACTION, canKeep, eventInput, FOCUS_APP, freeEvents, freeState, KEPT_KEY, leftOver, notDone, parseKept, SCHEDULE_APP, UNDO_ACTION, withKept, withoutKept, type FreeEvent, type FreeState, type KeptEvent } from "./keepFree";
import { askFor } from "./nextEvent";
import { useKept, type KeptKey } from "./useKept";

const KEPT: KeptKey<KeptEvent[]> = { key: KEPT_KEY, parse: parseKept, pack: (v) => (v.length ? v : undefined) };
const NONE: FreeEvent[] = [];

/** `ok`: it is as the person asked. `problem`: said in sight; `open` when Schedule is the place to go on. */
export interface FreeDone { ok: boolean; problem?: string; /** The day to open Schedule on. */ open?: number }

export interface KeepFree {
  /** Undefined until Schedule has said, and without one. */
  of: (row: PlanRow) => FreeState | undefined;
  /** Kept for plans the person is out of now. */
  left: FreeEvent[];
  /** The plan something is being done for, and whether the person is asked first. */
  busy: { tag: string; asking: boolean } | undefined;
  keep: (row: PlanRow) => Promise<FreeDone | undefined>;
  /** Kept at the time the plan has now, and then not at the one before. */
  move: (row: PlanRow, from: FreeEvent) => Promise<FreeDone | undefined>;
  takeOut: (e: FreeEvent) => Promise<FreeDone | undefined>;
  /** It stays in Schedule, and Focus says no more of it. */
  forget: (e: FreeEvent) => void;
  open: (at: number) => void;
}

/** `rows`: the plans for one time. `known`: those are all there are. */
export function useKeepFree(rows: readonly PlanRow[], known: boolean, on: boolean): KeepFree {
  const place = here(), kept = useKept(true, place?.workspace, KEPT), mine = rows.filter((r) => r.me);
  const [events, setEvents] = useState<FreeEvent[]>(), [busy, setBusy] = useState<KeepFree["busy"]>();
  const tags = [...new Set([...mine.map((r) => r.tag), ...(kept.value ?? []).filter((k) => samePlace(k.place, place)).map((k) => k.tag)])].sort();
  const turn = useRef(0), alive = useRef(true), stop = useRef<AbortController>(), working = useRef(false), ask = useRef(tags);
  ask.current = on ? tags : [];
  const look = async () => {
    const t = ++turn.current, from = here();
    if (!ask.current.length) { setEvents(undefined); return; }
    // Mini is asked which actions are here first, so a Schedule that is not installed is never asked.
    const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
    const found = canKeep(ids) && t === turn.current ? freeEvents(await mini.call<unknown>(ABOUT_ACTION, { app: FOCUS_APP, tasks: ask.current }).catch(() => null)) : null;
    if (t === turn.current && alive.current && samePlace(from, here())) setEvents(found ?? undefined);
  };
  const what = `${on} ${tags.join()} ${mine.map((r) => r.key).join()}`;
  useEffect(() => { if (on) void look(); }, [what]);
  useEffect(() => {
    alive.current = true;
    const off = mini.on("visibility", (v: boolean) => { if (v && !working.current) void look(); });
    return () => { alive.current = false; turn.current++; stop.current?.abort(); off(); };
  }, []);

  const run = async (tag: string, act: (call: (action: string, input: unknown) => Promise<unknown>) => Promise<FreeDone>): Promise<FreeDone | undefined> => {
    if (working.current) return undefined;
    working.current = true;
    setBusy({ tag, asking: false });
    stop.current = new AbortController();
    const { signal } = stop.current;
    const done = await act(async (action, input) => {
      const r = await mini.invokeOrWait(action, input, { signal, onPending: () => { if (alive.current) setBusy({ tag, asking: true }); } });
      if (r.status !== "ok") throw r.status === "denied" ? r.error : { code: "timeout" };
      return r.output;
    });
    // Whatever was answered, what is in Schedule now is what the line says.
    if (alive.current) await look();
    working.current = false;
    if (!alive.current) return undefined;
    setBusy(undefined);
    return done;
  };
  type Call = (action: string, input: unknown) => Promise<unknown>;
  const add = async (row: PlanRow, call: Call): Promise<FreeDone> => {
    const from = here(), not = "It was not kept free in your Schedule";
    if (row.start <= Date.now()) return { ok: false, problem: `${not}. That time has begun.` };
    try {
      const r = (await call(ADD_ACTION, eventInput(row.tag, row))) as { created?: unknown; id?: unknown; version?: unknown; message?: unknown } | null, id = r?.id;
      // Asked twice, Schedule answers with the event that is there.
      if (typeof id !== "string" || !id) return { ok: false, problem: notDone(not, { message: r?.message }) };
      if (r?.created === true && from) await kept.change((all) => withKept(all, { tag: row.tag, eventId: id, start: row.start, place: from, ...(typeof r.version === "number" ? { version: r.version } : {}) }, Date.now()));
      return { ok: true };
    } catch (e) { return { ok: false, problem: notDone(not, e) }; }
  };
  const remove = async (e: FreeEvent, call: Call, not = "It is still in your Schedule"): Promise<FreeDone> => {
    const version = kept.value?.find((k) => k.eventId === e.eventId)?.version;
    if (version === undefined) return { ok: false, problem: `${not}, and can only be changed there.`, open: e.start };
    try {
      const r = (await call(UNDO_ACTION, { id: e.eventId, version })) as { removed?: unknown; message?: unknown } | null;
      if (r?.removed !== true) {
        // Deleted there a moment ago: that is what was asked for.
        const now = freeEvents(await mini.call<unknown>(ABOUT_ACTION, { app: FOCUS_APP, tasks: [e.tag] }).catch(() => null));
        if (!now || now.some((x) => x.eventId === e.eventId)) return { ok: false, problem: notDone(not, { message: r?.message }), open: e.start };
      }
      await kept.change((all) => withoutKept(all, (k) => k.eventId === e.eventId));
      return { ok: true };
    } catch (x) { return { ok: false, problem: notDone(not, x), open: e.start }; }
  };
  const rowsNow = events ?? NONE;
  return {
    of: (row) => (events && row.me && !row.series ? freeState(row, events) : undefined),
    left: known ? leftOver(rowsNow, kept.value ?? [], rows, place, Date.now()) : NONE,
    busy,
    keep: (row) => run(row.tag, (call) => add(row, call)),
    // First the new one, so that no time is lost when the second step is refused.
    move: (row, from) => run(row.tag, async (call) => { const came = await add(row, call); return came.ok ? remove(from, call, "The new time is kept free, but the one before is still in your Schedule") : came; }),
    takeOut: (e) => run(e.tag, (call) => remove(e, call)),
    forget: (e) => { void kept.change((all) => withoutKept(all, (k) => k.eventId === e.eventId)); },
    open: (at) => { void mini.ui.openView({ app: SCHEDULE_APP, view: "main", params: { day: askFor(at).from, at: Date.now() } }); },
  };
}
