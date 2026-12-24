// The team room behind "Finishing in this block" (promises.ts), followed while Focus is open: what the people of the block that runs
// want to finish, how the last one went, and this person's own words in it. Nothing is written before they press Share. When their
// block is cancelled their words are taken away again.
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import type { FocusRow } from "./inFocus";
import { BLOCKS, blockOf, changeBlock, DAY_MS, endOfKey, foundBlock, lastCame, overPromises, planBlock, promiseId, promiseLines, promiseProblem, promiseValue, promiseWords, PROMISES_ROOM, withBlock, type CamePart, type How, type PromiseLine, type PromiseValue } from "./promises";
import type { FocusTogether } from "./useFocusTogether";
import type { InFocus } from "./useInFocus";
import { useKept } from "./useKept";
import { useTeamRoom } from "./useTeamRoom";

/** The block on the timer, as the page last read it. */
export interface TimerBlock { status: string; startedAt?: string; endsAt?: string }

export interface Promises {
  /** The project's or the workspace's name. */
  place: string;
  /** False for someone who may only look here, and while the room cannot be reached. */
  mayWrite: boolean;
  offline: boolean;
  /** The block that runs, when others are in it too. */
  on?: { key: string; lines: PromiseLine[]; /** The others, as far as they are known. */ people: string[]; /** What the person shared of it before, and took back. */ words?: string };
  /** The person's own words in the block that has just ended. `skipped`: they did not want to say how it went. */
  ended?: { key: string; words: string; how?: How; skipped: boolean; people: string[] };
  /** What came of the last block together, for a day. */
  came?: { end: number; parts: CamePart[] };
  /** Each answers whether it was done. While Mini cannot reach the workspace that takes until it can again. */
  share: (words: string) => Promise<boolean>;
  takeBack: () => Promise<boolean>;
  answer: (how: How) => Promise<boolean>;
  /** They would rather not say. */
  skip: () => void;
  /** The block that began at `startedAt` ends with the people of this line. */
  joined: (row: FocusRow) => (startedAt: string) => void;
}

/** Undefined in a personal workspace. */
export function usePromises(team: CollabScope | undefined, timer: TimerBlock | undefined, focus: InFocus | undefined, together: FocusTogether | undefined): Promises | undefined {
  const me = team?.self?.id, name = team?.self?.name ?? "", place = team?.key;
  const { room, rs } = useTeamRoom<PromiseValue>(PROMISES_ROOM, me ? place : undefined, promiseProblem);
  const kept = useKept(!!me, team?.workspaceId, BLOCKS);
  const now = Date.now(), blocks = kept.value, live = rs.status === "live", writable = !!room && !rs.readOnly && rs.status !== "access-removed";

  const began = timer?.startedAt, status = timer?.status, runs = status === "active" || status === "paused";
  const known = blocks?.find((b) => b.began === began);
  const end = timer?.endsAt ? Date.parse(timer.endsAt) : Number.NaN;
  // Both rooms have to be read: a plan's block has a key of its own.
  const found = blocks && me && place && began && status === "active" && end > now && live && together?.here && focus && !known
    ? foundBlock({ entries: rs.entries, plans: together.rows, rows: focus.rows, showing: focus.sharing === true, me, now, began: Date.parse(began), end }) : null;
  const block = known && known.place === place ? known : found && began && place ? { began, place, key: found } : undefined;
  useEffect(() => {
    if (found && began && place) void kept.change((b) => withBlock(b, { began, place, key: found }, Date.now()));
  }, [found, began, place]);

  // Cancelled, a block is not one they were in: their words go, and what came of it is not theirs to read. Brought back, it is again.
  const off = status === "cancelled", mine = block && me ? promiseId(block.key, me) : "", there = !!mine && rs.entries.some((e) => e.id === mine && e.by === me && !e.value.how);
  const taken = useRef("");
  useEffect(() => { if (runs) taken.current = ""; }, [runs]);
  useEffect(() => {
    if (block && began && place && (off || runs) && off !== !!block.off) void kept.change((b) => changeBlock(b, { began, place }, { off }));
  }, [off, runs, block?.off, block?.key]);
  useEffect(() => {
    // Asked once: another block may have the same end, and words that are shared there are another matter.
    if (!off || !there || !room || !writable || taken.current === `${began}`) return;
    taken.current = `${began}`;
    room.batch([{ op: "del", id: mine }]).catch(() => {});
  }, [off, there, room, writable, began]);

  // Each old entry is asked away once while the room is open: a refusal is not tried round and round.
  const tried = useRef(new Set<string>());
  useEffect(() => { tried.current.clear(); }, [room]);
  const [look, setLook] = useState(0);
  useEffect(() => {
    if (!room || !me || !writable || !live) return;
    const old = overPromises(rs.entries, me, Date.now()).filter((id) => !tried.current.has(id));
    if (!old.length) return;
    for (const id of old) tried.current.add(id);
    room.batch(old.map((id) => ({ op: "del" as const, id }))).catch(() => {});
  }, [room, me, rs.entries, writable, live, look]);

  // What came of a block leaves by itself.
  const goes = Math.min(...(blocks ?? []).map((b) => endOfKey(b.key) + DAY_MS).filter((t) => t > now));
  useEffect(() => {
    if (!Number.isFinite(goes)) return;
    const again = () => setLook((n) => n + 1), timer = setTimeout(again, Math.max(0, goes - Date.now()) + 20);
    // A computer that slept wakes with its timers late.
    const stop = mini.on("visibility", (v: boolean) => { if (v) again(); });
    return () => { clearTimeout(timer); stop(); };
  }, [goes]);

  if (!team || !me || !place) return undefined;
  const lines = block ? promiseLines(rs.entries, block.key, me, now) : [], own = lines.find((l) => l.me);
  const people = () => {
    if (!block) return [];
    const plan = together?.rows.find((r) => planBlock(r) === block.key), at = Math.floor(end / 60_000);
    const by = new Map([...(plan?.others ?? []), ...(runs ? focus?.rows.find((r) => Math.floor(r.until / 60_000) === at)?.others ?? [] : []), ...lines.filter((l) => !l.me)].map((p) => [p.id, p.name]));
    return [...by.values()].sort((a, b) => a.localeCompare(b));
  };
  const done = (p: Promise<void> | undefined) => (p ? p.then(() => true, () => false) : Promise.resolve(false));
  // That it was cancelled is known before it is kept.
  const came = blocks && lastCame(off ? blocks.filter((b) => b.began !== began) : blocks, rs.entries, { place, me, now });
  return {
    place: team.label.project ?? team.label.workspace,
    mayWrite: writable,
    offline: rs.status === "offline",
    ...(runs && block ? { on: { key: block.key, lines, people: people(), ...(block.words ? { words: block.words } : {}) } } : {}),
    ...(status === "completed" && block && own && now - endOfKey(block.key) < DAY_MS ? { ended: { key: block.key, words: own.words, ...(own.how ? { how: own.how } : {}), skipped: block.skipped === true, people: people() } } : {}),
    ...(came ? { came } : {}),
    share: async (text) => {
      const words = promiseWords(text);
      if (!room || !block || !words) return false;
      void kept.change((b) => changeBlock(withBlock(b, block, Date.now()), block, { words }));
      return done(room.batch([{ op: "set", id: promiseId(block.key, me), value: promiseValue(words, name) }]));
    },
    takeBack: () => done(mine ? room?.batch([{ op: "del", id: mine }]) : undefined),
    // On the words as they stand in the room, which another window may have changed.
    answer: (how) => {
      const at = mine ? room?.get(mine) : undefined;
      return done(at && at.by === me ? room?.batch([{ op: "set", id: mine, value: promiseValue(at.value.words, name, how) }]) : undefined);
    },
    skip: () => { if (block) void kept.change((b) => changeBlock(b, block, { skipped: true })); },
    joined: (row) => {
      const key = blockOf(row, { entries: rs.entries, plans: together?.rows ?? [], now: Date.now() });
      return (startedAt) => { void kept.change((b) => withBlock(b, { began: startedAt, place, key }, Date.now())); };
    },
  };
}
