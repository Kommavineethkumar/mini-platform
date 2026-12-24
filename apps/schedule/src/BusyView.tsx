// Share when you are busy: the room the shared times live in, this person's choice, and where they make it (busy.ts has the
// rules). The room is opened beside the shared schedule and only there: a personal workspace has none of this.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, Checkbox, Disclosure, ErrorNote, useCollabRoom } from "@mini/kit";
import { BUSY_DEVICE_KEY, BUSY_ROOM, HOW_IT_WORKS, WHAT_OTHERS_SEE, busyId, busyTimes, entriesOf, isCurrent, readBusy, readDevice, staleBusy, validBusy, type BusyTimes, type SharedBusy } from "./busy";
import { dayLabel } from "./freeTime";
import { startOfDay, type Person, type ScheduleEvent, type Stored } from "./model";

type BusyRoom = CollabRoom<BusyTimes, never>;
type EventRoom = CollabRoom<ScheduleEvent, never>;
const NONE: SharedBusy[] = [];
const explain = (e: unknown): string =>
  isCollabPermissionError(e) ? "Your role can no longer change what is shared here, so nothing changed." : e instanceof Error ? e.message : String(e);

export interface Busy {
  /** "off": nothing of this shows here. */
  state: "off" | "opening" | "failed" | "ready";
  /** This computer shares when this person is busy. */
  on: boolean;
  /** Another computer of theirs does. */
  elsewhere: boolean;
  readOnly: boolean;
  offline: boolean;
  /** Their role cannot take back what they shared: the last instant that is still in it. */
  stuckUntil: number | null;
  /** When people here are busy; this person's other computers are among them, under their own name. */
  shared: SharedBusy[];
  start: () => Promise<void>;
  /** Takes back everything this person shares here, from every computer. */
  stop: () => Promise<void>;
  retry: () => void;
}

const readOwn = async () => readDevice((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: BUSY_DEVICE_KEY }))?.value);
async function makeOwn(): Promise<string> {
  const made = await readOwn() ?? crypto.randomUUID();
  await mini.cap("storage.kv", "set", { key: BUSY_DEVICE_KEY, value: made });
  // Two windows can make one at the same time: the one that was kept is the one both use.
  return await readOwn() ?? made;
}

/**
 * `room`: the shared schedule. `onlyMe`: the room of this person's Only me events beside it, and `changed` is a new value
 * whenever something in it does. `owns`: the page is still in the workspace both belong to.
 */
export function useBusy({ room, onlyMe, changed, known, now, owns }: {
  room: EventRoom | null; onlyMe: EventRoom | null; changed: unknown; known: Person[]; now: number; owns: () => boolean;
}): Busy {
  const [opened, setOpened] = useState<{ of: EventRoom; room: BusyRoom; device: string | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const live = useRef<BusyRoom | null>(null);
  useEffect(() => {
    if (!room || !self?.id) return;
    let alive = true;
    let mine: BusyRoom | null = null;
    setFailed(false);
    const open = async () => {
      const [r, device] = await Promise.all([
        (mini as { collab: MiniCollab }).collab.room<BusyTimes, never>(BUSY_ROOM, { validate: validBusy, presenceMs: 0 }),
        // Unreadable, this computer only seems not to share: other people's times still count.
        readOwn().catch(() => null),
      ]);
      // The workspace can change while a room opens: busy times stay with the schedule they were shared beside.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      mine = r;
      live.current = r;
      setOpened({ of: room, room: r, device });
    };
    open().catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; live.current = null; mine?.close(); setOpened(null); };
  }, [room, self?.id, attempt]);

  const current = opened?.of === room ? opened : null;
  const mine = current?.room ?? null;
  const rs = useCollabRoom<BusyTimes, never>(mine);
  const ready = mine !== null && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";
  const id = self?.id && current?.device ? busyId(current.device, self.id) : null;
  const ours = ready && self ? entriesOf(rs.entries, self.id) : [];
  const on = ours.some((e) => e.id === id);

  // Turned on in another window of this computer, which made its word there.
  const unknown = !!mine && !current?.device && ours.length > 0;
  useEffect(() => {
    if (!unknown) return;
    readOwn().then((device) => { if (device && live.current === mine) setOpened((o) => (o?.room === mine ? { ...o, device } : o)); }, () => { /* it counts as another computer */ });
  }, [mine, unknown]);

  /** What would be shared now, read from the rooms themselves: a drawn copy can still be the last workspace's. Null while it cannot be told. */
  const timesNow = (): BusyTimes | null => {
    if (!room || !mine || live.current !== mine || !owns() || !onlyMe || onlyMe.status !== "live" || onlyMe.scope.workspaceId !== room.scope.workspaceId) return null;
    const events: Stored[] = onlyMe.entries().map((e) => ({ id: e.id, value: e.value, private: true, readOnly: true }));
    return busyTimes(events, Date.now());
  };

  // Keeps what is shared up to date: when an Only me event changes, when a day begins, and once on opening. It only ever
  // replaces the version it saw, so times taken back in another window or on another computer stay taken back.
  // It does not answer to a change of the entry itself: two copies of one computer would otherwise write over each other for ever.
  const [turn, setTurn] = useState(0);
  const [again, setAgain] = useState(false);
  const writing = useRef(false);
  const stopping = useRef(false);
  const today = startOfDay(now);
  useEffect(() => {
    if (!mine || !id || !self || !on || rs.status !== "live" || rs.readOnly || writing.current || stopping.current) return;
    const entry = mine.get(id);
    const fresh = timesNow();
    if (!fresh || !entry || entry.pending || entry.by !== self.id) return;
    if (isCurrent(entry.value, fresh, Date.now())) { setAgain(false); return; }
    writing.current = true;
    mine.update(id, fresh, { ifSeq: entry.seq }).then(() => {
      setAgain(false);
      // An Only me event that changed during the write is written after it.
      if (JSON.stringify(timesNow()) !== JSON.stringify(fresh)) setTurn((n) => n + 1);
      // A failed write waits for the clock.
    }, () => { setAgain(true); }).finally(() => { writing.current = false; });
  }, [mine, id, on, rs.status, rs.readOnly, onlyMe, changed, today, turn, again ? now : 0]);

  // Once for each opening: this person's times from computers they no longer use.
  const pruned = useRef(new WeakSet<BusyRoom>());
  useEffect(() => {
    if (!mine || !self?.id || rs.status !== "live" || rs.readOnly || pruned.current.has(mine)) return;
    pruned.current.add(mine);
    const ids = staleBusy(mine.entries(), self.id, id, Date.now());
    if (ids.length > 0) mine.batch(ids.map((x) => ({ op: "del" as const, id: x }))).catch(() => { /* they go another time */ });
  }, [mine, self?.id, id, rs.status, rs.readOnly]);

  const minute = Math.floor(now / 60_000);
  const shared = useMemo(() => {
    if (!ready || !self) return NONE;
    const names = new Map(known.filter((p) => !p.id.startsWith("name:")).map((p) => [p.id, p.name]));
    return readBusy(rs.entries, { own: id, me: { id: self.id, name: self.name }, names, now });
  }, [ready, rs.entries, id, known, self?.id, self?.name, minute]);

  const start = async () => {
    const fresh = timesNow();
    if (!mine || !self || !fresh) throw new Error("Your Only me events could not be read just now, so nothing was shared. Try again.");
    const device = current?.device ?? await makeOwn();
    // Making it took a moment: only ever write beside the schedule that was in view when it was asked for.
    if (live.current !== mine || !owns()) throw new Error("This schedule changed. Try again.");
    setOpened((o) => (o?.room === mine ? { ...o, device } : o));
    await mine.update(busyId(device, self.id), fresh);
    setTurn((n) => n + 1);
  };
  const stop = async () => {
    if (!mine || !self || live.current !== mine || !owns()) throw new Error("This schedule changed. Try again.");
    stopping.current = true;
    try {
      const ids = entriesOf(mine.entries(), self.id).map((e) => e.id);
      if (ids.length > 0) await mine.batch(ids.map((x) => ({ op: "del" as const, id: x })));
    } finally { stopping.current = false; }
  };

  const lastShared = rs.readOnly ? Math.max(0, ...ours.filter((e) => validBusy(e.id, e.value) === null).flatMap((e) => e.value.spans.map((s) => s[1]))) : 0;
  const wrote = (run: () => Promise<void>) => () => run().catch((e) => { throw new Error(explain(e)); });
  return {
    state: !room || !self?.id ? "off" : failed ? "failed" : ready ? "ready" : "opening",
    on, elsewhere: ours.some((e) => e.id !== id), readOnly: rs.readOnly, offline: rs.status === "offline",
    stuckUntil: lastShared > now ? lastShared : null,
    shared, start: wrote(start), stop: wrote(stop), retry: () => setAttempt((n) => n + 1),
  };
}

// ------------------------------------------------------------------ in the event dialog, under Only me

/** What Only me means here now, and the choice to let others see when this person is busy. It is no part of the event: it takes effect at once. */
export function BusyChoice({ busy }: { busy: Busy }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  /** Turned off while offline: the others have not heard yet. */
  const [left, setLeft] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async (on: boolean) => {
    setProblem(null);
    setLeft(false);
    setWorking(true);
    try {
      await (on ? busy.start() : busy.stop());
      if (alive.current) setLeft(!on && busy.offline);
    } catch (e) { if (alive.current) setProblem(explain(e)); }
    if (alive.current) setWorking(false);
  };
  const { state, on, elsewhere, readOnly, offline, stuckUntil } = busy;
  const choice = state === "ready" && !readOnly;
  return (
    <>
      <p class="when-said">{on && !readOnly ? "Stays on this device. Others here see only that you are busy then." : "Stays on this device. It is not shared and not synced to anyone."}</p>
      {choice && (
        <Disclosure class="busy-choice" title={<>Share when I’m busy<span class="known-said"><span class="sr-only">, </span>{on ? "On" : "Off"}</span></>} defaultOpen={!on && elsewhere}>
          <Checkbox checked={on} disabled={working || (offline && !on)} onChange={(v) => void run(v)} label="Share when I’m busy"
            sub={`${WHAT_OTHERS_SEE} ${HOW_IT_WORKS}${on && elsewhere ? " Turning it off stops your other computers too." : ""}`} />
          {!on && elsewhere && (
            <div class="busy-other">
              <p class="busy-say">Another computer of yours shares when you are busy here.</p>
              <Button size="sm" disabled={working} onClick={() => void run(false)}>Stop sharing</Button>
            </div>
          )}
          {offline && !on && <p class="busy-say" role="status">{left ? "You are offline. Others stop seeing when you are busy once you are back online." : "You are offline. Turn this on when you are back online."}</p>}
        </Disclosure>
      )}
      {stuckUntil !== null && <p class="busy-say">You shared when you are busy here before your role changed. Your role can’t take it back; the last of those times is on {dayLabel(stuckUntil - 1)}.</p>}
      {state === "failed" && (
        <div class="busy-other"><p class="busy-say" role="status">Whether you share when you are busy could not be loaded.</p><Button size="sm" onClick={busy.retry}>Try again</Button></div>
      )}
      {problem && <ErrorNote error={problem} />}
    </>
  );
}
