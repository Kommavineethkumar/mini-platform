// Huddle (Labs, huddle.ts): the microphone, through Mini.
//
// An app's frame has an opaque origin, so it cannot open the microphone itself: Mini's shell records on its behalf, and only
// for an app that declares `device.microphone` and has been allowed it (the shell asks that on every use). The bridge is the
// one Voice uses (apps/voice/src/platform/shellmic.ts, CONTRACT § 5):
//
//   app → shell   mic.start {id, maxMs, levelHz}   mic.stop {id}   mic.cancel {id}
//   shell → app   mic.pending {re}   mic.started {re, mime}   mic.level {value}   mic.clip {re, mime, audio, durationMs}   mic.error {re, name, message}
//
// The huddle asks for the microphone only while Talk is held, and lets it go the moment Talk is let go.

type Msg = { mini: 1; type: string; re?: string; [k: string]: unknown };

/** Why the microphone did not start, in the words the huddle needs. */
export type MicTrouble = "not_allowed" | "unsupported" | "failed";

export class MicError extends Error {
  constructor(readonly trouble: MicTrouble, message: string) { super(message); this.name = "MicError"; }
}

/** What one hold of Talk recorded. */
export interface MicClip { mime: string; audio: string; ms: number }

export interface MicTake {
  /** Stop and get the clip, or null when nothing usable came back (too short, failed). */
  stop(): Promise<MicClip | null>;
  /** Stop and throw the audio away. */
  cancel(): void;
}

/** Where the messages go and come from: the shell, or a fake in tests. */
export interface MicPort {
  post(msg: Record<string, unknown>): void;
  listen(cb: (m: Msg) => void): () => void;
}

const shellPort = (): MicPort => ({
  post: (msg) => window.parent.postMessage({ ...msg, mini: 1 }, "*"),
  listen: (cb) => {
    const on = (e: MessageEvent) => {
      const m = e.data as Msg | null;
      if (e.source !== window.parent || !m || m.mini !== 1 || typeof m.type !== "string" || !m.type.startsWith("mic.")) return;
      cb(m);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  },
});

let seq = 0;

/**
 * The shell's own words for a missing grant or a missing declaration (ui/shell/src/state/mic.ts `micAccess`): either way,
 * Creative may not use the microphone yet. The system refusing the microphone is a failure of its own.
 */
const notAllowed = (m: Msg) => m.name === "NotAllowedError" && /have not allowed this app|did not ask to use the microphone/i.test(String(m.message ?? ""));

/**
 * Start recording for one hold of Talk. Resolves once the shell is recording; rejects with a MicError when it will not.
 * `onLevel` gets how loud it is, 0 to 1, while it records; `onEnd` is called when the shell stops by itself (at `maxMs`).
 */
export function startMic(o: { maxMs: number; onLevel: (v: number) => void; onEnd?: () => void; port?: MicPort; ackMs?: number }): Promise<MicTake> {
  const port = o.port ?? shellPort();
  const id = `huddle${++seq}`;
  return new Promise<MicTake>((resolve, reject) => {
    let state: "asking" | "recording" | "done" = "asking";
    let clip: MicClip | null = null;
    let waiting: ((c: MicClip | null) => void) | null = null;
    let stopped = false;
    let giveUp: ReturnType<typeof setTimeout> | null = null;
    const finish = (c: MicClip | null) => {
      if (state === "done") return;
      state = "done";
      clip = c;
      off();
      if (giveUp) clearTimeout(giveUp);
      if (waiting) waiting(c);
      else if (!stopped) o.onEnd?.();
    };
    // A shell without the bridge never answers at all.
    const noAnswer = setTimeout(() => { if (state === "asking") { state = "done"; off(); reject(new MicError("unsupported", "No microphone bridge")); } }, o.ackMs ?? 1500);
    const off = port.listen((m) => {
      if (m.type === "mic.level") { if (state === "recording" && typeof m.value === "number" && Number.isFinite(m.value)) o.onLevel(Math.min(1, Math.max(0, m.value))); return; }
      if (m.re !== id) return;
      if (m.type === "mic.pending") { clearTimeout(noAnswer); return; }
      if (m.type === "mic.error") {
        clearTimeout(noAnswer);
        if (state === "asking") { state = "done"; off(); reject(new MicError(notAllowed(m) ? "not_allowed" : "failed", String(m.message ?? "The microphone failed."))); }
        else finish(null);
        return;
      }
      if (m.type === "mic.started" && state === "asking") {
        clearTimeout(noAnswer);
        state = "recording";
        resolve(take);
        return;
      }
      if (m.type === "mic.clip") {
        const audio = typeof m.audio === "string" ? m.audio : "";
        const ms = typeof m.durationMs === "number" && Number.isFinite(m.durationMs) ? m.durationMs : 0;
        finish(audio ? { mime: typeof m.mime === "string" ? m.mime : "audio/webm", audio, ms } : null);
      }
    });
    const take: MicTake = {
      stop() {
        if (state === "done") return Promise.resolve(clip);
        stopped = true;
        port.post({ type: "mic.stop", id });
        return new Promise<MicClip | null>((done) => {
          waiting = done;
          // The clip should follow within a moment; a shell that loses it must not keep the next hold waiting.
          giveUp = setTimeout(() => finish(null), 10_000);
        });
      },
      cancel() {
        if (state === "done") return;
        stopped = true;
        port.post({ type: "mic.cancel", id });
        finish(null);
      },
    };
    port.post({ type: "mic.start", id, maxMs: o.maxMs, levelHz: 20 });
  });
}
