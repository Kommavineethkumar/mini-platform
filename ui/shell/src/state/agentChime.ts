// The short two-note chime for an agent run that has finished (Settings > Notifications > "Play a sound when an agent finishes").
// Synthesised, so there is no audio file to ship. Quiet on purpose: a soft sine pair that fades out in under half a second.

const NOTES: readonly { hz: number; at: number }[] = [{ hz: 659.25, at: 0 }, { hz: 880, at: 0.14 }];
const LENGTH = 0.32;
const PEAK = 0.08;

/** Play the chime once. Silent, never an error, where the page has no audio (a test, a locked-down webview). */
export function playChime(): void {
  const Ctx = typeof AudioContext === "undefined" ? undefined : AudioContext;
  if (!Ctx) return;
  try {
    const ctx = new Ctx();
    void ctx.resume();
    const t0 = ctx.currentTime;
    for (const n of NOTES) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = n.hz;
      gain.gain.setValueAtTime(0, t0 + n.at);
      gain.gain.linearRampToValueAtTime(PEAK, t0 + n.at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + LENGTH);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + LENGTH);
    }
    // Let the last note ring out, then give the audio device back.
    setTimeout(() => { void ctx.close().catch(() => {}); }, (NOTES[NOTES.length - 1]!.at + LENGTH) * 1000 + 100);
  } catch { /* no audio: the toast still says it */ }
}
