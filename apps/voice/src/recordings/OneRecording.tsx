// One recording: listen, and read along. The word being said is lit and the text follows it, until the person scrolls away to read. A press
// on a word plays from there; words that are selected can be highlighted, copied, or sent to Notes or Board with the way back to them.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Dialog, Icon, IconButton, LinkButton, mayWriteHere, MenuItem, MenuSep, Popover, reducedMotion, SearchField, Segmented, Select, Spinner, TextArea } from "@mini/kit";
import { fromBase64 } from "../platform/wav";
import { copyWords } from "../core/liveBits";
import { sendTo } from "../ui/sendTo";
import { keepAs } from "../ui/WriteDown";
import { decodeWith, fileName, md, soundExt, soundFile, TEXT_TYPES, textFile, type TextKind } from "./exports";
import type { Library } from "./library";
import { addMore, clock, COLOR_NAMES, COLORS, type Color, lasts, type Mark, MARKS_MAX, nameOf, newId, NOTE_MAX, type Recording, textState } from "./model";
import { backTo, type Passage, passageTo } from "./passage";
import { Player, type Sound } from "./player";
import { openModels, type Open } from "./Recordings";
import { hitsIn } from "./search";
import { textOf, type Transcript, transcriptOf, wordAt, wordsIn } from "./timing";
import type { Recordings } from "./useRecordings";
import { SeekWave } from "./Wave";
import { paint, Words } from "./Words";

const RATES = ["0.75", "1", "1.25", "1.5", "1.75", "2", "2.5"] as const;
type Rate = (typeof RATES)[number];
const SKIP = 15_000;
/** The speed of the last recording that was listened to, for the next one. */
let lastRate: Rate = "1", lastColor: Color = "yellow";
const inField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || !!t.closest("input, textarea, select, [role=dialog], [role=menu], [role=listbox], [role=tablist]"));
const save = (name: string, blob: Blob) => {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/** What the bar over some words is about: words just selected, or a highlight. */
interface Picked { from: number; to: number; mark: Mark | null; x: number; y: number; under: boolean }

export function OneRecording({ r, t: read, rec, library, sentTo, open, onBack, onMore, onRename, onRemove }: { r: Recording; t: Transcript | undefined; rec: Recordings; library: Library; sentTo: string | null; open: Open; onBack: () => void; onMore: () => void; onRename: () => void; onRemove: () => void }) {
  const t = useMemo(() => read ?? transcriptOf(r.parts, () => null), [read]);
  const player = useMemo(() => new Player(r.parts, {
    make: () => new Audio() as unknown as Sound,
    url: async (n) => URL.createObjectURL(new Blob([fromBase64(await library.sound(r.id, n)) as BlobPart], { type: r.parts[n]?.mime.split(";")[0] })),
    free: (u) => URL.revokeObjectURL(u),
  }), [r.id, r.parts.length]);
  const [state, setState] = useState(player.state), [rate, setRate] = useState<Rate>(lastRate);
  const [query, setQuery] = useState(open.query ?? ""), [finding, setFinding] = useState(!!open.query), [hitAt, setHitAt] = useState(0);
  const [picked, setPicked] = useState<Picked | null>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [exporting, setExporting] = useState(false);
  const [following, setFollowing] = useState(true), [side, setSide] = useState<"words" | "marks">("words"), [said, setSaid] = useState<{ text: string; undo?: () => void } | null>(null);
  const root = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null), line = useRef<HTMLDivElement>(null), time = useRef<HTMLSpanElement>(null);
  const lit = useRef({ w: -1, s: -1 }), follow = useRef(true), wordsNow = useRef(t);
  wordsNow.current = t;
  follow.current = following;

  // ---------------------------------------------------------------- where it is
  /** Bring what is said into the middle of the text, when it is not there already. */
  const bring = useCallback((el: Element | null | undefined, always = false) => {
    const box = scroller.current;
    if (!box || !el) return;
    const b = box.getBoundingClientRect(), e = el.getBoundingClientRect();
    if (!always && e.top > b.top + b.height * 0.12 && e.bottom < b.top + b.height * 0.7) return;
    box.scrollTo?.({ top: box.scrollTop + e.top - b.top - b.height * 0.32, behavior: reducedMotion() ? "auto" : "smooth" });
  }, []);
  const show = useCallback((force = false) => {
    const at = player.at, box = scroller.current;
    line.current?.style.setProperty("--at", String(player.length ? at / player.length : 0));
    if (time.current) time.current.textContent = clock(at);
    if (!box) return;
    const { words, sentences } = wordsNow.current, began = player.state.playing || at > 0;
    const w = began ? wordAt(words, at) : -1;
    if (force) lit.current = { w: -2, s: -2 };
    if (w === lit.current.w) return;
    for (const el of box.querySelectorAll("[data-now]")) el.removeAttribute("data-now");
    const s = w < 0 ? -1 : sentences.findIndex((x) => w >= x.from && w < x.to);
    box.querySelector(`[data-w="${w}"]`)?.setAttribute("data-now", "");
    const sentence = box.querySelector(`[data-s="${s}"]`);
    sentence?.setAttribute("data-now", "");
    if (s !== lit.current.s && follow.current && began) bring(sentence);
    lit.current = { w, s };
    line.current?.querySelector("[role=slider]")?.setAttribute("aria-valuenow", String(Math.round(at / 1000)));
  }, [player]);
  useEffect(() => {
    player.setRate(Number(rate));
    const off = player.subscribe(() => { setState(player.state); show(); });
    return () => { off(); player.close(); };
  }, [player]);
  useEffect(() => {
    if (!state.playing) { show(); return; }
    let frame = 0;
    const tick = () => { show(); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state.playing, player]);
  const seek = useCallback((ms: number, play?: boolean) => { setFollowing(true); follow.current = true; player.seek(ms, play); show(true); }, [player]);
  // Opened at a moment: it stands there, ready to play.
  useEffect(() => { if (open.at !== undefined) requestAnimationFrame(() => { seek(open.at ?? 0); bring(scroller.current?.querySelector("[data-w][data-now]"), true); }); }, [player, open]);
  // It must not talk over Mini, nor over the person who records the next one.
  useEffect(() => { if (rec.now.phase === "recording") player.pause(); }, [rec.now.phase]);

  // ---------------------------------------------------------------- looking for words in it
  const hits = useMemo(() => hitsIn(t.words, finding ? query : ""), [t, query, finding]);
  useEffect(() => { setHitAt(Math.max(0, open.at === undefined ? 0 : hits.findIndex((h) => h.at >= (open.at ?? 0)))); }, [query, finding]);
  const goHit = (by: number) => {
    if (!hits.length) return;
    const n = (hitAt + by + hits.length) % hits.length, h = hits[n];
    setHitAt(n);
    if (h) { seek(h.at); bring(scroller.current?.querySelector(`[data-w="${h.from}"]`), true); }
  };
  const painted = useMemo(() => paint(t, r.marks, hits, hitAt), [t, r.marks, hits, hitAt]);
  useEffect(() => { show(true); }, [painted]);

  // ---------------------------------------------------------------- highlights
  const tell = (text: string, undo?: () => void) => setSaid({ text, ...(undo ? { undo } : {}) });
  useEffect(() => { if (!said) return; const x = setTimeout(() => setSaid(null), said.undo ? 12_000 : 5000); return () => clearTimeout(x); }, [said]);
  const setMarks = (fn: (m: Mark[]) => Mark[]) => rec.change(r, (m) => ({ ...m, marks: fn(m.marks) }));
  const wordsPassage = (from: number, to: number): Passage => ({ text: textOf(t.words, from, to), start: t.words[from]?.start ?? 0, end: t.words[to - 1]?.end ?? 0, note: "" });
  const highlight = async (from: number, to: number, color: Color): Promise<Mark | null> => {
    const p = wordsPassage(from, to);
    if (!p.text) return null;
    if (r.marks.length >= MARKS_MAX) { mini.ui.toastError("This recording has as many highlights as it can hold."); return null; }
    lastColor = color;
    const mark: Mark = { id: newId(Date.now()), start: p.start, end: p.end, color, note: "", text: p.text.slice(0, 2000) };
    if (!(await setMarks((m) => [...m, mark]))) return null;
    getSelection()?.removeAllRanges();
    return mark;
  };
  const removeMark = async (m: Mark) => { setPicked(null); if (await setMarks((x) => x.filter((y) => y.id !== m.id))) tell("Highlight removed.", () => { setSaid(null); void setMarks((x) => [...x.filter((y) => y.id !== m.id), m]); }); };
  /** H: the sentence that is being said, or the last one that was. For the keyboard, and for a hand that would not catch it in time. */
  const markNow = async () => {
    const w = Math.max(0, wordAt(t.words, player.at)), s = t.sentences.find((x) => w >= x.from && w < x.to);
    if (!s) return;
    const there = r.marks.find((m) => m.start === (t.words[s.from]?.start ?? -1) && m.end === t.words[s.to - 1]?.end);
    if (there) { tell("That sentence is highlighted already."); return; }
    const m = await highlight(s.from, s.to, lastColor);
    if (m) tell("Highlighted the sentence.", () => { setSaid(null); void setMarks((x) => x.filter((y) => y.id !== m.id)); });
  };

  const placeOver = (rect: DOMRect): Pick<Picked, "x" | "y" | "under"> => {
    const b = root.current?.getBoundingClientRect(), under = rect.top - (b?.top ?? 0) < 110;
    return { x: rect.left + rect.width / 2 - (b?.left ?? 0), y: (under ? rect.bottom + 8 : rect.top - 8) - (b?.top ?? 0), under };
  };
  const fromSelection = () => {
    const sel = getSelection(), box = scroller.current;
    if (!sel || sel.isCollapsed || !sel.rangeCount || !box?.contains(sel.anchorNode) || !box.contains(sel.focusNode)) return false;
    const range = sel.getRangeAt(0), all = [...box.querySelectorAll<HTMLElement>("[data-w]")];
    // The first and the last word the selection touches; one it only stops in front of is not meant.
    const at = (el: HTMLElement) => { const c = document.createRange(); c.selectNodeContents(el); return range.compareBoundaryPoints(Range.END_TO_START, c) < 0 && range.compareBoundaryPoints(Range.START_TO_END, c) > 0; };
    const inIt = all.filter(at), first = inIt[0], last = inIt[inIt.length - 1];
    if (!first || !last) return false;
    setPicked({ from: Number(first.dataset.w), to: Number(last.dataset.w) + 1, mark: null, ...placeOver(range.getBoundingClientRect()) });
    return true;
  };
  const onUp = (e: MouseEvent) => {
    const el = e.target as HTMLElement;
    if (e.button || el.closest("button")) return;
    if (fromSelection()) return;
    const w = el.closest<HTMLElement>("[data-w]"), m = el.closest<HTMLElement>("[data-m]");
    setPicked(null);
    if (!w) return;
    const ms = t.words[Number(w.dataset.w)]?.start ?? 0;
    seek(ms);
    const mark = m && r.marks.find((x) => x.id === m.dataset.m), of = mark && wordsIn(t.words, mark.start, mark.end);
    if (mark && of) setPicked({ from: of[0], to: of[1], mark, ...placeOver(w.getBoundingClientRect()) });
  };
  // Words selected with the keyboard (Shift and the arrows, where the browser has them) get the same bar.
  const onKeyUp = (e: KeyboardEvent) => { if (e.shiftKey || e.key === "Shift") fromSelection(); };
  const openMark = (m: Mark) => {
    setSide("words");
    seek(m.start);
    const of = wordsIn(t.words, m.start, m.end);
    if (of) requestAnimationFrame(() => bring(scroller.current?.querySelector(`[data-w="${of[0]}"]`), true));
  };

  const send = async (to: "note" | "task", p: Passage) => {
    const q = passageTo(to, p, r), went = await keepAs(to, p.text, Date.now(), () => q);
    if (went.ok) { setPicked(null); getSelection()?.removeAllRanges(); }
    if (went.ok || went.said) tell(went.ok ? (to === "note" ? "Sent to Notes." : "Put on your Board as a task.") : went.said);
  };

  // ---------------------------------------------------------------- the keyboard
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || exporting || menu || document.querySelector("[role=dialog][aria-modal=true]")) return;
    if (e.key === "Escape") {
      if (picked) { e.preventDefault(); setPicked(null); getSelection()?.removeAllRanges(); }
      else if (finding) { e.preventDefault(); setFinding(false); setQuery(""); scroller.current?.focus({ preventScroll: true }); }
      else if (!inField(e.target)) { e.preventDefault(); onBack(); }
      return;
    }
    if (inField(e.target)) return;
    const button = e.target instanceof HTMLElement && !!e.target.closest("button, a");
    if (e.key === " " && !button) { e.preventDefault(); player.toggle(); }
    else if (e.key === "ArrowLeft" && !e.shiftKey) { e.preventDefault(); seek(player.at - 5000); }
    else if (e.key === "ArrowRight" && !e.shiftKey) { e.preventDefault(); seek(player.at + 5000); }
    else if (e.key.toLowerCase() === "h" && !e.repeat) { e.preventDefault(); void markNow(); }
    else if (e.key === "/") { e.preventDefault(); setFinding(true); }
  };
  useEffect(() => { const on = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on); }, []);
  useEffect(() => { if (finding && !open.query) root.current?.querySelector<HTMLInputElement>(".rc-find input")?.focus(); }, [finding]);

  const away = () => { if (following && state.playing) setFollowing(false); setPicked(null); };
  const text = textState(r), writing = rec.now.writing.includes(r.id), done = r.parts.filter((p) => p.text === "done").length, setup = sentTo === null, add = addMore(r, rec.now.phase !== "off", Date.now());
  const marks = [...r.marks].sort((a, b) => a.start - b.start);
  const highlights = <Highlights marks={marks} onOpen={openMark} onRemove={(m) => void removeMark(m)} onNote={(m, note) => void setMarks((x) => x.map((y) => (y.id === m.id ? { ...y, note } : y)))} onSend={(to, m) => void send(to, m)} />;
  return (
    <div ref={root} class="rc-one" data-side={side}>
      <header class="rc-top-bar">
        <IconButton icon="left" label="Back to recordings" onClick={onBack} />
        <div class="grow"><h2 class="title ell" dir="auto">{nameOf(r)}</h2><p class="sub num ell">{r.title ? `${new Date(r.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · ` : ""}{lasts(r.ms)}{t.words.length ? ` · ${t.words.length.toLocaleString()} words` : ""}</p></div>
        {t.words.length > 0 && <IconButton icon="search" label="Search in this recording" shortcut="/" pressed={finding} onClick={() => { setFinding(!finding); if (finding) setQuery(""); }} />}
        <Button size="sm" icon="download" onClick={() => setExporting(true)}>Export</Button>
        <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: b.right - 220, y: b.bottom + 4 }); }} />
      </header>
      {menu && <Popover x={menu.x} y={menu.y} width={220} label="More" onClose={() => setMenu(null)}>
        {add && <MenuItem icon="mic" disabled={!!add.why} sub={add.why || undefined} onClick={() => { setMenu(null); onMore(); }}>Record more</MenuItem>}
        <MenuItem icon="edit" onClick={() => { setMenu(null); onRename(); }}>Rename…</MenuItem>
        {t.words.length > 0 && <MenuItem icon="copy" onClick={() => { setMenu(null); void copyWords(textOf(t.words)).then((ok) => tell(ok ? "Copied the transcript." : "It could not be copied.")); }}>Copy the transcript</MenuItem>}
        {t.words.length > 0 && <MenuItem icon="send" onClick={() => { setMenu(null); void sendTo(nameOf(r), md(r, t), backTo(r.id, 0)); }}>Send the transcript to…</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" danger onClick={() => { setMenu(null); onRemove(); }}>Delete</MenuItem>
      </Popover>}
      {finding && <div class="rc-find"><SearchField label="Search in this recording" value={query} onInput={setQuery} onEnter={() => goHit(1)} />
        <span class="sub num" role="status">{query.trim() ? (hits.length ? `${hitAt + 1} of ${hits.length}` : "Not said") : ""}</span>
        <IconButton icon="up" label="Previous" disabled={!hits.length} onClick={() => goHit(-1)} /><IconButton icon="down" label="Next" disabled={!hits.length} onClick={() => goHit(1)} />
      </div>}
      {marks.length > 0 && <div class="rc-side-tabs"><Segmented<"words" | "marks"> label="What to show" value={side} onChange={setSide} items={[{ value: "words", label: "Transcript" }, { value: "marks", label: `Highlights ${marks.length}` }]} /></div>}
      {(text !== "written" || r.cut) && <div class="rc-notes">
        {writing ? <div class="note" role="status"><Spinner size={14} /><span>Writing it down, {done} of {r.parts.length} parts done. You can listen meanwhile.</span></div>
          : text !== "written" ? <Banner tone={text === "failed" ? "warn" : "info"} role="status" action={<span class="btns">{setup && <Button size="sm" onClick={openModels}>Open Models</Button>}<Button size="sm" onClick={() => void rec.ask("write", r.id)}>{text === "failed" ? "Try again" : "Write it down"}</Button></span>}>
              {text === "failed" ? `${(r.problem || "Some of it could not be written down.").replace(/[^.?!…]$/, "$&.")} The recording is safe.` : done ? `${done} of ${r.parts.length} parts are written down.` : `It is not written down yet.${sentTo ? ` Its sound goes to ${sentTo} for that.` : ""}`}
            </Banner>
          : <Banner role="status" action={add && <Button size="sm" icon="mic" disabled={!!add.why} onClick={onMore}>Record more</Button>}>Mini closed while this was being recorded, so the last seconds may be missing.</Banner>}
      </div>}
      <div class="rc-body">
        <div class="rc-words-wrap">
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long text scrolls, so the keyboard has to reach it */}
          <section ref={scroller} class="rc-words" tabIndex={0} aria-label="Transcript" onMouseUp={onUp} onKeyUp={onKeyUp} onWheel={away} onTouchMove={away}
            onKeyDown={(e) => { if (["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) away(); }}>
            {t.words.length ? <Words t={t} painted={painted} onPlay={(ms) => seek(ms, true)} /> : <p class="sub rc-none">{text === "written" ? "Nobody speaks in this recording." : "The words show here once it is written down."}</p>}
            {t.words.length > 0 && !t.exact && <p class="sub rc-foot">Your speech service does not say when each word was said, so the lit word can be a little early or late.</p>}
          </section>
          {!following && <Button size="sm" icon="down" class="rc-follow" onClick={() => { setFollowing(true); bring(scroller.current?.querySelector("[data-s][data-now]"), true); }}>Follow along</Button>}
        </div>
        {marks.length > 0 && <aside class="rc-aside" aria-label="Highlights">{highlights}</aside>}
      </div>
      {picked && <PassageBar key={picked.mark?.id ?? `${picked.from}-${picked.to}`} at={picked} mark={picked.mark && (r.marks.find((m) => m.id === picked.mark?.id) ?? picked.mark)}
        onColor={(c) => { const { mark } = picked; if (mark) { lastColor = c; void setMarks((x) => x.map((y) => (y.id === mark.id ? { ...y, color: c } : y))); } else void highlight(picked.from, picked.to, c).then((m) => { if (m) setPicked({ ...picked, mark: m }); }); }}
        onNote={(note) => { const { mark } = picked; if (mark) void setMarks((x) => x.map((y) => (y.id === mark.id ? { ...y, note } : y))); }}
        onCopy={() => void copyWords(textOf(t.words, picked.from, picked.to)).then((ok) => { tell(ok ? "Copied." : "It could not be copied."); setPicked(null); })}
        onSend={(to) => void send(to, { ...wordsPassage(picked.from, picked.to), note: r.marks.find((m) => m.id === picked.mark?.id)?.note ?? "" })}
        onRemove={() => { if (picked.mark) void removeMark(picked.mark); }} onClose={() => setPicked(null)} />}
      <footer class="rc-player">
        <p class="sub rc-said" role="status">{state.problem || said?.text}{!state.problem && said?.undo && <> <LinkButton size="inline" onClick={said.undo}>Undo</LinkButton></>}</p>
        <SeekWave r={r} marks={marks} hits={hits.map((h) => h.at)} at={() => player.at} line={line} onSeek={(ms) => seek(ms)} />
        <div class="rc-ctl">
          <span class="rc-clock num"><span ref={time}>{clock(player.at)}</span><span class="faint"> / {clock(r.ms)}</span></span>
          <div class="rc-mid">
            <button type="button" class="rc-skip" aria-label="Back 15 seconds" title="Back 15 seconds" onClick={() => seek(player.at - SKIP)}><Icon name="undo" size={18} /><span aria-hidden="true">15</span></button>
            <button type="button" class="rc-play" aria-label={state.playing ? "Pause" : "Play"} title={state.playing ? "Pause (Space)" : "Play (Space)"} aria-keyshortcuts="Space" onClick={() => player.toggle()}>{state.loading ? <Spinner size={18} color="currentColor" /> : <Icon name={state.playing ? "pause" : "play"} size={20} />}</button>
            <button type="button" class="rc-skip rc-fwd" aria-label="Forward 15 seconds" title="Forward 15 seconds" onClick={() => seek(player.at + SKIP)}><Icon name="undo" size={18} /><span aria-hidden="true">15</span></button>
          </div>
          <div class="rc-end">
            {t.words.length > 0 && <IconButton icon="edit" label="Highlight this sentence" shortcut="H" onClick={() => void markNow()} />}
            <Select<Rate> ariaLabel="Speed" value={rate} options={RATES.map((x) => ({ value: x, label: `${x}×` }))} onChange={(x) => { lastRate = x; setRate(x); player.setRate(Number(x)); }} width={74} />
          </div>
        </div>
      </footer>
      {exporting && <Export r={r} t={t} library={library} onClose={(x) => { setExporting(false); if (x) tell(x); }} />}
    </div>
  );
}

const Dots = ({ value, onPick }: { value: Color | null; onPick: (c: Color) => void }) => <fieldset class="rc-dots" aria-label={value ? "Colour" : "Highlight"}>{COLORS.map((c) => <button type="button" key={c} data-c={c} aria-label={value ? COLOR_NAMES[c] : `Highlight in ${COLOR_NAMES[c].toLowerCase()}`} title={COLOR_NAMES[c]} aria-pressed={value ? value === c : undefined} onClick={() => onPick(c)}>{value === c && <Icon name="check" size={12} />}</button>)}</fieldset>;

function PassageBar({ at, mark, onColor, onNote, onCopy, onSend, onRemove, onClose }: { at: Picked; mark: Mark | null; onColor: (c: Color) => void; onNote: (note: string) => void; onCopy: () => void; onSend: (to: "note" | "task") => void; onRemove: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), [left, setLeft] = useState(at.x), [note, setNote] = useState(mark?.note ?? "");
  // A note is kept however the bar goes away: Enter, Escape, a press beside it, or the text scrolling on.
  const typed = useRef({ note, was: mark?.note ?? "", onNote });
  typed.current = { note, was: mark?.note ?? "", onNote };
  useEffect(() => () => { const n = typed.current; if (n.note.trim() !== n.was) n.onNote(n.note); }, []);
  useEffect(() => {
    // Inside the page on both sides, whatever was selected.
    const w = box.current?.offsetWidth ?? 0, room = box.current?.parentElement?.clientWidth ?? 0;
    setLeft(Math.max(w / 2 + 8, Math.min(room - w / 2 - 8, at.x)));
  }, [at.x, !!mark]);
  return (
    <div ref={box} class="rc-pass mini-settle-sm" data-under={at.under ? "" : undefined} style={{ left, top: at.y }} role="group" aria-label={mark ? "This highlight" : "The selected words"} onMouseDown={(e) => { if (!(e.target as HTMLElement).closest("input, textarea")) e.preventDefault(); }}>
      <div class="rc-pass-row">
        <Dots value={mark?.color ?? null} onPick={onColor} />
        <i class="rc-bar" aria-hidden="true" />
        <Button size="sm" kind="ghost" icon="note" label="Send to Notes" onClick={() => onSend("note")}>Notes</Button>
        {mayWriteHere(mini) && <Button size="sm" kind="ghost" icon="check" label="Put on the Board" onClick={() => onSend("task")}>Board</Button>}
        <IconButton icon="copy" label="Copy" onClick={onCopy} />
        {mark && <IconButton icon="trash" label="Remove highlight" onClick={onRemove} />}
      </div>
      {mark && <input class="inp" aria-label="Note on this highlight" placeholder="Add a note" maxLength={NOTE_MAX} value={note} onInput={(e) => setNote(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); onClose(); } }} />}
    </div>
  );
}

function Highlights({ marks, onOpen, onRemove, onNote, onSend }: { marks: Mark[]; onOpen: (m: Mark) => void; onRemove: (m: Mark) => void; onNote: (m: Mark, note: string) => void; onSend: (to: "note" | "task", m: Mark) => void }) {
  const [editing, setEditing] = useState<{ id: string; note: string } | null>(null), [menu, setMenu] = useState<{ m: Mark; x: number; y: number } | null>(null);
  const act = (fn: () => void) => () => { setMenu(null); fn(); };
  return (
    <>
      <h3 class="cap rc-aside-h">Highlights</h3>
      <ul class="rc-marks">{marks.map((m) => (
        <li key={m.id} data-c={m.color}>
          <button type="button" class="rc-mark" onClick={() => onOpen(m)}><span class="rc-at num">{clock(m.start)}</span><span class="rc-mark-t" dir="auto">{m.text}</span>{m.note && editing?.id !== m.id && <span class="rc-mark-n" dir="auto">{m.note}</span>}</button>
          <IconButton icon="more" label={`More for the highlight at ${clock(m.start)}`} haspopup="menu" onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ m, x: b.right - 200, y: b.bottom + 4 }); }} />
          {editing?.id === m.id && <form class="rc-mark-edit" onSubmit={(e) => { e.preventDefault(); onNote(m, editing.note); setEditing(null); }}>
            <TextArea ariaLabel="Note on this highlight" rows={2} maxLength={NOTE_MAX} value={editing.note} onInput={(note) => setEditing({ id: m.id, note })} />
            <div class="btns"><Button size="sm" kind="primary" type="submit">Save</Button><Button size="sm" onClick={() => setEditing(null)}>Cancel</Button></div>
          </form>}
        </li>
      ))}</ul>
      {menu && <Popover x={menu.x} y={menu.y} width={200} label="Highlight" onClose={() => setMenu(null)}>
        <MenuItem icon="edit" onClick={act(() => setEditing({ id: menu.m.id, note: menu.m.note }))}>{menu.m.note ? "Change the note" : "Add a note"}</MenuItem>
        <MenuItem icon="note" onClick={act(() => onSend("note", menu.m))}>Send to Notes</MenuItem>
        {mayWriteHere(mini) && <MenuItem icon="check" onClick={act(() => onSend("task", menu.m))}>Put on the Board</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" danger onClick={act(() => onRemove(menu.m))}>Remove highlight</MenuItem>
      </Popover>}
    </>
  );
}

const KINDS: { kind: TextKind; title: string; sub: string }[] = [
  { kind: "txt", title: "Text", sub: "The words, with the time of each paragraph" },
  { kind: "md", title: "Markdown", sub: "Your highlights first, then the words" },
  { kind: "srt", title: "Subtitles (SRT)", sub: "For most video players and editors" },
  { kind: "vtt", title: "Subtitles (VTT)", sub: "For video on web pages" },
];
function Export({ r, t, library, onClose }: { r: Recording; t: Transcript; library: Library; onClose: (said?: string) => void }) {
  const [step, setStep] = useState(-1), [problem, setProblem] = useState(""), live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const name = nameOf(r), one = r.parts.length === 1, written = textState(r) === "written";
  const sound = async () => {
    if (step >= 0) return;
    setStep(0); setProblem("");
    try {
      const f = await soundFile(r.parts, (n) => { if (!live.current) throw new Error("closed"); return library.sound(r.id, n); }, decodeWith(window), (n) => { if (live.current) setStep(n); });
      if (!live.current) return;
      save(fileName(name, f.ext), f.blob);
      onClose(`Saving “${fileName(name, f.ext)}” to your downloads.`);
    } catch (e) { if (live.current) { setStep(-1); setProblem(e instanceof Error ? e.message : "The sound could not be saved."); } }
  };
  const words = (k: TextKind) => { save(fileName(name, k), new Blob([textFile(k, r, t)], { type: `${TEXT_TYPES[k]};charset=utf-8` })); onClose(`Saving “${fileName(name, k)}” to your downloads.`); };
  return (
    <Dialog title="Export recording" width={420} onClose={() => onClose()} footer={<Button onClick={() => onClose()}>{step >= 0 ? "Stop" : "Cancel"}</Button>}>
      <div class="rc-export">
        <button type="button" class="rc-kind" disabled={step >= 0} onClick={() => void sound()}><Icon name="speaker" size={18} /><span class="grow"><b>Sound</b><span class="sub">{step >= 0 ? `Putting it together, ${step} of ${r.parts.length}` : one ? `As it was recorded (${soundExt(r.parts[0]?.mime ?? "").toUpperCase()})` : `A WAV file, about ${Math.max(1, Math.round((r.ms * 32) / 1024 / 1024))} MB`}</span></span>{step >= 0 ? <Spinner size={14} /> : <Icon name="download" size={14} />}</button>
        {t.words.length > 0 && KINDS.map((k) => <button type="button" class="rc-kind" key={k.kind} disabled={step >= 0} onClick={() => words(k.kind)}><Icon name={k.kind === "srt" || k.kind === "vtt" ? "list" : "doc"} size={18} /><span class="grow"><b>{k.title}</b><span class="sub">{k.sub}</span></span><Icon name="download" size={14} /></button>)}
        {!t.words.length && <p class="sub">The words can be exported once it is written down.</p>}
        {t.words.length > 0 && !written && <p class="sub">Part of it is not written down yet, so the words have gaps.</p>}
        {problem && <Banner tone="warn" role="alert">{problem}</Banner>}
      </div>
    </Dialog>
  );
}
