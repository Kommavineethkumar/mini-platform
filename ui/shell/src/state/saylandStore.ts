// Say it, land it (Labs, labs.sayland), the Mac's runtime. While the lab is on, the shell publishes a small digest of its Rooms
// (names, a few words from their recent items, which one is open, what became of recent captures) in its Remote state, so the
// paired phone can match a thought to a Room on the phone. A capture comes back over the same Remote link as a core focus
// (`remote.command focus_app core/sayland`, state/remoteSync.ts hands it here). It lands in the Room open now, or waits until
// its Room is open: a new line in that Room's Notes, through Patch cables' `cable.in` (as if typed; Notes says no in a team
// workspace, on a view-only note or in Trash), or, when the person said "ask" or "compare", a draft in the Agent's message
// box through the same `cable.in`, which the Agent never sends (apps/agent/src/core/cable.ts). The pane it landed in is
// highlighted for a moment, and Undo (here or on the phone) takes the line back out with `cable.undo`. Nothing here asks a
// model, runs an agent step or sends anything anywhere but the paired phone, through the host's existing Remote state.
import { computed, effect, signal } from "@preact/signals";
import { siteOf } from "../../../../apps/remote/src/tophone";
import { buildDigest, parseWire, toName, type CaptureWire, type LandTo, type SayDigest } from "../../../../apps/remote/src/sayland";
import { callFrame, frameById, waitReady, type FrameCtx } from "../frame/bridge";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import { AGENT_APP, NOTES_APP } from "./cables";
import { BROWSER_APP, labSayLand } from "./labs";
import { openUrl } from "./openUrl";
import { currentRoomId, enterRoom, roomsState } from "./roomsStore";
import { admit, digestSource, dueNow, emptySay, fromInbox, landingFor, parseSay, resultOf, toInbox, withLanded, withResult, type SayState } from "./sayland";
import { appById, layout, openView, toast } from "./store";
import { isNoHandler } from "./uiFrames";

export const SAY_KEY = "mini.sayland.v1";
/** How long the pane a capture landed in stays highlighted. */
export const GLOW_MS = 2400;
const FROM = "your phone";

const local = typeof localStorage === "undefined" ? undefined : localStorage;
function read(): SayState {
  try { const v = local?.getItem(SAY_KEY); return v ? parseSay(JSON.parse(v)) : emptySay(); } catch { return emptySay(); }
}

export const sayState = signal<SayState>(read());
/** The view item a capture just landed in, highlighted for GLOW_MS (frame/Panes.tsx `data-sayland`). */
export const sayGlow = signal<string | null>(null);

function commit(next: SayState) {
  sayState.value = next;
  try { local?.setItem(SAY_KEY, JSON.stringify(next)); } catch { /* kept for this session */ }
}

/** What the Mac publishes to the paired phone while the lab is on; null with it off. Words of recent items are left out while locked. */
export const sayDigest = computed<SayDigest | null>(() => {
  if (!labSayLand.value) return null;
  return buildDigest(roomsState.value.rooms.map(digestSource), currentRoomId.value, sayState.value.results, { words: !lockedNow.value, open: !!appById.value.get(BROWSER_APP)?.enabled });
});

const appName = (to: LandTo) => toName(to);
const appIdOf = (to: LandTo) => (to === "agent" ? AGENT_APP : NOTES_APP);

/** The pane of `appId` in the arrangement on screen (columns first, then the dock and the panel), or a new one. */
function paneOf(appId: string): string | null {
  const items = layout.peek().items.filter((i) => i.appId === appId);
  const rank = (s: string) => (s === "pane" ? 0 : s === "dock" ? 1 : 2);
  const item = [...items].sort((a, b) => rank(a.slot) - rank(b.slot))[0];
  return item?.id ?? openView({ appId, viewId: "main" });
}

async function frameOf(itemId: string, ms = 8000): Promise<FrameCtx | null> {
  for (let waited = 0; waited < ms; waited += 50) {
    const c = frameById(itemId);
    if (c) return (await waitReady(c, ms - waited)) ? c : null;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

type Reply = { ok: true; itemId: string } | { ok: false; reason: string };

/** Send `cable.in` / `cable.undo` to the app's pane on screen; an app still starting is asked once more. */
async function tell(to: LandTo, name: "cable.in" | "cable.undo", line: string): Promise<Reply> {
  const appId = appIdOf(to);
  const app = appById.peek().get(appId);
  if (!app?.enabled) return { ok: false, reason: `${appName(to)} is not installed in this workspace on your computer.` };
  const itemId = paneOf(appId);
  if (!itemId) return { ok: false, reason: `${appName(to)} could not be opened on your computer.` };
  const ctx = await frameOf(itemId);
  if (!ctx) return { ok: false, reason: `${appName(to)} did not start on your computer.` };
  for (let i = 0; i < 2; i++) {
    const r = await callFrame(ctx, name, { text: line, from: FROM }, 5000);
    if (isNoHandler(r.error) && i === 0) { await new Promise((res) => setTimeout(res, 400)); continue; }
    if (r.error) return { ok: false, reason: r.error.message ?? `${appName(to)} could not take it.` };
    const out = (r.output ?? {}) as { ok?: unknown; reason?: unknown };
    if (out.ok === true) return { ok: true, itemId };
    return { ok: false, reason: typeof out.reason === "string" && out.reason ? out.reason : `${appName(to)} could not take it.` };
  }
  return { ok: false, reason: `${appName(to)} could not take it.` };
}

/** A link the person chose to open on their computer: a tab in the Browser, once. `parseWire` lets only an http(s) address this far. */
function openLinkCapture(c: CaptureWire): boolean {
  const s = fromInbox(sayState.peek(), c.id);
  const ok = !!appById.peek().get(BROWSER_APP)?.enabled && openUrl(c.line, BROWSER_APP);
  commit(withResult(s, resultOf(c, ok ? "landed" : "held", ok ? undefined : "the Browser is not installed in this workspace on your computer.")));
  const text = ok ? `From your phone: opened ${siteOf(c.line)}.` : "A link from your phone did not open: the Browser is not installed in this workspace.";
  toast(text, { icon: ok ? "check" : "warn" });
  if (ok) announce(text);
  return ok;
}

const busy = new Set<string>();
let glowTimer: ReturnType<typeof setTimeout> | undefined;
function glow(itemId: string) {
  sayGlow.value = itemId;
  clearTimeout(glowTimer);
  glowTimer = setTimeout(() => { if (sayGlow.peek() === itemId) sayGlow.value = null; }, GLOW_MS);
}
const preview = (t: string) => (t.length > 60 ? `${t.slice(0, 59).trimEnd()}…` : t);

/** Land one capture in the arrangement on screen now. */
export async function landCapture(c: CaptureWire): Promise<boolean> {
  if (busy.has(c.id)) return false;
  if (c.to === "browser") return openLinkCapture(c);
  busy.add(c.id);
  try {
    const r = await tell(c.to, "cable.in", c.line);
    let s = fromInbox(sayState.peek(), c.id);
    if (!r.ok) {
      commit(withResult(s, resultOf(c, "held", r.reason)));
      toast(`A line from your phone did not land: ${r.reason}`, { icon: "warn" });
      return false;
    }
    s = withLanded(s, { id: c.id, to: c.to, line: c.line, roomName: c.roomName, room: currentRoomId.peek() });
    commit(withResult(s, resultOf(c, "landed")));
    glow(r.itemId);
    const where = c.room ? ` in ${c.roomName}` : "";
    const text = c.to === "agent"
      ? `From your phone: a draft in the Agent's message box${where}. Nothing was sent.`
      : `From your phone, in Notes${where}: “${preview(c.line)}”`;
    toast(text, { icon: "check", action: "Undo", onAction: () => { void undoCapture(c.id); }, ttl: 9000, undo: true });
    announce(text);
    return true;
  } finally {
    busy.delete(c.id);
  }
}

/** Take a capture back: out of the inbox if it is still waiting, otherwise the same line out of Notes or the Agent's message box. */
export async function undoCapture(id: string): Promise<boolean> {
  const s = sayState.peek();
  const waiting = s.inbox.find((c) => c.id === id);
  if (waiting) {
    commit(withResult(fromInbox(s, id), resultOf(waiting, "undone")));
    announce("Took back the line from your phone. It never landed.");
    return true;
  }
  const l = s.landed.find((x) => x.id === id);
  const res = s.results.find((x) => x.id === id);
  if (!l || res?.state !== "landed") return false;
  // The line is in the Room it landed in. From another Room, Undo would search (or open) the wrong pane: say so instead.
  const there = l.room === undefined || l.room === currentRoomId.peek();
  const r = there
    ? await tell(l.to, "cable.undo", l.line)
    : { ok: false as const, reason: `open ${l.roomName || "the Room it landed in"} on your computer first.` };
  const now = sayState.peek();
  if (!r.ok) {
    commit(withResult(now, { ...res, reason: `Could not take it back: ${r.reason}` }));
    toast(`Could not take back the line from your phone: ${r.reason}`, { icon: "warn" });
    return false;
  }
  commit(withResult({ ...now, landed: now.landed.filter((x) => x.id !== id) }, { id, state: "undone", roomName: l.roomName, to: l.to }));
  glow(r.itemId);
  announce(l.to === "agent" ? "Took the phone's draft back out of the Agent's message box." : "Took the phone's line back out of Notes.");
  return true;
}

/**
 * A capture or undo from the phone (`focus_app core/sayland` params). Ignored with the lab off. A capture sent twice lands
 * once; one for another Room waits for it, with a notice whose "Go there" enters that Room (the shell never switches by itself).
 */
export function takeFromPhone(params: unknown): void {
  if (!labSayLand.peek()) return;
  const w = parseWire(params);
  if (!w) return;
  if (w.kind === "undo") { void undoCapture(w.id); return; }
  const s = admit(sayState.peek(), w);
  if (!s) return;
  const rooms = roomsState.peek().rooms;
  const l = landingFor(w, { current: currentRoomId.peek(), rooms });
  if (l.kind === "now") { commit(s); void landCapture(w); return; }
  commit(withResult(toInbox(s, w), resultOf(w, "waiting", l.reason)));
  const room = rooms.find((r) => r.id === w.room);
  toast(`From your phone, for ${w.roomName || "another Room"}: “${preview(w.line)}”. ${l.reason}`, room
    ? { icon: "mic", action: `Go to ${room.name}`, onAction: () => { enterRoom(room.id); }, ttl: 12_000 }
    : { icon: "mic", ttl: 9000 });
}

let wired = false;
/** Land waiting captures whenever their Room is open (and the lab is on). Idempotent. */
export function wireSayLand(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    if (!labSayLand.value) return;
    const current = currentRoomId.value;
    for (const c of dueNow(sayState.peek(), current)) void landCapture(c);
  });
}

/** Test hook. */
export function __resetSayLandForTests(): void {
  wired = false;
  busy.clear();
  clearTimeout(glowTimer);
  sayGlow.value = null;
  sayState.value = emptySay();
  try { local?.removeItem(SAY_KEY); } catch { /* none */ }
}
