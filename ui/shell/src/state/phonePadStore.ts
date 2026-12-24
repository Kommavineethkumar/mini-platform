// The pad an app puts on the paired phone (`mini.phone`, CONTRACT § 5 "A pad on the phone"), the shell's part. Each view may show one;
// the newest shows on the phone and the one before it comes back when that ends. It travels in this shell's Remote state
// (state/remoteSync.ts), is never drawn here, and is held back while Mini is locked. A press comes back over the same link, and goes
// to the view only while its pad is the one on the phone and offers that button. The phone's part is apps/remote/src/phonepad.ts.
import { computed, signal } from "@preact/signals";
import { padOffers, type PhonePad } from "@mini/types/phonePad";
import { parsePadWire, type PadDigest } from "../../../../apps/remote/src/phonepad";
import { lockedNow } from "./audience";
import { appById } from "./store";

interface Shown { id: string; appId: string; pad: PhonePad; press: (id: string) => void }

/** Presses remembered, so a retried or doubled command from the phone acts once. */
const SEEN_MAX = 64;
const seen: string[] = [];
let made = 0;
// A reloaded shell counts from 1 again; this keeps a press meant for the pad before the reload from fitting a new one.
const born = Math.random().toString(36).slice(2, 10);

/** The pads views show now, by view, oldest first. */
const pads = signal<ReadonlyMap<string, Shown>>(new Map());
const newest = computed<Shown | null>(() => [...pads.value.values()].at(-1) ?? null);

/** What the paired phone gets, or null. */
export const phonePadDigest = computed<PadDigest | null>(() => {
  const p = newest.value;
  if (!p || lockedNow.value) return null;
  return { v: 1, id: p.id, app: appById.value.get(p.appId)?.manifest.name ?? "", pad: p.pad };
});

/** A view shows this pad now, or none. `press` carries a press back to it. */
export function phonePadSaid(view: string, appId: string, pad: PhonePad | null, press: (id: string) => void): void {
  const was = pads.peek().get(view);
  if (!pad) { phonePadForgot(view); return; }
  const next = new Map(pads.peek());
  next.set(view, { id: was?.id ?? `${born}-${++made}`, appId, pad, press });
  pads.value = next;
}

/** The view closed, or its document was replaced. */
export function phonePadForgot(view: string): void {
  if (!pads.peek().has(view)) return;
  const next = new Map(pads.peek());
  next.delete(view);
  pads.value = next;
}

/** A press from the paired phone (`focus_app core/phonepad`, which the host marked as from one). */
export function takePadFromPhone(params: unknown): void {
  const w = parsePadWire(params);
  if (!w || seen.includes(w.cmd)) return;
  seen.push(w.cmd);
  if (seen.length > SEEN_MAX) seen.shift();
  const p = newest.peek();
  if (!p || p.id !== w.pad || lockedNow.peek() || !padOffers(p.pad, w.press)) return;
  p.press(w.press);
}

/** Test hook. */
export function __resetPhonePadForTests(): void { pads.value = new Map(); seen.length = 0; }
