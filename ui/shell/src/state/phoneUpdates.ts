// Page updates on the paired phone (docs/design/page-updates-phone.md), the computer's side. While a phone is paired that may read what is
// on this computer, the shell asks the Browser what of the pages the person has Mini watch goes to it (`browser.watch.phone.v1`, which
// leaves out whatever must not) and publishes that in its Remote state (state/remoteSync.ts). From a paired phone it takes three
// things: that somebody looks at the list, that pages were seen there, and that one is to open here. The model, its limits and its
// checks are apps/remote/src/pageupdates.ts.
//
// "Seen" is the Browser's one time per page (`browser.watch.seen.v1`), so a page seen on a phone is quiet on the computer and on every
// other phone. It counts only for a page the Browser itself still has news of, and only up to what was in front of the person.
// While no such phone is paired nothing is asked. While Mini is locked nothing is asked either, and the phone hears only that.
import { computed, effect, signal } from "@preact/signals";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { phoneReads, type PairedPhones } from "../../../../apps/remote/src/phones";
import { parseUpdatesDigest, parseUpdatesWire, placeMark, type SeenMark, type UpdatesDigest, type UpdatesLast, type UpdatesWire } from "../../../../apps/remote/src/pageupdates";
import { api, explain, req } from "../api/client";
import { lockedNow } from "./audience";
import { activeContext, eventTaps, openView } from "./store";

const BROWSER = MINI.browser, LIST = "browser.watch.phone.v1", SEEN = "browser.watch.seen.v1";
/** How often it looks whether a phone is paired, and reads the list again for one that is. */
export const LOOK_EVERY_MS = 60_000;
/** While a code waits for a phone it looks this often: one that may only read cannot say that it is there. */
export const WAITING_MS = 4000;
/** Changes close together are read once. */
export const SETTLE_MS = 1500;
/** A phone that opens its list gets a fresh one, but not more often than this. */
const FRESH_MS = 5000;
/** Presses remembered, so a retried or doubled command from the phone acts once. */
const PRESSED_MAX = 64;

export interface PhoneUpdatesDeps { phones(): Promise<PairedPhones & { scope?: string; active?: boolean }>; invoke(r: InvokeRequest): Promise<InvokeResponse> }
const live: PhoneUpdatesDeps = { phones: () => req("GET", "/api/v1/remote/pairing"), invoke: (r) => api.invoke(r) };
let deps = live;

type Known = Pick<UpdatesDigest, "place" | "items" | "more" | "quietUntil">;
/** What the Browser last said, or null: no phone that may read it, no Browser, or the person has it off. */
const known = signal<Known | null>(null);
const last = signal<UpdatesLast | null>(null);
/** What the shell publishes for the paired phone. While Mini is locked it says only that something is new, when something is. */
export const phoneUpdatesDigest = computed<UpdatesDigest | null>(() => {
  const k = known.value;
  if (!k) return null;
  return lockedNow.value ? (k.items.length ? { v: 1, place: k.place, items: [], more: 0, locked: true, last: null } : null) : { v: 1, ...k, last: last.value };
});

const here = () => { const context = activeContext.peek(); return { context, place: placeMark(context?.workspace ?? "") }; };
const run = async <T>(action: string, input: unknown, context: InvokeRequest["context"] | null): Promise<T> => {
  const r = await deps.invoke({ action, input, ...(context ? { context } : {}) } as InvokeRequest);
  if (r.status !== "ok") throw new Error(r.status === "pending" ? "This needs your yes on your computer first." : (r.error?.message ?? "Your computer could not do that."));
  return r.output as T;
};

let asking = 0, readAt = 0, reaches = false, waits: ReturnType<typeof setTimeout> | undefined;
/** Ask the Browser for the list and publish it. */
async function read(): Promise<void> {
  const at = ++asking, { context, place } = here();
  let next: Known | null = null;
  try {
    const got = await run<{ on?: unknown; updates?: unknown; more?: unknown; quietUntil?: unknown }>(LIST, {}, context);
    // Checked here as it is on the phone: nothing travels that the phone would not show.
    const d = got?.on === true ? parseUpdatesDigest({ v: 1, place, items: got.updates, more: got.more, quietUntil: got.quietUntil }) : null;
    next = d && { place, items: d.items, more: d.more, ...(d.quietUntil ? { quietUntil: d.quietUntil } : {}) };
  } catch { /* no Browser here, or an older one */ }
  // Mini was locked, the phone went or the person is in another workspace now: a later look says what holds there.
  if (at !== asking || lockedNow.peek() || here().place !== place) return;
  readAt = Date.now();
  known.value = next;
}

/** Look whether a phone is there, and read the list for it. */
export async function lookForPhone(): Promise<void> {
  clearTimeout(waits);
  if (lockedNow.peek()) return;
  let awaited = false;
  try { const p = await deps.phones(); reaches = phoneReads(p, Date.now()); awaited = p.active === true && !p.devices?.length; } catch { reaches = false; }
  if (awaited) { clearTimeout(waits); waits = setTimeout(() => { void lookForPhone(); }, WAITING_MS); }
  if (reaches) await read(); else forget();
}
function forget(): void { asking++; readAt = 0; known.value = null; last.value = null; }

let settle: ReturnType<typeof setTimeout> | undefined, phonesToo = false;
/** Read again shortly, and look at the phones first where they may have changed. More news meanwhile does not put it off. */
function soon(phones = false): void {
  phonesToo ||= phones;
  settle ??= setTimeout(() => { const look = phonesToo ? lookForPhone : read; settle = undefined; phonesToo = false; void look(); }, SETTLE_MS);
}

/** Pages somebody saw on a phone. Those with newer news than was in front of them keep that; the rest go in one press. */
async function seen(place: string, marks: readonly SeenMark[]): Promise<void> {
  const at = here();
  if (at.place !== place) return; // the phone keeps the mark until this workspace is in front again
  // The latest word, not the published one: a page may have changed again since.
  await read();
  const now = known.peek(), byId = new Map((now?.items ?? []).map((u) => [u.id, u.at]));
  const inList = marks.filter((m) => byId.has(m.id)), whole = inList.filter((m) => (byId.get(m.id) ?? 0) <= m.upTo), part = inList.filter((m) => !whole.includes(m));
  // Never later than what the Browser itself found, whatever the phone's word.
  if (whole.length) await run(SEEN, { ids: whole.map((m) => m.id), upTo: Math.max(...whole.map((m) => byId.get(m.id) ?? 0)) }, at.context);
  for (const m of part) await run(SEEN, { ids: [m.id], upTo: m.upTo }, at.context);
  await read();
}

const pressed: string[] = [];
function open(w: Extract<UpdatesWire, { kind: "open" }>): void {
  if (pressed.includes(w.cmd)) return;
  pressed.push(w.cmd);
  if (pressed.length > PRESSED_MAX) pressed.shift();
  const k = known.peek(), u = k?.place === w.place ? k.items.find((x) => x.id === w.id) : undefined;
  if (u) openView({ appId: BROWSER, viewId: "main", params: { update: u.id } });
  last.value = { cmd: w.cmd, ok: !!u, say: u ? `${u.title} is open on your computer.` : "It is no longer in this list." };
}

/** A message from the paired phone (`focus_app core/pageupdates` params; the caller has checked the host's word for that). */
export function takeUpdatesFromPhone(params: unknown): void {
  const w = parseUpdatesWire(params);
  if (!w || lockedNow.peek() || !known.peek()) {
    if (w?.kind === "look" && !lockedNow.peek()) void lookForPhone();
    return;
  }
  if (w.kind === "look") { if (Date.now() - readAt >= FRESH_MS) void read(); return; }
  if (w.kind === "open") { open(w); return; }
  void seen(w.place, w.marks).catch((e) => { last.value = { cmd: `seen-${Date.now().toString(36)}`, ok: false, say: explain(e) }; });
}

let wired = false, every: ReturnType<typeof setInterval> | undefined;
export function wirePhoneUpdates(d: PhoneUpdatesDeps = live): void {
  deps = d;
  if (wired) return;
  wired = true;
  // The lock and the workspace in front: what was read for another one is let go of. While locked it is kept, to say that there is news.
  effect(() => {
    const locked = lockedNow.value;
    void activeContext.value?.workspace;
    clearInterval(every);
    asking++;
    if (locked) return;
    if (known.peek() && known.peek()?.place !== here().place) known.value = null;
    void lookForPhone();
    every = setInterval(() => { void lookForPhone(); }, LOOK_EVERY_MS);
  });
  // The Browser's rows in Mini's sidebar say what is new too, so they change when this does. A phone was paired or let go: look at once.
  eventTaps.add((ev) => {
    if (lockedNow.peek()) return;
    const e = ev as { type?: string; appId?: unknown; reason?: unknown };
    if (e.type === "remote.state" && (e.reason === "device_paired" || e.reason === "pairing")) soon(true);
    else if (reaches && e.appId === BROWSER && (e.type === "sidebar.changed" || e.type === "app.settings")) soon();
  });
}

/** Test hook. */
export function __resetPhoneUpdatesForTests(): void { forget(); reaches = false; pressed.length = 0; clearInterval(every); clearTimeout(waits); clearTimeout(settle); settle = undefined; phonesToo = false; }
