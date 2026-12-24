// The state behind the Talk and Call buttons (voiceCall.tsx): whether Voice can make calls, and the call that is on.
import type { Mini } from "@mini/sdk";
import type { LinkConsumer } from "@mini/sdk/link";
import { parseVoiceSession, VOICE_SESSION_LINK, type VoiceSessionState } from "@mini/sdk/voice-session";

export interface CallState { ready: boolean; on: VoiceSessionState["call"] }
export const NO_CALL: CallState = { ready: false, on: null };

/** One consumer for the frame, however many places offer a call; it closes with the last of them. */
export class Calls {
  state = NO_CALL;
  private link: LinkConsumer | undefined;
  private offs: (() => void)[] = [];
  private subs = new Set<() => void>();
  constructor(private mini: Mini) {}
  watch(fn: () => void): () => void {
    this.subs.add(fn);
    if (!this.link) this.open();
    return () => { this.subs.delete(fn); if (!this.subs.size) this.close(); };
  }
  call(name: string, args?: unknown): Promise<unknown> { return this.link ? this.link.call(name, args) : Promise.reject(new Error("Voice is not running.")); }
  private open() {
    const link = this.mini.link?.consume(VOICE_SESSION_LINK, { range: "^1.0.0" });
    this.link = link;
    if (!link) return;
    const status = (s: LinkConsumer["status"]) => {
      const ready = s.state === "up" && !!s.peer?.features.includes("calls");
      this.set({ ready, on: ready ? this.state.on : null });
    };
    this.offs = [link.on("status", status), link.on("state", (d) => { const v = parseVoiceSession(d); if (v) this.set({ ready: this.state.ready, on: v.phase === "error" ? null : v.call }); })];
    status(link.status);
  }
  private close() { for (const off of this.offs) off(); this.offs = []; this.link?.close(); this.link = undefined; this.state = NO_CALL; }
  private set(next: CallState) {
    // Voice publishes with every word heard; only what the buttons show is news here.
    if (next.ready === this.state.ready && next.on?.since === this.state.on?.since && next.on?.title === this.state.on?.title) return;
    this.state = next;
    for (const f of [...this.subs]) f();
  }
}
const shared = new WeakMap<Mini, Calls>();
/** The calls of this frame. */
export function callsOf(mini: Mini): Calls {
  const calls = shared.get(mini) ?? new Calls(mini);
  shared.set(mini, calls);
  return calls;
}
