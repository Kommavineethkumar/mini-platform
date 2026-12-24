// Spoken output through a provider (`model/speak`): the host returns the audio, Web Audio plays it. Sits in front of the
// browser's own voice (tts.ts) behind the same interface, so the controller does not know which one is speaking.
import { chunkSpeech } from "../core/speechText";
import type { DoneReason, SpeakOptions, Tts } from "./tts";

/** Audio as the host returns it: base64 and its media type. */
export interface Clip { audio: string; mime: string }
export type FetchClip = (text: string, o: { provider: string; speed: number }) => Promise<Clip>;
export interface Playing { done: Promise<void>; stop(): void }
export type Play = (clip: Clip) => Promise<Playing>;

/** Characters per request. Well under the host's 4,096 limit; short enough that the first sound comes quickly. */
export const SPEAK_CHUNK = 600;

export interface RoutedOptions {
  browser: Tts | null;
  fetchClip: FetchClip;
  play: Play | null;
  /** The provider to use when none was picked and this browser has no voice of its own. */
  spareProvider?: () => string | undefined;
  /** Told once when a provider fails and the browser's voice takes over (or nothing can). */
  onFail?: (message: string) => void;
}

/** A provider's voice when one is asked for, the browser's otherwise. Null when neither can make a sound. */
export function createRoutedTts({ browser, fetchClip, play, spareProvider, onFail }: RoutedOptions): Tts | null {
  if (!browser && !play) return null;
  let token = 0;
  let current: Playing | null = null;
  let finish: ((r: DoneReason) => void) | null = null;

  const end = (r: DoneReason) => {
    const f = finish;
    finish = null;
    f?.(r);
  };

  // One piece asked for ahead (`prepare`): the sentence after the one being read. A different ask takes its place.
  let ahead: { key: string; clip: Promise<Clip> } | null = null;
  const clipFor = (part: string, provider: string, speed: number) => {
    const key = JSON.stringify([provider, speed, part]);
    const kept = ahead?.key === key ? ahead.clip : null;
    ahead = null;
    return kept ?? fetchClip(part, { provider, speed });
  };

  const viaProvider = (provider: string, text: string, o: SpeakOptions, playClip: Play) => {
    const mine = ++token;
    const parts = chunkSpeech(text, SPEAK_CHUNK);
    const get = (part: string) => clipFor(part, provider, o.rate);
    // The rest of the reply in the browser's voice; the caller's `done` moves over with it.
    const fail = (i: number, e: unknown) => {
      const why = e instanceof Error && e.message ? e.message : "The voice provider could not speak.";
      if (o.onError) { o.onError(why); return end("error"); }
      onFail?.(why);
      if (!browser) return end("error");
      const f = finish;
      finish = null;
      browser.speak(parts.slice(i).join(" "), { ...o, provider: undefined }, (r) => f?.(r));
    };
    void (async () => {
      // Each piece is asked for while the one before it plays, so there is no gap between them.
      const ask = (i: number) => {
        const part = parts[i];
        if (part === undefined) return null;
        const clip = get(part);
        clip.catch(() => {}); // reported when it is awaited; a cancelled reply never awaits it
        return clip;
      };
      let next = ask(0);
      for (let i = 0; next; i++) {
        try {
          const clip = await next;
          if (mine !== token) return;
          next = ask(i + 1);
          const playing = await playClip(clip);
          if (mine !== token) return playing.stop();
          current = playing;
          if (i === 0) o.onStart?.();
          await playing.done;
        } catch (e) {
          if (mine === token) fail(i, e);
          return;
        }
        if (mine !== token) return;
      }
      current = null;
      end("end");
    })();
  };

  return {
    speak(text, o, done) {
      this.cancel();
      const provider = o.provider || (browser ? undefined : spareProvider?.());
      if (provider && play) {
        finish = done;
        return viaProvider(provider, text, o, play);
      }
      if (browser) return browser.speak(text, o, done);
      done("error");
    },
    prepare(text, o) {
      const provider = o.provider || (browser ? undefined : spareProvider?.());
      const part = provider && play ? chunkSpeech(text, SPEAK_CHUNK)[0] : undefined;
      if (!provider || !part) return;
      const key = JSON.stringify([provider, o.rate, part]);
      if (ahead?.key === key) return;
      const clip = fetchClip(part, { provider, speed: o.rate });
      clip.catch(() => { if (ahead?.clip === clip) ahead = null; }); // asked again, and reported, when it is spoken
      ahead = { key, clip };
    },
    cancel() {
      token++;
      current?.stop();
      current = null;
      browser?.cancel();
      end("cancel");
    },
    voices: () => browser?.voices() ?? [],
    onVoices: (cb) => browser?.onVoices(cb) ?? (() => {}),
  };
}

const STUCK = Symbol("stuck");
/** Waking a context and decoding a sentence take milliseconds. */
export const CONTEXT_STUCK_MS = 4000;

/** Plays a clip with Web Audio (no media element, so the app's content policy does not come into it). */
export function createPlayer(win: Window = window): Play | null {
  const w = win as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctx = w.AudioContext ?? w.webkitAudioContext;
  if (typeof Ctx !== "function") return null;
  let shared: AudioContext | null = null;
  // An audio context can stop answering (seen in WebKit during a long text): neither step ever settles. It is given up for a new one.
  const inTime = <T,>(p: Promise<T>) => new Promise<T | typeof STUCK>((yes, no) => {
    const t = win.setTimeout(() => yes(STUCK), CONTEXT_STUCK_MS);
    p.then(yes, no).finally(() => win.clearTimeout(t));
  });
  const ready = async (audio: string, again = false): Promise<{ ctx: AudioContext; buffer: AudioBuffer }> => {
    shared ??= new Ctx();
    const ctx = shared;
    const woke = ctx.state === "suspended" ? await inTime(ctx.resume().catch(() => {})) : undefined;
    // Decoding takes the bytes away, so each try has its own.
    const buffer = woke === STUCK ? STUCK : await inTime(ctx.decodeAudioData(Uint8Array.from(win.atob(audio), (c) => c.charCodeAt(0)).buffer));
    if (buffer !== STUCK) return { ctx, buffer };
    if (shared === ctx) shared = null;
    void ctx.close?.().catch(() => {});
    if (again) throw new Error("The sound could not be played on this device.");
    return ready(audio, true);
  };
  return async (clip) => {
    const { ctx, buffer } = await ready(clip.audio);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    let timer = 0;
    const done = new Promise<void>((resolve) => {
      source.onended = () => resolve();
      // A context the browser keeps suspended never reports the end: do not stay "speaking" forever.
      timer = win.setTimeout(resolve, buffer.duration * 1000 + 2000);
    }).finally(() => win.clearTimeout(timer));
    source.start();
    return { done, stop: () => { try { source.stop(); } catch { /* already stopped */ } } };
  };
}
