import { mini } from "@mini/sdk";
import { Button, EmptyPanel, Icon, Segmented } from "@mini/kit";
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatBytes } from "../core";
import { sentPath } from "../handoff/sends";
import type { KindProps } from "./KindView";
import { clock, keepPlace, MOST, placeKey, placeOf, type Speed, SPEEDS, spoken } from "./media";
import { Problem, readMedia } from "./read";

type State = { kind: "reading"; done: number } | { kind: "failed"; title: string; message: string; retry?: boolean; elsewhere?: boolean } | { kind: "ready"; url: string };
/** The speed chosen last, for as long as Files is open. */
let speed: Speed = "1";
const SKIP = 10;

/** The first of `types` this browser says it may play. */
export function playable(tag: "audio" | "video", types: readonly string[], el: Pick<HTMLMediaElement, "canPlayType"> = document.createElement(tag)): string | undefined {
  return types.find((type) => { try { return el.canPlayType(type) !== ""; } catch { return false; } });
}

/** A sound or a video of the workspace, played from a copy held while it is open. It stops when the file, the pane or Files goes out of sight. */
export function MediaView({ path, size, kind, types, inSight }: KindProps & { types: readonly string[] }): JSX.Element {
  const name = path.slice(path.lastIndexOf("/") + 1), sound = kind.family === "sound", what = sound ? "sound" : "video";
  const [state, setState] = useState<State>({ kind: "reading", done: 0 }), [turn, setTurn] = useState(0);
  const player = useRef<HTMLMediaElement>(null);
  const [length, setLength] = useState(Number.NaN), [at, setAt] = useState(0), [playing, setPlaying] = useState(false), [pace, setPace] = useState<Speed>(speed);
  const [carried, setCarried] = useState<number>(), [noPicture, setNoPicture] = useState(false);
  const key = useMemo(() => placeKey(mini.context?.workspace, path, size), [path, size]);
  const cannot = (): State => ({ kind: "failed", title: `This ${what} can't be played here`, message: `Mini can't play this kind of ${what} (${/\((.*)\)/.exec(kind.word)?.[1]}) on this computer.`, elsewhere: true });

  useEffect(() => {
    if (size > MOST) { setState({ kind: "failed", title: "Too large to play here", message: `It is ${formatBytes(size)}, and Files plays sound and video up to ${formatBytes(MOST)}.`, elsewhere: true }); return; }
    const type = playable(sound ? "audio" : "video", types);
    if (!type) { setState(cannot()); return; }
    const stop = new AbortController();
    let url = "";
    setState({ kind: "reading", done: 0 });
    readMedia(path, size, type, mini.context?.workspace, stop.signal, (done) => { if (!stop.signal.aborted) setState({ kind: "reading", done }); }).then(
      (blob) => { if (stop.signal.aborted) return; url = URL.createObjectURL(blob); setState({ kind: "ready", url }); },
      (e) => { if (!stop.signal.aborted) setState({ kind: "failed", title: `Files can't open this ${what}`, message: e instanceof Problem ? e.message : "Mini could not read it.", retry: !(e instanceof Problem) || e.retry }); },
    );
    return () => { stop.abort(); if (url) URL.revokeObjectURL(url); };
  }, [path, size, turn]);

  // It falls silent with the pane: another file, another view, the list in its place.
  useEffect(() => { if (!inSight) player.current?.pause(); }, [inSight]);
  useEffect(() => mini.on("visibility", (visible) => { if (!visible) player.current?.pause(); }), []);
  // Taken off the page a sound would play on, so it is stopped here.
  useEffect(() => { const el = player.current; return () => el?.pause(); }, [state.kind]);

  const began = useRef(false);
  const known = (el: HTMLMediaElement) => {
    // A recording made in a browser does not say how long it is until its end has been looked at.
    if (el.duration === Number.POSITIVE_INFINITY) { el.currentTime = 1e7; return; }
    if (!Number.isFinite(el.duration)) return;
    setLength(el.duration);
    if (began.current) return;
    began.current = true;
    el.defaultPlaybackRate = el.playbackRate = sound ? Number(speed) : 1;
    const kept = placeOf(key);
    if (kept !== undefined && kept < el.duration) setCarried(kept);
    if (el.currentTime || kept) el.currentTime = kept ?? 0;
    setNoPicture(!sound && (el as HTMLVideoElement).videoWidth === 0);
  };
  const events = {
    onLoadedMetadata: (e: Event) => known(e.currentTarget as HTMLMediaElement), onDurationChange: (e: Event) => known(e.currentTarget as HTMLMediaElement),
    onTimeUpdate: (e: Event) => { const el = e.currentTarget as HTMLMediaElement; if (!began.current) return; setAt(el.currentTime); keepPlace(key, el.currentTime, el.duration); },
    onPlay: () => setPlaying(true), onPause: () => setPlaying(false), onEnded: () => { setPlaying(false); setCarried(undefined); },
    onError: () => setState((s) => s.kind === "ready" ? { kind: "failed", title: `This ${what} can't be played here`, message: `The file may be damaged, or be a kind of ${what} Mini can't play on this computer.`, elsewhere: true } : s),
  };
  const go = (to: number) => { const el = player.current; if (!el || !Number.isFinite(el.duration)) return; el.currentTime = Math.max(0, Math.min(el.duration, to)); setAt(el.currentTime); };
  const toggle = () => { const el = player.current; if (!el) return; if (el.paused) void el.play().catch(() => {}); else el.pause(); };
  // The way Files hands any file on: Mini offers the apps that take it, or says that none here does.
  const elsewhere = () => void mini.intents.send({ intent: "open.file", data: { path: sentPath(path), mime: types[0] } }).catch(() => mini.ui.toastError("Files could not hand the file over. Try again."));

  const known_ = Number.isFinite(length), line = [kind.word, formatBytes(size), known_ ? clock(length) : ""].filter(Boolean).join(" · ");
  const again = carried !== undefined && known_ && <p class="kd-carried"><span>Carrying on from {clock(carried)}</span><Button size="sm" kind="ghost" onClick={() => { go(0); setCarried(undefined); player.current?.focus?.(); }}>Start again</Button></p>;
  return <div class="pv kd">
    <div class="preview-meta"><span class="pv-line">{line}</span></div>
    {state.kind === "reading" ? <EmptyPanel fill kind="loading" title={`Reading ${name}`} body={size > 24 * 1024 * 1024 ? `${Math.floor((state.done / size) * 10) * 10}% of ${formatBytes(size)}` : undefined} />
      : state.kind === "failed" ? <EmptyPanel fill icon={sound ? "speaker" : "play"} title={state.title} body={state.message} announce
        action={state.retry ? { label: "Try again", icon: "refresh", onClick: () => setTurn(turn + 1) } : state.elsewhere ? { label: "Open with another app", icon: "popout", onClick: elsewhere } : undefined} />
      : sound ? <section class="kd-sound" aria-label={`Player for ${name}`}>
        {/* biome-ignore lint/a11y/useMediaCaption: a person's own recording comes without captions */}
        <audio ref={player as never} src={state.url} preload="metadata" {...events} />
        <span class="kd-disc" data-on={playing ? "" : undefined} aria-hidden="true"><Icon name="speaker" size={26} /></span>
        <p class="kd-title" dir="auto">{name}</p>
        <div class="kd-time">
          <input class="mini-range" type="range" min={0} max={known_ ? length : 1} step="any" value={at} disabled={!known_} aria-label="Place in the recording" aria-valuetext={known_ ? `${spoken(at)} of ${spoken(length)}` : undefined}
            style={{ "--p": `${known_ && length > 0 ? (at / length) * 100 : 0}%` } as JSX.CSSProperties} onInput={(e) => go(Number(e.currentTarget.value))}
            onKeyDown={(e) => {
              const by = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -60, PageUp: 60 }[e.key];
              if (e.key === " ") toggle(); else if (by) go(at + by); else if (e.key === "Home") go(0); else if (e.key === "End") go(length); else return;
              e.preventDefault(); e.stopPropagation();
            }} />
          <span class="kd-clock"><span>{clock(at)}</span><span>{clock(length)}</span></span>
        </div>
        <div class="kd-keys">
          <Button kind="ghost" onClick={() => go(at - SKIP)} disabled={!known_} label={`Back ${SKIP} seconds`}>Back {SKIP} s</Button>
          <Button kind="primary" size="lg" icon={playing ? "pause" : "play"} onClick={toggle}>{playing ? "Pause" : "Play"}</Button>
          <Button kind="ghost" onClick={() => go(at + SKIP)} disabled={!known_} label={`Forward ${SKIP} seconds`}>Forward {SKIP} s</Button>
        </div>
        <Segmented kind="choice" label="Speed" value={pace} items={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))} onChange={(s) => {
          speed = s; setPace(s);
          const el = player.current;
          if (el) el.defaultPlaybackRate = el.playbackRate = Number(s);
        }} />
        {again}
      </section>
      : <section class="kd-video" aria-label={`Player for ${name}`}>
        {noPicture && <p class="kd-note">Only the sound of this video can be played here.</p>}
        {/* biome-ignore lint/a11y/useMediaCaption: a person's own video comes without captions */}
        <div class="kd-screen"><video ref={player as never} src={state.url} controls controlsList="nodownload" playsInline preload="metadata" aria-label={name} {...events} /></div>
        {again}
      </section>}
  </div>;
}
