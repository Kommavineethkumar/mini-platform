// A recording in a note: play, its waveform (press or drag to go somewhere in it), the time, how fast, its name, and its words
// written out. Drawn in the text (Preview) and, smaller, under it while the note is being written.
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, MenuItem, Popover, Spinner } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { useNear } from "../pictures/shown";
import { BARS, clock, nameOf, sayClock, type NoteRecording } from "./model";
import { nextSpeed, seek, toggle, useRecording, useSpeed } from "./player";
import "./recordings.css";

/** What can be done with one from where it is shown. Keep it the same object between renders. */
export interface RecordingActs {
  /** Absent where the note cannot be changed. */
  rename?: ((r: NoteRecording, label: string) => void) | undefined;
  /** Write out what was said, under it in the note. */
  write?: ((r: NoteRecording) => void) | undefined;
  /** What is being written out now, by path, and how far it is; or what went wrong. */
  writing: (path: string) => { share: number } | { problem: string; model?: boolean } | null;
  hasWords: (path: string) => boolean;
  dismiss: (path: string) => void;
}

const FLAT = Array<number>(BARS).fill(0);

function Wave({ bars, share, ms, at, name, path }: { bars: number[] | null; share: number; ms: number; at: number; name: string; path: string }) {
  const box = useRef<HTMLDivElement>(null), held = useRef(false);
  const go = (e: PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r?.width || !ms) return;
    const x = (e.clientX - r.left) / r.width, rtl = getComputedStyle(box.current as Element).direction === "rtl";
    void seek(path, Math.min(1, Math.max(0, rtl ? 1 - x : x)) * ms);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !ms) return;
    const rtl = getComputedStyle(box.current as Element).direction === "rtl" ? -1 : 1;
    const to = ({ ArrowRight: at + 5000 * rtl, ArrowLeft: at - 5000 * rtl, ArrowUp: at + 5000, ArrowDown: at - 5000, PageUp: at + 30_000, PageDown: at - 30_000, Home: 0, End: ms } as Record<string, number>)[e.key];
    if (to === undefined) { if (e.key === " " || e.key === "Enter") { e.preventDefault(); void toggle(path); } return; }
    e.preventDefault(); void seek(path, to);
  };
  return (
    <div ref={box} class={`rec-wave${bars ? "" : " unknown"}`} role="slider" tabIndex={0} aria-label={`Place in ${name}`} aria-valuemin={0} aria-valuemax={Math.round(ms / 1000)} aria-valuenow={Math.round(at / 1000)} aria-valuetext={ms ? `${sayClock(at)} of ${sayClock(ms)}` : sayClock(at)}
      onKeyDown={keys} onPointerDown={(e) => { if (e.button) return; held.current = true; box.current?.setPointerCapture?.(e.pointerId); go(e); }} onPointerMove={(e) => { if (held.current) go(e); }} onPointerUp={() => { held.current = false; }} onPointerCancel={() => { held.current = false; }}>
      {(bars ?? FLAT).map((b, i, all) => <i key={i} data-past={share > 0 && (i + 0.5) / all.length <= share ? "" : undefined} style={{ blockSize: `${Math.max(8, b)}%` }} />)}
    </div>
  );
}

export function RecordingCard({ recording, acts, small }: { recording: NoteRecording; acts: RecordingActs; small?: boolean }) {
  const root = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), more = useRef<HTMLSpanElement>(null);
  const [shown, again] = useRecording(recording.path, useNear(root)), rate = useSpeed();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [naming, setNaming] = useState(false);
  const name = nameOf(recording), { phase, playing, at, ms, bars } = shown, gone = phase === "gone", now = acts.writing(recording.path);
  useEffect(() => { if (naming) { field.current?.focus(); field.current?.select(); } }, [naming]);
  const back = () => more.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus({ preventScroll: true });
  const keepName = (keep: boolean) => {
    const to = field.current?.value.replace(/\s+/g, " ").trim() ?? "";
    if (!naming) return;
    setNaming(false);
    if (keep && to && to !== name) acts.rename?.(recording, to);
    requestAnimationFrame(back);
  };
  const press = (run: () => void) => () => { setMenu(null); run(); };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a player among words, not a set of form fields
    <div ref={root} class={`rec${small ? " small" : ""}${playing ? " playing" : ""}${gone ? " gone" : ""}`} role="group" aria-label={`Voice recording: ${name}`}>
      <button type="button" class="rec-play" aria-label={playing ? `Pause ${name}` : `Play ${name}`} disabled={gone} onClick={() => void toggle(recording.path)}>
        {phase === "loading" && !playing ? <Spinner color="currentColor" /> : <Icon name={gone ? "mic" : playing ? "pause" : "play"} size={small ? 14 : 18} />}
      </button>
      <div class="rec-body">
        <div class="rec-top">
          {naming ? <input ref={field} class="rec-name" type="text" defaultValue={name} maxLength={120} aria-label="Name of the recording" onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); keepName(e.key === "Enter"); } }} onBlur={() => keepName(true)} />
            : <span class="rec-name" dir="auto" title={name}>{name}</span>}
          {!gone && <span class="rec-time">{at > 0 || playing ? <>{clock(at)}<span> / </span></> : null}{ms ? clock(ms) : "–:––"}</span>}
        </div>
        {gone ? <p class="rec-gone">{shown.words}{shown.retry && <Button size="sm" onClick={again}>Try again</Button>}</p>
          : <Wave bars={bars} share={ms ? at / ms : 0} ms={ms} at={at} name={name} path={recording.path} />}
      </div>
      {!gone && <span class="rec-acts" ref={more}>
        <button type="button" class="rec-speed" title="How fast it plays" aria-label={`Speed ${rate} times. Press for the next.`} data-on={rate !== 1 ? "" : undefined} onClick={nextSpeed}>{rate}×</button>
        {(acts.rename || (acts.write && !acts.hasWords(recording.path))) && <IconButton icon="more" size={16} label={`More for ${name}`} haspopup="menu" expanded={!!menu} onClick={(e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: b.right - 260, y: b.bottom + 4 }); }} />}
      </span>}
      {menu && <Popover x={menu.x} y={menu.y} width={260} label={`More for ${name}`} onClose={() => setMenu(null)}>
        {acts.write && !acts.hasWords(recording.path) && <MenuItem icon="text" sub="On this computer, nothing is sent" disabled={!!now && "share" in now} onClick={press(() => acts.write?.(recording))}>Write out what was said</MenuItem>}
        {acts.rename && <MenuItem icon="edit" onClick={press(() => setNaming(true))}>Rename</MenuItem>}
      </Popover>}
      {now && ("share" in now ? (
        <div class="rec-writing" role="status"><Spinner color="currentColor" /><span>Writing out what was said{now.share > 0 ? `, ${Math.round(now.share * 100)}%` : ""}…</span></div>
      ) : (
        <div class="rec-writing failed" role="alert"><Icon name={now.model ? "mic" : "warn"} size={14} /><span>{now.problem}</span>
          {now.model && <Button size="sm" onClick={() => { acts.dismiss(recording.path); mini.ui.openView({ app: "dev.mini.voice", view: "main" }); }}>Open Voice</Button>}
          <IconButton icon="x" size={13} label="Dismiss" onClick={() => acts.dismiss(recording.path)} /></div>
      ))}
    </div>
  );
}

/** Among words on a line: a small button that plays it. */
export function RecordingInLine({ recording }: { recording: NoteRecording }) {
  const root = useRef<HTMLButtonElement>(null), [{ phase, playing, at, ms, words }] = useRecording(recording.path, useNear(root)), name = nameOf(recording), gone = phase === "gone";
  return (
    <button ref={root} type="button" class={`rec-chip${playing ? " playing" : ""}`} disabled={gone} title={gone ? words : undefined} aria-label={gone ? `${name}. ${words}` : playing ? `Pause ${name}` : `Play ${name}`} onClick={() => void toggle(recording.path)}>
      <Icon name={gone ? "mic" : playing ? "pause" : "play"} size={12} /><span dir="auto">{name}</span>{ms > 0 && !gone && <small>{clock(playing || at ? at : ms)}</small>}
    </button>
  );
}
