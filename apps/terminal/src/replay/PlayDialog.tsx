// One recording, played: the terminal as it was, where it stands, the commands in it, and what to do with it.
import type { ITheme } from "@xterm/xterm";
import { Terminal } from "@xterm/xterm";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Checkbox, Dialog, EmptyPanel, Icon, IconButton, Segmented } from "@mini/kit";
import { xtermOptions } from "../settings";
import { isThemeId, shownTheme, xtermTheme } from "../themes/registry";
import { type Cast, readCast } from "./cast";
import { KEPT_SIZE } from "./kept";
import { Player, SPEEDS } from "./player";
import { commandAt, nextCommand, timeline } from "./timeline";
import type { RecordingsApp } from "./useRecordings";
import { clock, coveredWords, spoken } from "./words";

/** Smaller than this nobody can read: then the picture scrolls. */
const FONT_MIN = 8;
const STEP = 5;
/** What the person chose last, until Terminal closes. */
let chosen: { speed: number; skip: boolean } = { speed: 1, skip: true };

export function PlayDialog({ app, id, note }: { app: RecordingsApp; id: string; note?: string }) {
  const item = app.items.find((i) => i.id === id);
  const [got, setGot] = useState<{ cast: Cast } | { error: string } | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let on = true;
    app.read(id).then((t) => { const r = readCast(t); if (on) setGot(r.ok ? { cast: r.cast } : { error: r.error }); }, (e: unknown) => { if (on) setGot({ error: e instanceof Error ? e.message : "This recording could not be read." }); });
    return () => { on = false; };
  }, [id]);
  const back = () => app.show({ kind: "list", from: id });
  const when = item ? new Date(item.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
  const cast = got && "cast" in got ? got.cast : null;
  return (
    <Dialog class="rply" title={item?.name ?? "Recording"} sub={item ? `${spoken(item.length)}, ${when}` : undefined} width={1160} onClose={app.close} first=".rply-play"
      footer={<>
        {item && cast && (note || item.covered !== null) && <p class="rply-note"><Icon name={note ? "info" : "shield"} size={16} /><span>{note ?? coveredWords(item.covered ?? 0)}</span></p>}
        <Button kind="ghost" onClick={back}>All recordings</Button>
        <span class="recs-gap" />
        {item && cast && (item.kept
          ? <span class="rply-kept" role="status"><Icon name="check" size={14} /> Kept in Terminal</span>
          : item.size > KEPT_SIZE
            ? <span class="rply-kept">Too large to keep in Terminal</span>
            : <Button icon="box" onClick={() => void app.keep(id)}>Keep in Terminal</Button>)}
        {item && cast && <Button icon="download" onClick={() => { setSaved(true); void app.save(id); }}>{saved ? "Save again" : "Save as file"}</Button>}
      </>}>
      {!got ? <EmptyPanel kind="loading" title="Opening the recording" /> : !cast ? <EmptyPanel kind="error" title="This recording can't be played" body={"error" in got ? got.error : ""} action={{ label: "All recordings", onClick: back }} announce /> : (
        <Stage app={app} cast={cast} name={item?.name ?? "Recording"} theme={item?.theme ?? ""} />
      )}
    </Dialog>
  );
}

function Stage({ app, cast, name, theme }: { app: RecordingsApp; cast: Cast; name: string; theme: string }) {
  const [skip, setSkip] = useState(chosen.skip);
  const line = useMemo(() => timeline(cast.events, cast.length, skip), [cast, skip]);
  const waits = useMemo(() => (skip ? line : timeline(cast.events, cast.length, true)).skipped >= 1, [cast, line, skip]);
  const box = useRef<HTMLDivElement>(null), view = useRef<HTMLElement>(null), all = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [, tick] = useState(0);
  const [said, setSaid] = useState("");
  const colors: ITheme = useMemo(() => xtermTheme(isThemeId(theme) ? theme : shownTheme(undefined, app.dark), app.dark), [theme, app.dark]);

  useLayoutEffect(() => {
    const host = view.current, stage = box.current;
    if (!host || !stage) return;
    const o = xtermOptions(app.settings, app.os);
    const term = new Terminal({ ...o, theme: colors, cols: cast.cols, rows: cast.rows, scrollback: 2000, disableStdin: true, cursorBlink: false, cursorInactiveStyle: "block", allowProposedApi: true, smoothScrollDuration: 0, linkHandler: { activate() { /* a recording is looked at: xterm's own way would open a window past Mini */ } } });
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    term.open(host);
    // Nothing is typed here: the keys are the player's, and Tab goes past.
    term.attachCustomKeyEventHandler(() => false);
    if (term.textarea) { term.textarea.tabIndex = -1; term.textarea.setAttribute("aria-label", `Recording of ${name}`); }
    // As large as the person's own text, or as much smaller as it takes to show all of it. A cell is a whole number of pixels, so it is tried.
    const measure = () => { const el = host.querySelector<HTMLElement>(".xterm-screen"); return { w: el?.offsetWidth ?? 0, h: el?.offsetHeight ?? 0 }; };
    const fitIn = () => {
      const style = getComputedStyle(stage), wide = stage.clientWidth - parseFloat(style.paddingLeft) * 2, tall = stage.clientHeight - parseFloat(style.paddingTop) * 2;
      let size = term.options.fontSize ?? o.fontSize, is = measure();
      if (!is.w || !is.h || !(wide > 0 && tall > 0)) return;
      const best = Math.min((size * wide) / is.w, (size * tall) / is.h);
      size = Math.max(FONT_MIN, Math.min(o.fontSize, Math.ceil(best * 2) / 2 + 0.5));
      for (term.options.fontSize = size, is = measure(); size > FONT_MIN && (is.w > wide || is.h > tall); is = measure()) term.options.fontSize = size = Math.max(FONT_MIN, size - 0.5);
    };
    fitIn();
    // xterm draws no cursor before it has once had the keyboard, which then goes to Play.
    term.focus();
    all.current?.querySelector<HTMLElement>(".rply-play")?.focus({ preventScroll: true });
    // A terminal too large to show whole: the row being written stays in sight, and the person can scroll while it is paused.
    const follow = () => {
      if (stage.scrollHeight <= stage.clientHeight + 1) return;
      const row = host.offsetHeight / term.rows, y = host.offsetTop + term.buffer.active.cursorY * row;
      if (y < stage.scrollTop) stage.scrollTop = Math.max(0, y - row);
      else if (y + row * 2 > stage.scrollTop + stage.clientHeight) stage.scrollTop = y + row * 2 - stage.clientHeight;
    };
    const drawn = term.onWriteParsed(follow);
    const sized = term.onResize(fitIn), ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fitIn);
    ro?.observe(stage);
    let shown = 0, was = "", still: HTMLElement | null = null;
    const p = new Player(term, cast.events, cast, line, {
      // Told every frame; drawn a few times a second, and at once when something other than the time has changed.
      changed: () => { const now = performance.now(), key = `${p?.playing}`; if (p?.playing && key === was && now - shown < 90) return; was = key; shown = now; tick((n) => n + 1); },
      hold: (on) => {
        still?.remove(); still = null;
        const old = on ? host.querySelector(".xterm-screen")?.parentElement : null;
        if (!old) return;
        still = old.cloneNode(true) as HTMLElement;
        still.classList.add("rply-still"); still.setAttribute("aria-hidden", "true");
        host.appendChild(still);
      },
    });
    p.speed = chosen.speed;
    player.current = p;
    tick((n) => n + 1);
    if (!reduced()) p.play();
    return () => { p.dispose(); player.current = null; sized.dispose(); drawn.dispose(); ro?.disconnect(); term.dispose(); };
  }, [cast, colors]);
  useEffect(() => { player.current?.setLine(line); }, [line]);

  const p = player.current, at = p?.at ?? 0, playing = p?.playing ?? false, ended = !!p?.ended && !playing;
  const current = p ? commandAt(line, p.done) : -1, commands = line.commands;
  useEffect(() => { if (ended && at > 0) setSaid("The recording has ended"); }, [ended]);
  useEffect(() => { all.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [current]);
  const nameOf = (i: number) => commands[i]?.name || `Command ${i + 1}`;
  const seek = (to: number) => { setSaid(""); p?.seek(to); };
  const jump = (dir: 1 | -1) => {
    const c = p && nextCommand(line, p.done, p.at, dir);
    if (!p || !c) { if (dir === -1) seek(0); return; }
    p.seekTo(c); setSaid(`${nameOf(commands.indexOf(c))}, at ${spoken(c.at)}`);
  };
  const jumpNow = useRef(jump); jumpNow.current = jump;

  // The keys work anywhere in the dialog, but not where a control has them for itself.
  useEffect(() => {
    const dialog = box.current?.closest<HTMLElement>("[role=dialog]");
    if (!dialog) return;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, p = player.current;
      if (!p || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const slider = el.matches("input[type=range]");
      if (e.key === " " && (slider || !el.closest("button, input, a, label"))) p.toggle();
      else if (el.closest("[role=radiogroup], [role=tablist]")) return;
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const dir = e.key === "ArrowRight" ? 1 : -1; if (e.shiftKey) jumpNow.current(dir); else p.seek(p.at + dir * STEP); }
      else if (slider && e.key === "ArrowUp") p.seek(p.at + STEP);
      else if (slider && e.key === "ArrowDown") p.seek(p.at - STEP);
      else if (slider && (e.key === "PageUp" || e.key === "PageDown")) jumpNow.current(e.key === "PageUp" ? 1 : -1);
      else if (e.key === "Home" && (slider || el === dialog)) p.seek(0);
      else if (e.key === "End" && (slider || el === dialog)) p.seek(p.length);
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    dialog.addEventListener("keydown", key);
    return () => dialog.removeEventListener("keydown", key);
  }, []);

  return (
    <div class="rply-all" ref={all} data-list={commands.length ? "" : undefined}>
      <div class="rply-main">
        <div class="rply-stage" ref={box} style={{ background: colors.background }}>
          <section class="rply-term" ref={view} aria-label={`What the terminal showed in ${name}`} />
        </div>
        <div class="rply-time">
          <span aria-hidden="true">{clock(at)}</span>
          <input class="mini-range" type="range" min={0} max={Math.max(line.length, 0.1)} step="any" value={at} aria-label="Position in the recording" aria-valuetext={`${spoken(at)} of ${spoken(line.length)}`} aria-keyshortcuts="Space ArrowLeft ArrowRight"
            style={{ "--p": `${line.length > 0 ? (at / line.length) * 100 : 0}%` } as JSX.CSSProperties} onInput={(e) => seek(Number(e.currentTarget.value))} />
          <span aria-hidden="true">{clock(line.length)}</span>
        </div>
        <div class="rply-keys">
          <div class="rply-go">
            {commands.length > 0 && <IconButton icon="left" label="Command before" shortcut="Shift+←" onClick={() => jump(-1)} />}
            <Button kind="primary" icon={playing ? "pause" : "play"} class="rply-play" onClick={() => { setSaid(""); p?.toggle(); }}>{playing ? "Pause" : ended ? "Play again" : "Play"}</Button>
            {commands.length > 0 && <IconButton icon="right" label="Next command" shortcut="Shift+→" disabled={!p || !nextCommand(line, p.done, at, 1)} onClick={() => jump(1)} />}
            <IconButton icon="refresh" label="Start again" onClick={() => { setSaid(""); p?.restart(); }} />
          </div>
          <Segmented kind="choice" label="Speed" value={String(p?.speed ?? chosen.speed)} items={SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }))} onChange={(v) => { chosen = { ...chosen, speed: Number(v) }; if (p) p.speed = Number(v); tick((n) => n + 1); }} />
          {waits && <Checkbox size="sm" checked={skip} onChange={(on) => { chosen = { ...chosen, skip: on }; setSkip(on); }} label="Skip long waits" />}
        </div>
        <span class="sr-only" role="status">{said}</span>
      </div>
      {commands.length > 0 && (
        <section class="rply-cmds" aria-label="Commands in this recording">
          <h3>Commands</h3>
          <ol>
            {commands.map((c, i) => (
              <li key={c.index}><button type="button" aria-current={i === current ? "true" : undefined} aria-label={`${nameOf(i)}, at ${spoken(c.at)}`} title={c.name || undefined} onClick={() => { p?.seekTo(c); setSaid(""); }}>
                <span>{clock(c.at)}</span><code data-plain={c.name ? undefined : ""}>{nameOf(i)}</code>
              </button></li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
const reduced = (): boolean => { const m = document.documentElement.dataset.motion; return m === "reduced" || (m !== "full" && !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches); };
