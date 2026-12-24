// The stopwatch in the top bar: the half with the shell in it (stopwatchModel.ts has the rules). One for the whole of Mini, kept on
// this device, so every window shows the same one and it goes on counting while Mini is closed.
import { effect, signal, untracked } from "@preact/signals";
import { lockedNow } from "./audience";
import { receiveActivity, shellActivities } from "./islandActivities";
import { PREVIEW } from "./packPreview";
import { LAP, PAUSE, RESUME, STOP, STOPWATCH_ID, STOPWATCH_OWNER, begin, copied, lap, pause, readStopwatch, resume, said, stopwatchActivity, total, type Stopwatch } from "./stopwatchModel";
import { toast } from "./store";

const KEY = "mini.stopwatch";
const load = (raw: string | null | undefined): Stopwatch | null => { try { return raw ? readStopwatch(JSON.parse(raw)) : null; } catch { return null; } };
const stored = (): Stopwatch | null => { try { return load(localStorage.getItem(KEY)); } catch { return null; } };
export const stopwatch = signal<Stopwatch | null>(PREVIEW ? null : stored());
/** Put away from the island. It still counts, and doing anything with it brings it back. */
const away = signal(false);

function set(next: Stopwatch | null): void {
  stopwatch.value = next;
  away.value = false;
  if (PREVIEW) return;
  try { if (next) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY); } catch { /* private mode: it lasts as long as the window */ }
}

/** Start one, or show the one there is: a second press must not wipe a time somebody is keeping. */
export function startStopwatch(): void {
  const s = stopwatch.peek();
  set(s ? resume(s, Date.now()) : begin(Date.now()));
}
export function pauseStopwatch(): void { const s = stopwatch.peek(); if (s) set(pause(s, Date.now())); }
export function lapStopwatch(): void { const s = stopwatch.peek(); if (s) set(lap(s, Date.now())); }
export function stopStopwatch(): void {
  const s = stopwatch.peek();
  if (!s) return;
  const now = Date.now(), text = copied(s, now);
  set(null);
  toast(`Stopwatch stopped at ${said(total(s, now))}.`, {
    icon: "clock", action: "Copy", ttl: 12_000,
    onAction: () => void navigator.clipboard.writeText(text).then(() => toast("Copied", { icon: "check" }), () => toast("Mini could not copy it.", { icon: "warn" })),
  });
}

let wired = false;
/** Idempotent. Called where the band is wired. */
export function wireStopwatch(): void {
  if (wired) return;
  wired = true;
  shellActivities.set(STOPWATCH_OWNER, (op, action) => {
    if (op === "dismiss") away.value = true;
    else if (action === PAUSE) pauseStopwatch();
    else if (action === RESUME) startStopwatch();
    else if (action === LAP) lapStopwatch();
    else if (action === STOP) stopStopwatch();
  });
  if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === KEY) stopwatch.value = load(e.newValue); });
  let shown = false;
  effect(() => {
    const s = lockedNow.value || away.value ? null : stopwatch.value;
    untracked(() => {
      if (s) { receiveActivity({ appId: STOPWATCH_OWNER, ...stopwatchActivity(s, Date.now()) }); shown = true; }
      else if (shown) { receiveActivity({ v: 1, appId: STOPWATCH_OWNER, op: "end", id: STOPWATCH_ID, dismissAfterMs: 0 }); shown = false; }
    });
  });
}
