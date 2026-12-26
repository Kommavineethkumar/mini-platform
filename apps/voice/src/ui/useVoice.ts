// Voice's own view reads the session through the same `voice.session` link the Island app does.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { LinkConsumer, LinkStatus } from "@mini/sdk/link";
import type { OwnCall } from "../core/ownCalls";
import { emptyVoiceSession, parseVoiceSession, VOICE_SESSION_LINK, type VoiceCall, type VoiceSessionState } from "@mini/sdk/voice-session";

export interface VoiceView {
  state: VoiceSessionState;
  status: LinkStatus;
  /** Newest input level 0..1, updated without re-rendering (read it in an animation frame). */
  level: { current: number };
  /** How a recording for the library goes, the same way: level, seconds and phase (recordings/service.ts). */
  recording?: { current: readonly number[] };
  call(name: VoiceCall | OwnCall, args?: unknown): Promise<unknown>;
}

export function useVoice(): VoiceView {
  const [state, setState] = useState<VoiceSessionState>(emptyVoiceSession());
  const [status, setStatus] = useState<LinkStatus>({ link: VOICE_SESSION_LINK, state: "down", reason: "no_provider" });
  const ref = useRef<LinkConsumer | null>(null);
  const level = useRef(0), recording = useRef<readonly number[]>([]);
  useEffect(() => {
    const c = mini.link.consume(VOICE_SESSION_LINK, { range: "^1.0.0" });
    ref.current = c;
    setStatus(c.status);
    const offs = [
      c.on("status", (s) => { setStatus(s); if (s.state === "down") { level.current = 0; setState(emptyVoiceSession()); } }),
      c.on("state", (d) => { const p = parseVoiceSession(d); if (p) setState(p); }),
      c.on("signal", (v) => { level.current = v[0] ?? 0; if (v.length > 1) recording.current = v.slice(1); }),
    ];
    return () => { for (const f of offs) f(); c.close(); ref.current = null; };
  }, []);
  return { state, status, level, recording, call: (name, args) => (ref.current ? ref.current.call(name, args).catch(() => undefined) : Promise.resolve(undefined)) };
}
