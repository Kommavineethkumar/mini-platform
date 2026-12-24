// The pad an app puts on the paired phone (`mini.phone`, CONTRACT § 5 "A pad on the phone"): the pure part that the phone
// (ui/PhonePad.tsx) and the computer's shell (ui/shell/src/state/phonePadStore.ts) share.
//
// The computer publishes the newest pad in its Remote state as one more status item (`PHONEPAD_STATUS`), so it reaches paired phones
// and nothing else, and a phone paired for approvals or chosen apps only never gets it. The phone sends back which button was
// pressed and on which pad, as `focus_app {appId: "core", viewId: "phonepad", openIfClosed: false, params}`: the host marks it as
// from a paired phone, refuses it from one that may only read, and opens nothing. The shell passes it on only while that pad shows
// that button.
import { parsePadPress, parsePhonePad, type PhonePad } from "@mini/types/phonePad";
import { plain } from "./runcard";

export const PHONEPAD_STATUS = "core.phonepad";
export const PHONEPAD_VIEW = "phonepad";

export interface PadDigest {
  v: 1;
  /** Which pad this is: a press names it, so one meant for the last pad never reaches this one. */
  id: string;
  /** The name of the app that shows it. */
  app: string;
  pad: PhonePad;
}

export interface PadWire {
  phonepad: 1;
  pad: string;
  /** `back`, `next` or a button's id. */
  press: string;
  /** This press's own id, so a retried or doubled command acts once. */
  cmd: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;

export const padCommand = (params: PadWire) => ({ op: "focus_app" as const, appId: "core", viewId: PHONEPAD_VIEW, openIfClosed: false, target: "host" as const, params });

/** A press read back on the computer. Only this shape; anything else is ignored. */
export function parsePadWire(raw: unknown): PadWire | null {
  if (!isObj(raw) || raw.phonepad !== 1 || typeof raw.pad !== "string" || !ID.test(raw.pad) || typeof raw.cmd !== "string" || !ID.test(raw.cmd)) return null;
  const press = parsePadPress(raw.press);
  return press ? { phonepad: 1, pad: raw.pad, press, cmd: raw.cmd } : null;
}

export const padItem = (d: PadDigest) => ({ appId: PHONEPAD_STATUS, appName: "Pad on the phone", icon: "mobile", phonepad: d });

/** A pad read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parsePadDigest(raw: unknown): PadDigest | null {
  if (!isObj(raw) || raw.v !== 1 || typeof raw.id !== "string" || !ID.test(raw.id)) return null;
  const pad = parsePhonePad(raw.pad);
  return pad ? { v: 1, id: raw.id, app: plain(raw.app, 40), pad } : null;
}

/** Split the computer's status items into the pad (while an app shows one) and the rest. */
export function takePadDigest<T>(items: readonly T[]): { digest: PadDigest | null; rest: T[] } {
  let digest: PadDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === PHONEPAD_STATUS) { digest ??= parsePadDigest(it.phonepad); continue; }
    rest.push(it);
  }
  return { digest, rest };
}
