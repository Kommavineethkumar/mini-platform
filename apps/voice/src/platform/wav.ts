// Recordings as WAV. The speech engine that runs on this computer reads 16-bit PCM WAV and nothing else, and the
// browser records WebM/Opus or MP4/AAC, so a clip bound for it is decoded here and written out again.

/** 16 kHz is what the speech model works at; sending more only makes the upload larger. */
export const SPEECH_RATE = 16000;

/** One channel from several: their average, sample by sample. */
export function mixDown(channels: Float32Array[]): Float32Array {
  const first = channels[0] ?? new Float32Array(0);
  if (channels.length < 2) return first;
  const out = new Float32Array(first.length);
  for (const c of channels) for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (c[i] ?? 0) / channels.length;
  return out;
}

/** A mono 16-bit PCM WAV file from samples in -1..1 (louder ones are clipped). */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  tag(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    v.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return out;
}

export function fromBase64(b64: string): Uint8Array {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let raw = "";
  // In pieces: one call with every byte as an argument overflows the stack on a long recording.
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(raw);
}

interface Decoded { numberOfChannels: number; sampleRate: number; getChannelData(c: number): Float32Array }
interface Decoder { decodeAudioData(data: ArrayBuffer): Promise<Decoded> }
type OfflineCtor = new (channels: number, length: number, rate: number) => Decoder;

/**
 * A base64 recording in any format this browser can decode, as a base64 WAV. Decoding in an offline context resamples to
 * that context's rate, so the clip comes out at 16 kHz; a browser that refuses that rate decodes at 44.1 kHz instead,
 * which the engine also reads.
 */
export async function toWav(win: Window, b64: string): Promise<string> {
  const w = win as unknown as { OfflineAudioContext?: OfflineCtor; webkitOfflineAudioContext?: OfflineCtor };
  const Ctor = w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  if (typeof Ctor !== "function") throw new Error("This browser cannot convert recordings for speech on this device.");
  const bytes = fromBase64(b64);
  let last: unknown;
  for (const rate of [SPEECH_RATE, 44100]) {
    try {
      // A fresh copy each time: decoding takes the buffer away.
      const audio = await new Ctor(1, 1, rate).decodeAudioData(bytes.slice().buffer);
      const channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
      return toBase64(encodeWav(mixDown(channels), audio.sampleRate));
    } catch (e) { last = e; }
  }
  throw new Error(`The recording could not be converted for speech on this device${last instanceof Error && last.message ? `: ${last.message}` : "."}`);
}
