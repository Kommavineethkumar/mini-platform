// Passing paper (Labs, `labs.paper`), round thirty-three: a lend that follows its owner's scroll. The hub calls a lent pane "a
// live view of the owner's bundle", and round thirty listed "a lend following the owner's scroll" as not built: a lend followed
// the owner's view params (which note, which page), but not where the owner was in it, so "look at this part" still needed words.
//
//  - The holder's band ("Lent from Research · view only") has "Follow along", a toggle. Only that press starts following, and
//    only in this window. This window then says so on this device (`FOLLOW_KEY`, refreshed every few seconds while it follows).
//  - The owner's window, which shows the lent pane (the dashed "Lent to" strip, `lentOut`), asks its own pane `view.position`
//    a couple of times a second, and only while some window follows that lend. When the place changes it writes it
//    (`SCROLL_KEY`). Its strip then says "follows your scroll", so the owner knows their scrolling is being mirrored.
//  - The holder's window moves its lent pane there with `view.position.set` (frame/paperPosition.ts uses the same pair).
//  - The holder's own scrolling wins at once: a wheel, key or drag over a view-only lend (frame/LentScroll.tsx), or, for a
//    lend that can be edited, a place that is no longer where this window last put it, stops following, with "Follow again"
//    on its notice.
//
// Only a scroll position crosses, between windows of this device, in local storage. No text, selection or input. Nothing is
// sent, clicked or typed, and the owner's pane is only read. Following ends with the lend, when the pane leaves this window, on
// "Follow along" pressed again, and when the lab goes off (the watch is mounted only while it is on). A reload forgets it.
import { effect, signal } from "@preact/signals";
import { PLACE_REPLY_MS, VIEW_POSITION, VIEW_POSITION_SET, parsePlacedAnswer, parseReadingSpot, parseSpotToSet, type ReadingSpot } from "@mini/types/viewPosition";
import { callFrame, frameById } from "./bridge";
import { labPaper } from "../state/labSignals";
import { isActiveLend, paper, type PanePass } from "../state/passingPaper";
import { borrowed, lentOut } from "../state/paperRoomsStore";
import { selfWindowId } from "../state/runtimeBus";
import { toast } from "../state/store";
import { PREVIEW } from "../state/packPreview";
import { visibleInterval } from "../state/visibleInterval";

/** On this device: the windows that follow each lend's scroll now, pass id -> { window id -> when it last said so }. */
export const FOLLOW_KEY = "mini.passingPaper.follow.v1";
/** On this device: where the owner's pane of each followed lend is, pass id -> { x, y, at }. */
export const SCROLL_KEY = "mini.passingPaper.scroll.v1";
/** How often the owner's pane is read, and the holder's window looks for a new place, while something is followed. */
export const POLL_MS = 500;
/** How often a following window says again that it follows. */
export const BEAT_MS = 4000;
/** A window that has not said so for this long follows no more (it closed or went away without a word). */
export const STALE_MS = 12_000;
/** How far (a fraction of what can move) the holder's pane may stand from where this window put it before it counts as theirs. */
export const MOVED = 0.01;
/** How long the owner's pane is given to say where it is. */
const READ_MS = 400;

/** The lends this window follows the scroll of: pass ids. */
export const following = signal<ReadonlySet<string>>(new Set());
/** The owner's side: lends whose pane this window shows and some window follows now (the strip says so). */
export const followedOut = signal<ReadonlySet<string>>(new Set());

/** Holder: where this window last put each followed pane, read back after the move. */
const lastSet = new Map<string, ReadingSpot>();
/** Holder: the `at` of the owner's place this window last took. */
const lastTook = new Map<string, number>();
/** Holder: when this window last said it follows. */
const lastBeat = new Map<string, number>();
/** Passes with a read or a move in flight, so a slow app is not asked twice. */
const busy = new Set<string>();

const OFF = "“Lend or copy a pane” is off.";
const near = (a: ReadingSpot, b: ReadingSpot) => Math.abs(a.x - b.x) <= MOVED && Math.abs(a.y - b.y) <= MOVED;
const same = (a: ReadonlySet<string>, b: Set<string>) => a.size === b.size && [...b].every((x) => a.has(x));
const passOf = (id: string): PanePass | undefined => paper.peek().passes.find((p) => p.id === id);
/** The room or window a lend came from, for the holder's notices. */
const ownerName = (p: PanePass) => p.from?.name ?? "its owner";

function readMap(key: string): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch { return {}; }
}
function writeMap(key: string, map: Record<string, unknown>): void {
  if (PREVIEW) return; // a pack preview shares the person's storage and is no window to follow from
  try {
    if (Object.keys(map).length) localStorage.setItem(key, JSON.stringify(map)); else localStorage.removeItem(key);
  } catch { /* storage full or blocked */ }
}

/** The windows that follow `passId` and said so lately. */
function followers(map: Record<string, unknown>, passId: string, now: number): string[] {
  const v = map[passId];
  if (!v || typeof v !== "object" || Array.isArray(v)) return [];
  return Object.entries(v as Record<string, unknown>).filter(([, at]) => typeof at === "number" && now - at < STALE_MS && at <= now + STALE_MS).map(([w]) => w);
}

/** Say (`at`) or take back (`null`) that this window follows `passId`. */
function sayFollow(passId: string, at: number | null): void {
  const map = readMap(FOLLOW_KEY);
  const me = selfWindowId();
  const cur = map[passId] && typeof map[passId] === "object" && !Array.isArray(map[passId]) ? { ...(map[passId] as Record<string, unknown>) } : {};
  if (at === null) delete cur[me]; else cur[me] = at;
  if (Object.keys(cur).length) map[passId] = cur; else delete map[passId];
  writeMap(FOLLOW_KEY, map);
  if (at === null) lastBeat.delete(passId); else lastBeat.set(passId, at);
}

/** A place the owner's window wrote: two fractions and when. */
function placeOf(v: unknown): { spot: ReadingSpot; at: number } | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const at = (v as { at?: unknown }).at;
  const spot = parseSpotToSet(v);
  return spot && typeof at === "number" && Number.isFinite(at) ? { spot, at } : undefined;
}

/** Where a pane's main scroller is: the top when it says null, undefined when it cannot say (an older SDK, slow, gone). */
async function readPane(itemId: string, appId: string, waitMs = READ_MS): Promise<ReadingSpot | undefined> {
  const ctx = frameById(itemId);
  if (!ctx?.ready || ctx.appId !== appId) return undefined;
  const reply = await callFrame(ctx, VIEW_POSITION, {}, waitMs);
  if (reply.error) return undefined;
  return parseReadingSpot(reply.output) ?? { x: 0, y: 0 };
}

/** The view item this window shows `passId` as, a lend lent into it. */
function heldItem(passId: string): string | undefined {
  for (const [itemId, id] of borrowed.peek()) if (id === passId) return itemId;
  return undefined;
}

/** The holder's "Follow along". Only for an active lend this window shows. Whether it now follows. */
export function followHere(passId: string, now = Date.now()): boolean {
  if (!labPaper.peek()) { toast(OFF, { icon: "info" }); return false; }
  const p = passOf(passId);
  if (!p || !isActiveLend(p, now) || !heldItem(passId)) { toast("That lend is not shown here any more.", { icon: "info" }); return false; }
  if (following.peek().has(passId)) return true;
  following.value = new Set([...following.peek(), passId]);
  lastSet.delete(passId); lastTook.delete(passId);
  sayFollow(passId, now);
  void holderTick(now);
  return true;
}

/** Stop following `passId` here. `scrolled`: the holder moved the pane themselves, so say so and offer to follow again. */
export function stopFollowing(passId: string, why?: "scrolled"): void {
  const had = following.peek().has(passId);
  if (had) { const next = new Set(following.peek()); next.delete(passId); following.value = next; }
  lastSet.delete(passId); lastTook.delete(passId);
  sayFollow(passId, null);
  if (!had || why !== "scrolled") return;
  const p = passOf(passId);
  toast(`Stopped following ${p ? ownerName(p) : "its owner"}'s scroll, since you scrolled it yourself.`, { private: true, icon: "users", action: "Follow again", onAction: () => { followHere(passId); } });
}

/** The holder scrolled the lent pane `itemId` themselves (frame/LentScroll.tsx): their own scrolling wins. */
export function holderScrolled(itemId: string): void {
  const passId = borrowed.peek().get(itemId);
  if (passId && following.peek().has(passId)) stopFollowing(passId, "scrolled");
}

/** The owner's side: read each followed lend's pane this window shows, and write where it is when that changed. */
export async function ownerTick(now = Date.now()): Promise<void> {
  if (!labPaper.peek()) return;
  const follow = readMap(FOLLOW_KEY);
  const places = readMap(SCROLL_KEY);
  let changed = false;
  // A place is kept only for a lend still in force that some window follows.
  for (const id of Object.keys(places)) {
    const p = passOf(id);
    if (!p || !isActiveLend(p, now) || !followers(follow, id, now).length) { delete places[id]; changed = true; }
  }
  const out = new Set<string>();
  const reads: Promise<void>[] = [];
  for (const [itemId, passId] of lentOut.peek()) {
    const p = passOf(passId);
    if (!p || !isActiveLend(p, now) || !followers(follow, passId, now).length) continue;
    out.add(passId);
    if (busy.has(passId)) continue;
    busy.add(passId);
    reads.push(readPane(itemId, p.pane.appId).then((spot) => {
      if (!spot) return;
      const was = placeOf(places[passId]);
      if (was && was.spot.x === spot.x && was.spot.y === spot.y) return;
      places[passId] = { x: spot.x, y: spot.y, at: Math.max(Date.now(), (was?.at ?? 0) + 1) };
      changed = true;
    }).finally(() => { busy.delete(passId); }));
  }
  if (!same(followedOut.peek(), out)) followedOut.value = out;
  await Promise.all(reads);
  if (!changed) return;
  // Written over what is there now, so another owner window's places are kept.
  const fresh = readMap(SCROLL_KEY);
  for (const id of Object.keys(fresh)) if (!(id in places)) delete fresh[id];
  writeMap(SCROLL_KEY, { ...fresh, ...places });
}

/** The holder's side: say again that this window follows, and move each followed pane to its owner's place when that moved. */
export async function holderTick(now = Date.now()): Promise<void> {
  if (!labPaper.peek() || !following.peek().size) return;
  const places = readMap(SCROLL_KEY);
  const moves: Promise<void>[] = [];
  for (const passId of following.peek()) {
    const p = passOf(passId);
    const itemId = heldItem(passId);
    // The lend ended, or its pane left this window: nothing to follow.
    if (!p || !isActiveLend(p, now) || !itemId) { stopFollowing(passId); continue; }
    if (now - (lastBeat.get(passId) ?? 0) >= BEAT_MS) sayFollow(passId, now);
    const place = placeOf(places[passId]);
    if (!place || place.at <= (lastTook.get(passId) ?? 0) || busy.has(passId)) continue;
    const appId = p.place?.appId ?? p.window?.appId ?? p.pane.appId;
    const ctx = frameById(itemId);
    if (!ctx?.ready || ctx.appId !== appId) continue;
    busy.add(passId);
    moves.push((async () => {
      const was = lastSet.get(passId);
      if (was) {
        const here = await readPane(itemId, appId);
        if (!following.peek().has(passId)) return;
        if (here && !near(here, was)) { stopFollowing(passId, "scrolled"); return; }
      }
      const reply = await callFrame(ctx, VIEW_POSITION_SET, place.spot, PLACE_REPLY_MS);
      if (!following.peek().has(passId)) return;
      lastTook.set(passId, place.at);
      if (reply.error || !parsePlacedAnswer(reply.output).placed) return;
      lastSet.set(passId, (await readPane(itemId, appId)) ?? place.spot);
    })().finally(() => { busy.delete(passId); }));
  }
  await Promise.all(moves);
}

/** While the lab is on (mounted by frame/PassingPaper.tsx): both sides, on a timer and on the other window's word. */
export function watchFollow(): () => void {
  const tick = () => { void ownerTick(); void holderTick(); };
  let stopTimer: (() => void) | null = null;
  // Ticks run only while this window follows, is followed, or has something lent; a follow from another window arrives as a storage event.
  const stopWatch = effect(() => {
    const work = following.value.size > 0 || followedOut.value.size > 0 || lentOut.value.size > 0;
    if (work && !stopTimer) stopTimer = visibleInterval(tick, POLL_MS);
    else if (!work && stopTimer) { stopTimer(); stopTimer = null; }
  });
  const onStorage = (e: StorageEvent) => { if (e.key === SCROLL_KEY) void holderTick(); else if (e.key === FOLLOW_KEY) void ownerTick(); };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  tick();
  return () => {
    stopWatch();
    stopTimer?.();
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
    for (const id of following.peek()) sayFollow(id, null);
    following.value = new Set();
    followedOut.value = new Set();
    lastSet.clear(); lastTook.clear();
  };
}

export function __resetPaperFollowForTests(): void {
  following.value = new Set(); followedOut.value = new Set();
  lastSet.clear(); lastTook.clear(); lastBeat.clear(); busy.clear();
  try { localStorage.removeItem(FOLLOW_KEY); localStorage.removeItem(SCROLL_KEY); } catch { /* none */ }
}
