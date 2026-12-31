// The shell side of the microphone bridge (CONTRACT § 5, "Microphone"). Pure logic with injected browser parts, so it is unit-tested.
//
// App frames have an opaque origin and cannot call getUserMedia, so the shell (an ordinary page) records for them. The shell
// only serves apps that declare `device.microphone` AND hold an allow grant for it, records for one frame at a time, sends audio
// only to the frame that asked, and lets go of the microphone the moment that frame goes away, hides or its app is stopped.
import { signal } from "@preact/signals";

export const MIC_CAPABILITY = "device.microphone";
/** How long one recording lasts when the app does not say. */
export const MIC_MAX_MS = 120_000;
/** Longest single recording, whatever `maxMs` the app asks for: a voice recording in a note (at 32 kbit/s that is about 7 MB). */
export const MIC_LONGEST_MS = 30 * 60_000;
/** Longest recording that is handed over in parts (`partMs`): the app keeps each part as it comes, so nothing long waits in memory here. */
export const MIC_PARTS_MAX_MS = 2 * 60 * 60_000;
/** How long a part may be asked to be. */
export const PART_MS_MIN = 5_000;
export const PART_MS_MAX = 60_000;
/** Past its length a part ends at the first quiet moment, so no word is cut, and at this many times its length whatever is heard. */
const PART_STRETCH = 1.6;
/** Quiet: this share of the loudest moment of the part, or below what a silent room gives. */
const QUIET_SHARE = 0.12;
const QUIET_FLOOR = 0.006;
const MIN_MS = 500;
const LEVEL_EVERY_MS = 40;
/** An app may ask for a faster level meter (`levelHz`): between 10 and 60 updates a second. The default stays 25 (every 40 ms). */
export const LEVEL_HZ_MAX = 60;
export const LEVEL_HZ_MIN = 10;
export const levelEveryMs = (hz?: number) => (hz === undefined ? LEVEL_EVERY_MS : Math.round(1000 / Math.max(LEVEL_HZ_MIN, Math.min(LEVEL_HZ_MAX, hz))));

// ---------------------------------------------------------------- the grant check

export interface MicAppView {
  scope?: { kind?: string; id?: string | null };
  manifest: { capabilities?: { id: string }[] };
}
export interface MicGrant { capability: string; decision: string; scope?: { kind?: string; id?: string | null }; expiresAt?: number | null; createdAt?: number }
export type MicAccess = { ok: true } | { ok: false; reason: "not_declared" | "not_granted"; message: string };

const sameScope = (a?: { kind?: string; id?: string | null }, b?: { kind?: string; id?: string | null }) =>
  (a?.kind ?? "") === (b?.kind ?? "") && (a?.id ?? "") === (b?.id ?? "");

/** Mirrors the host's live grant check: declared in the manifest, and the newest live grant (this install's scope first) is an allow. */
export function micAccess(app: MicAppView, grants: readonly MicGrant[], now = Date.now()): MicAccess {
  if (!app.manifest.capabilities?.some((c) => c.id === MIC_CAPABILITY)) {
    return { ok: false, reason: "not_declared", message: "This app did not ask to use the microphone." };
  }
  const live = grants
    .filter((g) => g.capability === MIC_CAPABILITY && (g.expiresAt == null || g.expiresAt > now))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const g = live.find((x) => sameScope(x.scope, app.scope)) ?? live[0];
  if (g && g.decision === "allow") return { ok: true };
  return { ok: false, reason: "not_granted", message: "You have not allowed this app to use the microphone. You can allow it in the Library." };
}

// ---------------------------------------------------------------- messages from apps

export type MicMessage =
  | { type: "mic.start"; id: string; deviceId?: string; maxMs?: number; levelHz?: number; partMs?: number }
  | { type: "mic.stop"; id: string }
  | { type: "mic.cancel"; id: string }
  | { type: "mic.devices"; id: string };

/** Fields of an already-validated bridge message (state/bridgeMsg.ts) → a mic message, or null. */
export function parseMicMessage(d: Record<string, unknown>): MicMessage | null {
  const id = typeof d.id === "string" && d.id.length > 0 && d.id.length <= 200 ? d.id : undefined;
  if (!id) return null;
  switch (d.type) {
    case "mic.start": {
      const deviceId = typeof d.deviceId === "string" && d.deviceId.length <= 500 ? d.deviceId : undefined;
      const maxMs = typeof d.maxMs === "number" && Number.isFinite(d.maxMs) ? d.maxMs : undefined;
      const levelHz = typeof d.levelHz === "number" && Number.isFinite(d.levelHz) ? d.levelHz : undefined;
      const partMs = typeof d.partMs === "number" && Number.isFinite(d.partMs) && d.partMs > 0 ? d.partMs : undefined;
      return { type: "mic.start", id, deviceId, maxMs, levelHz, ...(partMs === undefined ? {} : { partMs }) };
    }
    case "mic.stop": return { type: "mic.stop", id };
    case "mic.cancel": return { type: "mic.cancel", id };
    case "mic.devices": return { type: "mic.devices", id };
    default: return null;
  }
}

export const clampMaxMs = (v: number | undefined, parts = false) => Math.round(Math.min(parts ? MIC_PARTS_MAX_MS : MIC_LONGEST_MS, Math.max(MIN_MS, v ?? MIC_MAX_MS)));
export const clampPartMs = (v: number) => Math.round(Math.min(PART_MS_MAX, Math.max(PART_MS_MIN, v)));

// ---------------------------------------------------------------- the controller

/** What the browser adapter gives back for one open microphone. */
export interface MicCapture {
  mime: string;
  /** Raw RMS 0..1 right now. */
  level(): number;
  /** Stop recording and hand over the clip (base64). Releases the microphone. */
  finish(): Promise<{ audio: string; mime: string }>;
  /**
   * Hand over what was recorded so far as a clip of its own, and go on recording: what is said next belongs to the next one. A capture
   * without it cannot record in parts.
   */
  cut?(): Promise<{ audio: string; mime: string }>;
  /** Release the microphone and throw the recording away. */
  abort(): void;
  /** Recorded by another window of Mini that the person is looking at: this one going to the background does not end it. */
  elsewhere?: true;
  /** Says each level as it arrives instead of being asked (a window in the background looks at its clock once a second). */
  onLevel?(fn: (v: number) => void): void;
  /** That window ended the recording by itself; what was recorded is ready for `finish`. */
  onEnd?(fn: () => void): void;
  /** The microphone itself is gone (unplugged); what was recorded until then is ready for `finish`. */
  onLost?(fn: () => void): void;
}
/** A frame as the bridge sees it. Identity (===) is what keeps audio away from other frames. */
export interface MicFrame { appId: string; post(msg: { type: string; [k: string]: unknown }): void }

export interface MicDeps {
  gate(appId: string): Promise<MicAccess>;
  open(deviceId: string): Promise<MicCapture>;
  devices(): Promise<{ id: string; label: string }[]>;
  /** False when the shell window is in the background: nothing may start. */
  visible?(): boolean;
  /** Another window of Mini will do the recording. */
  elsewhere?(): boolean;
  now?(): number;
}
export interface MicActive { appId: string; since: number }

/**
 * How a recording ends when the frame is not asking for it: `clip` delivers what was recorded, `error` tells the app, `drop` is
 * silent, and `revoked` throws the audio away and tells the app the person took the microphone away (`MIC_TAKEN`).
 */
export type MicRelease = "clip" | "error" | "drop" | "revoked";

/**
 * What it can touch (Labs): the person revoked this app's microphone on the map while it was listening. The words the app gets
 * with `mic.error` (name `NotAllowedError`), so it can say why it stopped. The audio is thrown away, never delivered.
 */
export const MIC_TAKEN = "You took the microphone away from this app, so Mini stopped listening. Nothing it heard was kept.";

interface Rec {
  frame: MicFrame;
  id: string;
  cap?: MicCapture;
  timer?: ReturnType<typeof setInterval>;
  auto?: ReturnType<typeof setTimeout>;
  startedAt: number;
  peak: number;
  /** Recording in parts: how long one is, when this one began, how many went, and the handing over of the last one. */
  partMs?: number;
  partAt: number;
  parts: number;
  cutting?: Promise<void>;
  /** Set when the frame went away while the microphone was still opening. */
  cancelled?: "drop" | "error" | "revoked";
  done: boolean;
}

const errOf = (e: unknown) => {
  const x = e as { name?: unknown; message?: unknown } | null;
  return { name: typeof x?.name === "string" && x.name ? x.name : "Error", message: typeof x?.message === "string" && x.message ? x.message : String(e) };
};

export function createMicBridge(deps: MicDeps) {
  const now = deps.now ?? (() => Date.now());
  /** Who is using the microphone now (drives the indicator). Null while idle or still waiting for the permission prompt. */
  const active = signal<MicActive | null>(null);
  let cur: Rec | null = null;

  const free = (r: Rec) => {
    clearInterval(r.timer);
    clearTimeout(r.auto);
    if (cur === r) { cur = null; active.value = null; }
  };

  async function finish(r: Rec, reason: string) {
    if (r.done) return;
    r.done = true;
    clearInterval(r.timer);
    clearTimeout(r.auto);
    try {
      // The part before this one is handed over first, so they arrive in order.
      await r.cutting;
      const durationMs = now() - r.partAt;
      const clip = await r.cap!.finish();
      r.frame.post({ type: "mic.clip", re: r.id, mime: clip.mime, audio: clip.audio, durationMs, peak: r.peak, reason });
    } catch (e) {
      r.frame.post({ type: "mic.error", re: r.id, ...errOf(e) });
    } finally { free(r); }
  }

  /** One part is long enough: it goes to the app at the next quiet moment, and the recording goes on. */
  function maybeCut(r: Rec, level: number) {
    const cap = r.cap, long = now() - r.partAt;
    if (!r.partMs || !cap?.cut || r.cutting || long < r.partMs) return;
    if (level > Math.max(QUIET_FLOOR, r.peak * QUIET_SHARE) && long < r.partMs * PART_STRETCH) return;
    const { peak } = r, n = r.parts++;
    r.partAt = now(); r.peak = 0;
    r.cutting = cap.cut().then(
      (clip) => { if (cur === r) r.frame.post({ type: "mic.part", re: r.id, n, mime: clip.mime, audio: clip.audio, durationMs: long, peak }); },
      (e) => { if (!r.done) { drop(r); r.frame.post({ type: "mic.error", re: r.id, ...errOf(e) }); } },
    ).finally(() => { r.cutting = undefined; });
  }

  /** What a start cancelled while the microphone was opening tells the app: nothing for `drop`. */
  function cancelledWord(how: "drop" | "error" | "revoked", fail: (name: string, message: string) => void): void {
    if (how === "error") fail("AbortError", "The microphone was stopped.");
    else if (how === "revoked") fail("NotAllowedError", MIC_TAKEN);
  }

  function drop(r: Rec) {
    r.done = true;
    try { r.cap?.abort(); } catch { /* already released */ }
    free(r);
  }

  async function start(frame: MicFrame, m: Extract<MicMessage, { type: "mic.start" }>) {
    frame.post({ type: "mic.pending", re: m.id });
    const fail = (name: string, message: string) => frame.post({ type: "mic.error", re: m.id, name, message });
    if (cur) return fail("NotReadableError", "The microphone is already in use.");
    if (deps.visible && !deps.visible()) return fail("NotAllowedError", "Mini is in the background, so it cannot listen.");
    // Claim the microphone now: a second start while this one awaits the grant check or the permission prompt is refused.
    const r: Rec = { frame, id: m.id, startedAt: now(), partAt: now(), parts: 0, peak: 0, done: false };
    cur = r;
    const leave = () => { if (cur === r) cur = null; };
    let cap: MicCapture;
    try {
      const gate = await deps.gate(frame.appId);
      if (!gate.ok) { leave(); return fail("NotAllowedError", gate.message); }
      if (r.cancelled) { leave(); return cancelledWord(r.cancelled, fail); }
      cap = await deps.open(m.deviceId ?? "");
    } catch (e) {
      leave();
      if (r.cancelled === "drop") return;
      const { name, message } = errOf(e);
      return fail(name, message);
    }
    if (r.cancelled) {
      // The frame went away while the permission prompt or the device was opening: give the microphone straight back.
      cap.abort();
      leave();
      return cancelledWord(r.cancelled, fail);
    }
    r.cap = cap;
    r.startedAt = r.partAt = now();
    if (m.partMs !== undefined && cap.cut) r.partMs = clampPartMs(m.partMs);
    const heard = (v: number) => {
      if (r.done) return;
      if (v > r.peak) r.peak = v;
      frame.post({ type: "mic.level", value: v });
      maybeCut(r, v);
    };
    if (cap.onLevel) cap.onLevel(heard);
    else r.timer = setInterval(() => heard(cap.level()), levelEveryMs(m.levelHz));
    cap.onEnd?.(() => { void finish(r, "hidden"); });
    cap.onLost?.(() => { void finish(r, "lost"); });
    r.auto = setTimeout(() => { void finish(r, "max"); }, clampMaxMs(m.maxMs, r.partMs !== undefined));
    active.value = { appId: frame.appId, since: now() };
    frame.post({ type: "mic.started", re: m.id, mime: cap.mime, ...(r.partMs ? { partMs: r.partMs } : {}) });
  }

  async function listDevices(frame: MicFrame, m: Extract<MicMessage, { type: "mic.devices" }>) {
    frame.post({ type: "mic.pending", re: m.id });
    try {
      const gate = await deps.gate(frame.appId);
      if (!gate.ok) return frame.post({ type: "mic.error", re: m.id, name: "NotAllowedError", message: gate.message });
      frame.post({ type: "mic.devices", re: m.id, devices: await deps.devices() });
    } catch (e) { frame.post({ type: "mic.error", re: m.id, ...errOf(e) }); }
  }

  /** The frame is going away, hiding or restarting: let go of the microphone if it holds it. */
  function release(frame: MicFrame, how: MicRelease): boolean {
    const r = cur;
    if (!r || r.frame !== frame || r.done) return false;
    if (!r.cap && how === "clip" && deps.elsewhere?.()) return false;
    if (!r.cap) { r.cancelled = how === "drop" || how === "revoked" ? how : "error"; return true; }
    // Only a window that hides asks for this: a recording made in another window goes on.
    if (how === "clip" && r.cap.elsewhere) return false;
    if (how === "clip") { void finish(r, "hidden"); return true; }
    const id = r.id;
    drop(r);
    if (how === "error") frame.post({ type: "mic.error", re: id, name: "AbortError", message: "The microphone was stopped." });
    else if (how === "revoked") frame.post({ type: "mic.error", re: id, name: "NotAllowedError", message: MIC_TAKEN });
    return true;
  }

  return {
    active,
    /** Handle a validated `mic.*` message from `frame`. */
    async handle(frame: MicFrame, m: MicMessage): Promise<void> {
      switch (m.type) {
        case "mic.start": return start(frame, m);
        case "mic.devices": return listDevices(frame, m);
        case "mic.stop":
          // Only the frame that started it, and only once it is recording; anything else is ignored.
          if (cur && cur.frame === frame && cur.id === m.id && cur.cap && !cur.done) await finish(cur, "stop");
          return;
        case "mic.cancel":
          if (cur && cur.frame === frame && cur.id === m.id && !cur.done) {
            if (cur.cap) drop(cur); else cur.cancelled = "drop";
          }
          return;
      }
    },
    release,
    /** Every frame of an app (the app was stopped, disabled or removed, or its microphone revoked). True when it held the microphone. */
    releaseApp(appId: string, how: MicRelease = "error"): boolean {
      return cur !== null && cur.frame.appId === appId && release(cur.frame, how);
    },
    /** The shell window went to the background: what was recorded in it so far is delivered. */
    windowHidden() { if (cur?.cap && !cur.cap.elsewhere && !cur.done) void finish(cur, "hidden"); },
    /** The person pressed the indicator: deliver what was recorded so far. */
    stopByUser() {
      if (cur?.cap && !cur.done) void finish(cur, "user");
    },
    /** Who holds the microphone (tests). */
    holder(): MicFrame | null { return cur?.frame ?? null; },
  };
}
export type MicBridge = ReturnType<typeof createMicBridge>;
