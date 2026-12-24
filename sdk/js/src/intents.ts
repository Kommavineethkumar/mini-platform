// `mini.intents`: hand content to other apps without knowing who handles it (CONTRACT § 3.8).
//
//   const r = await mini.intents.send({ intent: "share.url", data: { url, title } });
//   if (r.ok) mini.ui.toast(`Sent to ${r.handler}`);
//
// The shell shows its chooser (icon, app name, title; ⌘1–9 picks; "Always use this" is remembered per intent),
// delivers to the chosen handler and answers `intent.result {re, ok, handler, output?}`. The sender never learns
// which other apps are installed: `handler` is the chosen handler's id only.
//
// Receiving, in a view named by a manifest `intents[].view`:
//
//   mini.on("intent", ({ intent, data }) => { if (intent === "create.note") startNote(data.text); });
//
// `data.back`, when a sender gave one, is the way back to what was sent: read it with `parseIntentBack`.
//
// The listener gets the intent the view was opened with (`init.view.params`) and every later hand-off
// (`command view.params`). Action handlers need nothing: the intent's data is the action's input.
import type { IntentBack, IntentDataMap, IntentResult, MiniError, StandardIntent } from "@mini/types";
import { isSentId, type Made, parseMade } from "@mini/types/made";
import { parseSeamPlace, type SeamPlace } from "@mini/types/seam";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

export interface IntentRequest<K extends string = string> {
  intent: K;
  data: K extends StandardIntent ? IntentDataMap[K] : unknown;
  /** Show the chooser even when the person picked "Always use this" for this intent. */
  choose?: boolean;
  /**
   * The app this answers: the `from` of an intent this view was given. Only that app gets it, with no chooser when it opens a view
   * for the intent. An app that has handed this one nothing since Mini's window opened is not found (`status: "none"`).
   */
  replyTo?: string;
}

/** What a view handler receives. */
export interface IntentDelivery<K extends string = string> {
  intent: K;
  data: K extends StandardIntent ? IntentDataMap[K] : Record<string, unknown>;
  /** The sending app's id. */
  from?: string;
}

export interface MiniIntents {
  /** Ask the shell to hand `data` to an app that handles `intent`. Resolves when it was delivered, cancelled or failed. */
  send<K extends StandardIntent | (string & {})>(req: IntentRequest<K>): Promise<IntentResult>;
  /** The intent this view was opened with, if any (also delivered to `mini.on("intent")`). */
  initial(): IntentDelivery | null;
  /**
   * Say what the person made of something this view was given, once it is made. `received` is what the view got: the delivery of
   * `mini.on("intent")`, its `data`, or the view params that held it. Mini shows the person "Event on Mon 28 Dec, 10:00" with Open and
   * remembers it on this device; the app it came from is not told. Say it again with the new `count` when more are made of the same
   * thing. Never throws, and does nothing in an older Mini or for something that was not sent.
   */
  made(received: unknown, what: Made): void;
}

/** How long the SDK waits for the person to pick (the chooser stays up until they do). */
export const INTENT_TIMEOUT_MS = 10 * 60_000;
const NAME = /^[a-z0-9][a-z0-9._-]{1,98}[a-z0-9]$/;

/** The intent hand-off inside view params (`{intent, data, from?}`), or null. */
export function intentOf(params: unknown): IntentDelivery | null {
  if (!isRecord(params) || typeof params.intent !== "string" || !NAME.test(params.intent) || !params.intent.includes(".")) return null;
  const data = isRecord(params.data) ? params.data : {};
  return { intent: params.intent, data: data as any, from: typeof params.from === "string" ? params.from : undefined };
}

/** The largest way back the host delivers (JSON bytes). */
export const INTENT_BACK_MAX_BYTES = 4096;

/**
 * Read the `back` of a received intent (`data.back`): the view params that open the thing again in the app that sent it. It comes
 * from another app, so anything that is not one is null, and what is returned is a plain copy of `view` and `params` alone. Open
 * it only in the app the host named as the sender: `mini.ui.openView({ app: from, view: back.view, params: back.params })`.
 */
export function parseIntentBack(value: unknown): IntentBack | null {
  if (!isRecord(value) || typeof value.view !== "string" || !value.view.trim() || value.view.length > 64) return null;
  if (!isRecord(value.params)) return null;
  try {
    const text = JSON.stringify({ view: value.view, params: value.params });
    return new TextEncoder().encode(text).length <= INTENT_BACK_MAX_BYTES ? (JSON.parse(text) as IntentBack) : null;
  } catch { return null; }
}

type Requester = (type: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<Record<string, unknown>>;

/**
 * Living seams (labs, round sixty-two): a send names where in the app it was made, as a copy does, so the seam's ledger can
 * lead back there. `placeNow` is the app's `mini.seam.place`, read when the send is made: its own view params for that place,
 * ids only (`parseSeamPlace`: no words, address or path). A place that is not one, or a placer that throws, adds nothing.
 */
const placeOf = (placeNow?: () => SeamPlace | null | undefined): SeamPlace | null => {
  if (!placeNow) return null;
  try { return parseSeamPlace(placeNow()); } catch { return null; }
};

/** Which hand-off the params, their data and the delivery made of them belong to, by the object itself: nothing in them changes. */
export interface SentIds { note(sent: unknown, ...received: unknown[]): void; of(received: unknown): string | undefined }
export function makeSentIds(): SentIds {
  const ids = new WeakMap<object, string>();
  const of = (v: unknown): string | undefined => (isRecord(v) ? ids.get(v) ?? (isRecord(v.data) ? ids.get(v.data) : undefined) : undefined);
  return { of, note(sent, ...received) { if (isSentId(sent)) for (const v of received) if (isRecord(v)) { ids.set(v, sent); if (isRecord(v.data)) ids.set(v.data, sent); } } };
}

export function makeIntents(request: Requester, initialParams: () => unknown, placeNow?: () => SeamPlace | null | undefined, tell?: (made: Record<string, unknown>) => void, sentIds?: SentIds): MiniIntents {
  return {
    made(received, what) {
      const m = parseMade({ ...what, sent: sentIds?.of(received) });
      if (m) tell?.({ sent: m.sent, ...m.made });
    },
    async send(req) {
      if (!req || typeof req.intent !== "string" || !NAME.test(req.intent) || !req.intent.includes(".")) {
        throw new MiniApiError("invalid_input", "intent must look like share.url");
      }
      if (!isRecord(req.data)) throw new MiniApiError("invalid_input", "data must be an object");
      const place = placeOf(placeNow);
      const m = await request("intent.send", { intent: req.intent, data: req.data, ...(req.choose ? { choose: true } : {}), ...(req.replyTo ? { replyTo: req.replyTo } : {}), ...(place ? { place } : {}) }, INTENT_TIMEOUT_MS);
      const error = isRecord(m.error) ? (m.error as unknown as MiniError) : undefined;
      return {
        ok: m.ok === true,
        handler: typeof m.handler === "string" ? m.handler : null,
        ...(m.output !== undefined ? { output: m.output } : {}),
        ...(error ? { error } : {}),
        ...(typeof m.status === "string" ? { status: m.status as IntentResult["status"] } : {}),
      };
    },
    initial: () => intentOf(initialParams()),
  };
}
