// The microphone while the person talks in the menu bar window. The main shell asks for it in the glance model (`talk.mic`,
// state/micElsewhere.ts) and this window records, because it is the one in front of the person. It lets go the moment it is no longer
// asked, and when the window closes: what was said until then is handed over, so nothing is lost, and nothing more is heard.
import { effect, signal } from "@preact/signals";
import { openCapture } from "../../frame/micCapture";
import { menubarAsking, menubarSession } from "../../state/desktopBridge";
import { GLANCE_CLIP_B64 } from "../../state/glanceModel";
import { glance, postGlanceAct } from "../../state/glancePresenter";
import type { MicCapture } from "../../state/mic";
import type { MicRequest, MicSaid } from "../../state/micElsewhere";

/** How loud it is now, 0 to 1 as the microphone gives it. For the bars and the face; no re-render hangs on it. */
export const talkLevel = signal(0);
const LEVEL_MS = 50;

/** Whether this window can record at all. Where the engine has no recorder of its own, Mini writes the clip (frame/ownRecorder.ts). */
export const canRecord = (): boolean => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && (typeof MediaRecorder !== "undefined" || typeof AudioWorkletNode !== "undefined");

const CLOSED: MicSaid = { op: "error", name: "AbortError", message: "The window was closed." };

export interface TalkMicDeps {
  open(deviceId: string): Promise<MicCapture>;
  say(id: string, said: MicSaid): void;
  asking(on: boolean): void;
}

/** One recording at a time. `want` is what the model asks for now. */
export function createTalkMic(d: TalkMicDeps) {
  let shown = false, id = "", cap: MicCapture | null = null, tick: ReturnType<typeof setInterval> | undefined, handing = false;
  const off = () => { clearInterval(tick); talkLevel.value = 0; };
  const drop = () => { off(); cap?.abort(); cap = null; id = ""; handing = false; };
  const hand = async () => {
    if (!cap || handing) return;
    handing = true;
    const mine = id, c = cap;
    off();
    let said: MicSaid;
    try {
      const clip = await c.finish();
      said = clip.audio.length <= GLANCE_CLIP_B64 ? { op: "clip", ...clip } : { op: "error", name: "TooLong", message: "That was too long to take in at once. Say it in parts." };
    } catch (e) { said = { op: "error", name: (e as Error)?.name || "Error", message: (e as Error)?.message || "" }; }
    if (id !== mine) return;
    cap = null; id = ""; handing = false;
    d.say(mine, said);
  };
  const begin = async (r: MicRequest) => {
    drop();
    if (!shown) { d.say(r.id, CLOSED); return; }
    id = r.id;
    const mine = id;
    // The system may ask the person now, in front of this window.
    d.asking(true);
    try {
      const c = await d.open(r.deviceId ?? "");
      if (id !== mine) { c.abort(); return; }
      cap = c;
      d.say(mine, { op: "open", mime: c.mime });
      tick = setInterval(() => { const v = c.level(); talkLevel.value = v; d.say(mine, { op: "level", v: Math.round(v * 1e4) / 1e4 }); }, LEVEL_MS);
    } catch (e) {
      if (id !== mine) return;
      id = "";
      d.say(mine, { op: "error", name: (e as Error)?.name || "Error", message: (e as Error)?.message || "" });
    } finally { if (!id || id === mine) d.asking(false); }
  };
  /** The request last begun: one that was answered or let go may stay in the model for a moment, and is not begun again. */
  let last = "";
  return {
    want(r: MicRequest | undefined): void {
      if (!r) { if (id) drop(); }
      else if (r.id !== last) { last = r.id; void begin(r); }
      else if (r.stop && r.id === id) void hand();
    },
    /** The window came up or closed. Nothing is recorded in one that is closed. */
    seen(on: boolean): void {
      shown = on;
      if (on) return;
      if (cap) void hand();
      else if (id) { const mine = id; drop(); d.asking(false); d.say(mine, CLOSED); }
    },
  };
}

let on = false;
/** Follow the model for as long as this page lives. Idempotent. */
export function wireTalkMic(): void {
  if (on || !canRecord()) return;
  on = true;
  const mic = createTalkMic({ open: openCapture, say: (id, said) => postGlanceAct({ kind: "mic", id, said }), asking: menubarAsking });
  effect(() => { mic.seen(menubarSession.value.shown); });
  effect(() => { mic.want(glance.value?.talk?.mic); });
}
