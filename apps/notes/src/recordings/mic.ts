// The microphone, through Mini: an app's frame may not open it itself, so the shell records on its behalf (CONTRACT § 5,
// "Microphone"), only for an app that declares it and was allowed it, and shows "Mic in use" while it does.
export interface Clip { mime: string; audio: string; ms: number; peak: number; /** Why it ended: the person's Stop, Mini in the background, the longest there is. */ why: string }
export interface Take { stop: () => void; cancel: () => void; /** The recording once it ended, however it did. Rejects when it was lost. */ clip: Promise<Clip> }
export class MicProblem extends Error { constructor(readonly name: string, message: string) { super(message); } }

type Msg = { mini?: unknown; type?: unknown; re?: unknown; [k: string]: unknown };
let seq = 0;
const ACK_MS = 1500, STOP_MS = 20_000;

/** Begin to record. Resolves once the microphone is open; the system may ask the person first. */
export function record(o: { maxMs: number; onLevel: (v: number) => void }): Promise<Take> {
  const id = `note-rec-${Date.now().toString(36)}-${++seq}`, post = (type: string, more: Record<string, unknown> = {}) => window.parent.postMessage({ mini: 1, type, id, ...more }, "*");
  return new Promise((opened, refused) => {
    if (window.parent === window) { refused(new MicProblem("unsupported", "")); return; }
    let state: "asking" | "open" | "over" = "asking", late = 0;
    let got: (c: Clip) => void = () => {}, lost: (e: Error) => void = () => {};
    const clip = new Promise<Clip>((a, b) => { got = a; lost = b; });
    clip.catch(() => { /* whoever waits for it hears it */ });
    const over = () => { state = "over"; window.clearTimeout(ack); window.clearTimeout(late); window.removeEventListener("message", hear); };
    const hear = (e: MessageEvent) => {
      const m = e.data as Msg | null;
      if (e.source !== window.parent || m?.mini !== 1) return;
      if (m.type === "mic.level") { if (state === "open" && typeof m.value === "number" && Number.isFinite(m.value)) o.onLevel(Math.min(1, Math.max(0, m.value))); return; }
      if (m.re !== id) return;
      if (m.type === "mic.pending") window.clearTimeout(ack);
      else if (m.type === "mic.error") { const p = new MicProblem(String(m.name ?? "Error"), String(m.message ?? "")), was = state; over(); if (was === "asking") refused(p); else lost(p); }
      else if (m.type === "mic.started" && state === "asking") {
        window.clearTimeout(ack); state = "open";
        opened({ clip, stop: () => { if (state !== "open" || late) return; post("mic.stop"); late = window.setTimeout(() => { over(); lost(new MicProblem("lost", "")); }, STOP_MS); }, cancel: () => { if (state === "over") return; post("mic.cancel"); over(); lost(new MicProblem("cancelled", "")); } });
      } else if (m.type === "mic.clip") {
        over();
        if (typeof m.audio === "string" && m.audio) got({ mime: String(m.mime ?? "audio/webm"), audio: m.audio, ms: Number(m.durationMs) || 0, peak: Number(m.peak) || 0, why: String(m.reason ?? "stop") });
        else lost(new MicProblem("lost", ""));
      }
    };
    // A shell without this never answers at all.
    const ack = window.setTimeout(() => { if (state === "asking") { over(); refused(new MicProblem("unsupported", "")); } }, ACK_MS);
    window.addEventListener("message", hear);
    post("mic.start", { maxMs: o.maxMs, levelHz: 20 });
  });
}

/** What went wrong with the microphone, and what the person can do about it. */
export function micWords(e: unknown): { title: string; words: string } {
  const { name = "", message = "" } = (e ?? {}) as { name?: string; message?: string };
  if (/background|hidden/i.test(message)) return { title: "Mini was in the background", words: "Bring this window to the front, then try again." };
  if (name === "NotAllowedError" && /allowed this app|did not ask|took the microphone/i.test(message)) return { title: "Notes may not use the microphone", words: "Allow it in the Library, on the page of Notes, then try again." };
  if (name === "NotAllowedError" || name === "SecurityError") return { title: "The microphone is not allowed", words: "Your computer or browser said no. Allow the microphone for Mini in its privacy settings, then try again." };
  if (name === "NotFoundError" || name === "OverconstrainedError") return { title: "No microphone was found", words: "Plug one in or turn it on, then try again." };
  if (name === "NotReadableError") return { title: "The microphone is in use", words: "Something else is listening with it. Stop that first, then try again." };
  if (name === "unsupported" || name === "NotSupportedError") return { title: "This window can't record", words: "Open Notes in Mini's own window, or update Mini, then try again." };
  if (name === "lost") return { title: "The recording was lost", words: "Mini did not hand it over. Try again." };
  return { title: "The microphone stopped", words: "Nothing was kept. Try again." };
}
