// "Keep it as" in the phone's box (LiveOutput.tsx): a note, a task or an event from what is typed there, in one press. What the words
// read like is the filled one. An event whose words name no time asks for it here, on the phone. What it became stays said under the box,
// with Undo, until the next one. The pure part is ../keep.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { DEST, firstLine, isDest, suggest, whenIn, type Dest } from "@mini/sdk/write-down";
import { keepCall, keepsIn, keptOf, undoneSaid, type Keep, type Kept, type Slot, type UndoCall } from "../keep";
import type { RemoteCtl } from "./state";

/** Where the last one went, on this phone: the filled one when the words name nothing. */
export const LAST_KEY = "mini.remote.keep.last";
const readLast = (): Dest => { try { const v = globalThis.localStorage?.getItem(LAST_KEY); return isDest(v) ? v : "ask"; } catch { return "ask"; } };
export const saveLast = (d: Dest) => { try { globalThis.localStorage?.setItem(LAST_KEY, d); } catch { /* blocked */ } };

export interface Keeper {
  busy: boolean;
  /** The day and time asked for, for an event. */
  slot: Slot | null;
  setSlot(s: Slot | null): void;
  said: string;
  undo: UndoCall | null;
  /** Nothing is said any more: the person writes the next one. */
  hush(): void;
  /** True when it was kept. */
  keep(to: Keep, text: string, at?: Slot): Promise<boolean>;
  takeBack(): Promise<void>;
}

export function useKeep(ctl: RemoteCtl): Keeper {
  const [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [last, setLast] = useState<Kept | null>(null);
  const keep = async (to: Keep, text: string, at?: Slot) => {
    if (busy || !text.trim()) return false;
    ctl.haptic();
    const now = Date.now(), s = ctl.snapshot, call = keepCall(to, text, now, s, at);
    if ("refused" in call) { setLast({ ok: false, said: call.refused }); return false; }
    if ("slot" in call) { setLast(null); setSlot(call.slot); return false; }
    setBusy(true); setLast(null);
    const r = await ctl.send({ op: "invoke_action", action: call.action, input: call.input }, `keep:${to}`);
    setBusy(false);
    const kept: Kept = !r.ok ? { ok: false, said: `${(r.error?.message ?? "Your computer did not take it").replace(/\.?$/, ".")} Your words are still here.` }
      : r.status === "pending" ? { ok: true, said: "It waits for your yes, under Needs you." }
      : keptOf(to, r.output, s, !!s.context.org, now);
    setLast(kept);
    if (kept.ok) { saveLast(to); setSlot(null); }
    return kept.ok;
  };
  const takeBack = async () => {
    const undo = last?.undo;
    if (!undo || busy) return;
    ctl.haptic();
    setBusy(true);
    const r = await ctl.send({ op: "invoke_action", action: undo.action, input: undo.input }, "keep:undo");
    setBusy(false);
    setLast(r.ok ? { ok: true, said: r.status === "pending" ? "Taking it back waits for your yes, under Needs you." : undoneSaid(r.output) } : { ok: false, said: r.error?.message ?? "It could not be taken back." });
  };
  return { busy, slot, setSlot, said: last?.said ?? "", undo: last?.undo ?? null, hush: () => setLast(null), keep, takeBack };
}

/** The row of places under the words. `ask`: there is an Agent to put them to. */
export function KeepRow({ ctl, keeper, text, pasted, ask, off, onKept, onAsk }: { ctl: RemoteCtl; keeper: Keeper; text: string; pasted: boolean; ask: boolean; off: boolean; onKept(): void; onAsk(): void }) {
  const now = Date.now(), places: Dest[] = [...keepsIn(ctl.snapshot), ...(ask ? ["ask" as const] : [])];
  const gone = new Set((["ask", "note", "task", "event"] as const).filter((d) => !places.includes(d)));
  const first = suggest(text, now, readLast(), gone, pasted).to, when = whenIn(firstLine(text), now);
  const press = async (d: Dest) => {
    if (d === "ask") { saveLast("ask"); keeper.setSlot(null); keeper.hush(); onAsk(); return; }
    if (await keeper.keep(d, text)) onKept();
  };
  // The places come under the first word: at the foot of the page they would come out of sight.
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => { at.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  return (
    <div class="keep" ref={at}>
      <fieldset class="keep-to" aria-label="Where it goes">
        {places.map((d) => (
          <button key={d} type="button" class={`tb-btn${d === first ? " on" : ""}`} disabled={off || keeper.busy} aria-label={d === "ask" ? "Ask the Agent" : `Keep as ${d === "event" ? "an event" : `a ${d}`}`} onClick={() => void press(d)}>
            <Icon name={DEST[d].icon} size={14} />{DEST[d].label}
          </button>
        ))}
      </fieldset>
      {when && places.some((d) => d === "event" || d === "task") && <p class="keep-when">Reads as {when.said}</p>}
    </div>
  );
}

/** The day and time of an event, on the phone's own pickers. */
export function KeepSlot({ keeper, text, off, onKept }: { keeper: Keeper; text: string; off: boolean; onKept(): void }) {
  const form = useRef<HTMLFormElement>(null), slot = keeper.slot, open = !!slot;
  useEffect(() => { if (open) form.current?.querySelector<HTMLInputElement>(slot?.time ? "button" : "input[type=time]")?.focus({ preventScroll: true }); if (open) form.current?.scrollIntoView?.({ block: "nearest" }); }, [open]);
  if (!slot) return null;
  const whole = /^\d{4}-\d{2}-\d{2}$/.test(slot.day) && /^\d{2}:\d{2}/.test(slot.time);
  return (
    <form ref={form} class="keep-slot" aria-label="When is it?" onSubmit={(e) => { e.preventDefault(); if (whole && !off) void keeper.keep("event", text, { day: slot.day, time: slot.time.slice(0, 5) }).then((ok) => { if (ok) onKept(); }); }}>
      <label class="field">Day<input type="date" value={slot.day} onInput={(e) => keeper.setSlot({ ...slot, day: e.currentTarget.value })} /></label>
      <label class="field">Time<input type="time" value={slot.time} onInput={(e) => keeper.setSlot({ ...slot, time: e.currentTarget.value })} /></label>
      <div class="keep-to">
        <button type="submit" class="tb-btn on" disabled={!whole || off || keeper.busy}><Icon name="cal" size={14} />Add the event</button>
        <button type="button" class="tb-btn" onClick={() => keeper.setSlot(null)}>Cancel</button>
      </div>
    </form>
  );
}

export function KeepSaid({ keeper }: { keeper: Keeper }) {
  return (
    <div class={`keep-said${keeper.said ? "" : " empty"}`}>
      <p role="status">{keeper.said}</p>
      {keeper.undo && <button type="button" class="tb-btn sm" disabled={keeper.busy} onClick={() => void keeper.takeBack()}>Undo</button>}
    </div>
  );
}
