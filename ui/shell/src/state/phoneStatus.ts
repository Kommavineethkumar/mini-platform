// "Your status" on the paired phone (docs/design/collaboration-framework.md, "Status"), the shell's part: what the person says to the
// people of the workspace in front (state/teamStatus.ts), published in this shell's Remote state (state/remoteSync.ts). The phone's
// part is apps/remote/src/mystatus.ts and ui/MyStatus.tsx.
//
// A press does what the same press in "Here now" does, with the person's own rights. It counts only for the workspace the phone was
// shown, so words meant for one team never reach another. While Mini is locked the phone gets nothing, and no press counts.
import { computed, signal } from "@preact/signals";
import { parseStatusWire, type StatusDigest, type StatusLast, type StatusWire } from "../../../../apps/remote/src/mystatus";
import { lockedNow } from "./audience";
import { canSay, clearStatus, myStatus, sayStatus, statusClock, statusScope, toldWho } from "./teamStatus";
import { READY, inAnHour, statusWords, tomorrow, type End } from "./teamStatusLogic";

/** Presses remembered, so a retried or doubled command from the phone acts once. */
const SEEN_MAX = 64;
const seen: string[] = [];

// A workspace's id on the wire: made up here, so nothing of it is told, and one from before a reload fits nothing.
const born = Math.random().toString(36).slice(2, 10);
const places = new Map<string, string>();
function placeFor(key: string): string {
  const id = places.get(key) ?? `${born}-${places.size + 1}`;
  places.set(key, id);
  return id;
}
const place = computed(() => (canSay.value && statusScope.value ? placeFor(statusScope.value.key) : ""));

/** What came of the last press, for the workspace it was pressed in. */
const pressed = signal<{ place: string; last: StatusLast } | null>(null);

/** What the paired phone gets, or null where there is no team to tell. */
export const phoneStatusDigest = computed<StatusDigest | null>(() => {
  const at = place.value;
  if (!at || lockedNow.value) return null;
  const mine = myStatus.value;
  return {
    v: 1, place: at, words: mine ? statusWords(mine, statusClock.value) : null,
    ready: READY.map(({ text, ends }) => ({ text, ends })), who: toldWho.value,
    last: pressed.value?.place === at ? pressed.value.last : null,
  };
});

async function act(w: StatusWire): Promise<Omit<StatusLast, "cmd">> {
  const now = Date.now();
  if (w.press === "clear") {
    const why = await clearStatus();
    return why ? { ok: false, say: `Not cleared. ${why}` } : { ok: true, say: "Your status is cleared." };
  }
  const ready = w.press === "ready" ? READY.find((r) => r.text === w.text) : null;
  if (w.press === "ready" && !ready) return { ok: false, say: "Not saved. Your computer does not have that one." };
  const end: End = ready ? ready.end(now) : w.press === "say" && w.until === "tomorrow" ? tomorrow(now) : w.press === "say" && w.until === "clear" ? {} : inAnHour(now);
  const why = await sayStatus(w.text, end);
  return why ? { ok: false, say: `Not saved. ${why}` } : { ok: true, say: "Your team sees it." };
}

/** A press from the paired phone (`focus_app core/mystatus`, which the host marked as from one). */
export async function takeStatusFromPhone(params: unknown): Promise<void> {
  const w = parseStatusWire(params);
  if (!w || seen.includes(w.cmd)) return;
  seen.push(w.cmd);
  if (seen.length > SEEN_MAX) seen.shift();
  const at = place.peek();
  if (!at || lockedNow.peek()) return;
  const said = w.place === at ? await act(w) : { ok: false, say: "Another workspace is open on your computer now. Check who sees it, and try again." };
  pressed.value = { place: at, last: { cmd: w.cmd, ...said } };
}

/** Test hook. */
export function __resetPhoneStatusForTests(): void { pressed.value = null; seen.length = 0; places.clear(); }
