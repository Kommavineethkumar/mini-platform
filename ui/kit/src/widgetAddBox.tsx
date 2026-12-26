// A widget's one-line box (`WidgetData.add`). What is typed is sent as it is, but for two everyday things it understands by itself:
// a day in the words, or a time or a length, where the widget has a place for one (`add.day`, `add.when`, `add.minutes`), and a list pasted into a box that adds. Both are shown before
// anything is sent. Text dropped on the widget fills the box and waits there: it may come from anyone.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./components";
import { focusFree } from "./focusPlace";
import type { WgAction, WgActions, WgAdd } from "./widgets";
import { afterColon, plainWhen, typedLength, typedWhen } from "./widgetWhen";
import { BOX_MAX, dayLabel, dayWords, droppedText, fewOf, linesOf, MANY_MAX, notAdded, oneLine, takesDrop, typedDay } from "./widgetTyped";

/** How long the box waits for the action before it lets go of the words, and how long it says so. */
export const ADD_WAIT_MS = 2000, ADD_SAID_MS = 6000;
/** How long after a line went a new list still counts as what it brought. */
const SHOW_NEXT_MS = 4000;
/** Nothing has been dragged over the widget for this long: the drag ended somewhere else. */
const DRAG_GONE_MS = 700;

interface Read { key: string; title: string; label: string; /** After the line, in a list of several. */ more: string; /** After what the box says it did. */ after: string; input: Record<string, unknown>; guess?: boolean }
/** Several lines that wait for a yes. `plain`: their days stay in the words. */
interface Many { lines: string[]; plain?: boolean }
interface Kept { text: string; off: string; ask: Many | null; note: string; lost: string | null }
const NOTHING: Kept = { text: "", off: "", ask: null, note: "", lost: null };

/**
 * A card that gets its first row is drawn another way, with a new box in it. The box that leaves hands over what is in it, and the
 * keyboard, to the one that takes its place in the same card, in the same moment. `flight`: words that were sent and are not answered
 * yet, with what is left of them once they are. They are not handed over as words still to send: a second Enter would add them twice.
 */
let handed: (Kept & { key: string; host: Element; focus: boolean; flight: Promise<Kept> | null }) | null = null;
/** The widget the box is in. */
const hostOf = (el: Element | null): HTMLElement | null => el?.closest<HTMLElement>(".wg, [data-widget]") ?? el?.closest<HTMLElement>(".wv") ?? null;

/**
 * One line to type into: Enter (or the button that appears with the words) sends it, and the box is empty and ready for the next. An
 * action that takes longer than a moment goes on by itself: the box says so and is free again. When such a one fails, whoever runs it
 * says why, and the words come back, to the box or beside it. `rest`: "+1 more", the rows the card had no room for: at the box's end
 * until the person types there.
 */
export function AddBox({ add, act, rest }: { add: WgAdd; act?: WgActions; rest?: string }) {
  const [text, setText] = useState(() => act?.typed?.read() ?? "");
  useEffect(() => { act?.typed?.write(text); }, [text]);
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  const [lost, setLost] = useState<string | null>(null);
  /** The day the person took off: the words then go as they are typed, until they name another or the box is empty. */
  const [off, setOff] = useState("");
  const [ask, setAsk] = useState<Many | null>(null);
  const [note, setNote] = useState("");
  const [over, setOver] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const said = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wants = useRef(false);
  const flight = useRef<Promise<Kept> | null>(null);
  const sentAt = useRef(0);
  const now = useRef<Kept & { busy: boolean }>({ text, off, ask, note, lost, busy });
  now.current = { text, off, ask, note, lost, busy };
  const run = act?.run, runMany = act?.runMany;
  const key = `${add.id}|${add.label}|${JSON.stringify(add.input ?? null)}`;
  // "Add a task" adds; a box that asks or describes something sends it, and a list pasted there is one text.
  const adds = /^add\b/i.test(add.label);

  useEffect(() => () => clearTimeout(said.current), []);
  useLayoutEffect(() => {
    const h = handed, host = hostOf(root.current);
    let here = true;
    const put = (k: Kept) => { setText(k.text); setOff(k.off); setAsk(k.ask); setNote(k.note); setLost(k.lost); };
    if (h && h.key === key && h.host === host) {
      handed = null;
      put(h);
      flight.current = h.flight;
      void h.flight?.then((k) => {
        if (flight.current === h.flight) flight.current = null;
        if (!here || (!k.text && !k.ask)) return;
        // It did not go: the words come back, or wait beside what has been typed since.
        if (now.current.text.trim() || now.current.ask) { setLost(k.text || (k.ask?.lines.join(", ") ?? "")); setNote(k.note); }
        else put(k);
      });
      if (h.focus && focusFree()) { if (h.ask) wants.current = true; else box.current?.focus({ preventScroll: true }); }
    }
    return () => {
      here = false;
      const { busy: sent, ...kept } = now.current;
      if (sent && flight.current) act?.typed?.write("");
      // Words that wait elsewhere are not kept twice.
      if ((act?.typed && !flight.current) || !host) return;
      const mine = { ...(sent ? NOTHING : kept), flight: flight.current, key, host, focus: !!root.current?.contains(document.activeElement) };
      handed = mine;
      setTimeout(() => { if (handed === mine) handed = null; }, 0);
    };
  }, []);
  // The question takes the box's place and the box the question's: the keyboard goes along.
  useLayoutEffect(() => {
    if (!wants.current) return;
    wants.current = false;
    (ask ? yes.current : box.current)?.focus({ preventScroll: true });
    // The question is taller than the box, and the one thing to look at now.
    if (ask) root.current?.scrollIntoView?.({ block: "nearest" });
  }, [ask]);

  // What was added comes as a row above the box: the box stays in view under it, for the next one.
  useEffect(() => {
    if (Date.now() - sentAt.current < SHOW_NEXT_MS && root.current?.contains(document.activeElement)) root.current.scrollIntoView?.({ block: "nearest" });
  }, [add]);

  /** Words that came from elsewhere, for the person to look at: a line in the box, or a list to say yes to. */
  const fill = (raw: string): void => {
    const was = now.current, lines = adds && runMany ? linesOf(raw) : [];
    if (lines.length > 1) {
      wants.current = true;
      setNote(""); setAsk({ lines: [...(was.ask?.lines ?? (was.text.trim() ? [was.text.trim()] : [])), ...lines] });
      return;
    }
    const line = oneLine(raw);
    if (!line) return;
    if (was.ask) { setAsk({ ...was.ask, lines: [...was.ask.lines, line] }); return; }
    const all = `${was.text.trim()} ${line}`.trim();
    setText(all.slice(0, BOX_MAX).replace(/[\uD800-\uDBFF]$/, ""));
    setNote(all.length > BOX_MAX ? `Only the first ${BOX_MAX} characters fit here.` : "");
    box.current?.focus({ preventScroll: true });
    root.current?.scrollIntoView?.({ block: "nearest" });
  };
  const filled = useRef(fill);
  filled.current = fill;

  // Text or a link dragged over the widget can be dropped anywhere on it.
  useEffect(() => {
    const host = hostOf(root.current);
    if (!run || !host) return;
    let ends: ReturnType<typeof setTimeout> | undefined;
    const show = (on: boolean) => { clearTimeout(ends); host.toggleAttribute("data-wdrop", on); setOver(on); if (on) ends = setTimeout(() => show(false), DRAG_GONE_MS); };
    const onOver = (e: DragEvent) => {
      if (now.current.busy || !takesDrop(e.dataTransfer)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      show(true);
    };
    const onLeave = (e: DragEvent) => { if (!(e.relatedTarget instanceof Node && host.contains(e.relatedTarget))) show(false); };
    const onDrop = (e: DragEvent) => {
      show(false);
      if (now.current.busy || !e.dataTransfer || !takesDrop(e.dataTransfer)) return;
      e.preventDefault(); e.stopPropagation();
      filled.current(droppedText(e.dataTransfer));
    };
    host.addEventListener("dragover", onOver); host.addEventListener("dragleave", onLeave); host.addEventListener("drop", onDrop);
    return () => { clearTimeout(ends); host.removeAttribute("data-wdrop"); host.removeEventListener("dragover", onOver); host.removeEventListener("dragleave", onLeave); host.removeEventListener("drop", onDrop); };
  }, [!run]);

  if (!run) return null;
  /** What was read out of the words: in the box's own field for it, and how it is said. `key` tells one reading from the next. */
  const dayOf = (words: string): Read | null => {
    if (add.when) { const w = typedWhen(words); return w && { key: w.label, title: w.title, label: w.label, more: w.label, after: `: ${afterColon(w.label)}`, input: { [add.when]: w.when }, guess: w.guess }; }
    if (add.minutes) { const l = typedLength(words); return l && { key: String(l.minutes), title: l.title, label: l.label, more: l.label, after: `, ${l.label}`, input: { [add.minutes]: l.minutes } }; }
    // The day says where to look for it: a task for next month is not in a list of this week.
    const d = add.day ? typedDay(words) : null;
    return d && add.day ? { key: d.day, title: d.title, label: dayLabel(d.day), more: dayWords(d.day), after: `, ${dayWords(d.day)}`, input: { [add.day]: d.day } } : null;
  };
  /** A box whose lines all have a time says one also when it was left in the words, or when they name none. */
  const plainOf = (words: string): Read | null => { const w = add.when && words.trim() ? plainWhen(words) : null; return w && add.when ? { key: "", title: w.title, label: w.label, more: w.label, after: `: ${afterColon(w.label)}`, input: { [add.when]: w.when }, guess: true } : null; };
  /** What a press runs for one line: with its day in the widget's own field for it, or the words as they are. */
  const call = (words: string, plain?: boolean): WgAction => {
    const d = (plain ? null : dayOf(words)) ?? plainOf(words);
    return { id: add.id, label: add.label, input: { ...add.input, [add.field]: d ? d.title : words, ...d?.input }, done: d && add.done ? `${add.done}${d.after}` : add.done };
  };
  const day = ask ? null : dayOf(text), dated = day && day.key !== off ? day : null, shown = ask ? null : dated ?? plainOf(text);

  const send = async () => {
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true); setLost(null); setNote("");
    let late = false;
    const wait = setTimeout(() => {
      late = true;
      setBusy(false); setText(""); setOff(""); setGone(true);
      clearTimeout(said.current);
      said.current = setTimeout(() => setGone(false), ADD_SAID_MS);
      // The button that was pressed leaves with the words.
      if (focusFree() || root.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
    }, ADD_WAIT_MS);
    const back: Kept = { ...NOTHING, text: words, off };
    let ok = false;
    try {
      const going = Promise.resolve(run(call(words, !dated))).then((r) => r !== false);
      flight.current = going.then((went) => (went ? NOTHING : back), () => back);
      ok = await going;
    } finally {
      clearTimeout(wait);
      flight.current = null;
      sentAt.current = Date.now();
      if (!late) { if (ok) { setText(""); setOff(""); } setBusy(false); box.current?.focus(); }
      else if (!ok) { setGone(false); if (now.current.text.trim()) setLost(words); else setText(words); }
    }
  };

  const sendMany = async () => {
    if (!ask || !runMany || busy) return;
    const batch = ask.lines.slice(0, MANY_MAX), rest = ask.lines.slice(MANY_MAX);
    setBusy(true); setNote("");
    const going = (async (): Promise<Kept> => {
      let why: (string | null)[];
      try { why = await runMany(batch.map((l) => call(l, ask.plain))); } catch { why = batch.map(() => ""); }
      const failed = batch.flatMap((l, i) => (why[i] === null ? [] : [{ l, why: why[i] ?? "" }]));
      const left = [...failed.map((f) => f.l), ...rest];
      const note = failed.length ? notAdded(batch.length - failed.length, failed.map((f) => f.why)) : "";
      return left.length > 1 ? { ...NOTHING, note, ask: { ...ask, lines: left } } : { ...NOTHING, note, text: left[0] ?? "" };
    })();
    flight.current = going;
    const left = await going;
    flight.current = null;
    sentAt.current = Date.now();
    setBusy(false);
    setNote(left.note);
    wants.current = true;
    setAsk(left.ask);
    if (!left.ask) { setText(left.text); setOff(""); }
  };
  /** Not a list after all: one line, as the box takes any text. */
  const asOne = () => {
    if (!ask || busy) return;
    wants.current = true;
    setNote(""); setAsk(null); setText(ask.lines.join(" ").slice(0, BOX_MAX));
  };

  if (ask) {
    const total = ask.lines.length, n = Math.min(total, MANY_MAX), read = ask.lines.slice(0, n).map((l) => ({ l, d: dayOf(l) }));
    const days = read.filter((r) => r.d).length;
    const question = total > n ? `Add the first ${n} of ${total} to the list?` : `Add ${n} to the list?`;
    const what = fewOf(read.map(({ l, d }) => (d && !ask.plain ? `${d.title} (${d.more})` : l)));
    return (
      // biome-ignore lint/a11y/useSemanticElements: a question in a row of a widget; a fieldset would bring form chrome
      <div ref={root} class="wv-addbox" role="group" aria-label={question} onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); asOne(); } else if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }}>
        <div class="wv-add" data-many="">
          <Icon name="plus" size={13} />
          <span class="wv-add-q">{question}</span>
          <span class="wv-add-few" title={what}>{what}</span>
          <span class="wv-add-more">
            <button ref={yes} type="button" class="wv-act" data-wact={add.id} aria-disabled={busy || undefined} aria-label={question.replace("?", "")} onClick={() => void sendMany()}>{busy ? "Adding…" : `Add ${n}`}</button>
            {!busy && <button type="button" class="wv-act" onClick={asOne}>Keep as one</button>}
            {days > 0 && !busy && <DayChip label={ask.plain ? "" : `${days} with a ${add.when ? "time" : add.minutes ? "length" : "day"}`} off={() => { setAsk({ ...ask, plain: true }); yes.current?.focus(); }} />}
          </span>
        </div>
        <span class="wv-add-note" role="status">{note}</span>
      </div>
    );
  }
  return (
    <div ref={root} class="wv-addbox">
      <form class="wv-add" data-day={shown ? "" : undefined} onSubmit={(e) => { e.preventDefault(); void send(); }} onPointerDown={(e) => e.stopPropagation()}>
        <Icon name={gone ? "check" : "plus"} size={13} />
        <input ref={box} type="text" value={text} maxLength={BOX_MAX} placeholder={over ? "Drop it here" : gone ? "Sent. Working on it." : add.placeholder ?? add.label} aria-label={add.label} readOnly={busy} autocomplete="off"
          onInput={(e) => { const v = (e.target as HTMLInputElement).value; setText(v); setNote(""); if (!v.trim()) setOff(""); }}
          onPaste={(e) => {
            const el = e.currentTarget as HTMLInputElement, pasted = e.clipboardData?.getData("text/plain") ?? "";
            if (busy || !adds || !runMany || linesOf(pasted).length < 2) return;
            const lines = linesOf(`${el.value.slice(0, el.selectionStart ?? el.value.length)}${pasted}${el.value.slice(el.selectionEnd ?? el.value.length)}`);
            e.preventDefault();
            wants.current = true;
            setNote(""); setAsk({ lines });
          }}
          onKeyDown={(e) => {
            // Letters are typing, not the page's keys. Tab, and Escape in an empty box, are the page's: a dialog holds one and closes on the other.
            const plain = !e.metaKey && !e.ctrlKey && !e.altKey, clears = e.key === "Escape" && !!text && !e.isComposing;
            if (plain && e.key !== "Tab" && (e.key !== "Escape" || !!text)) e.stopPropagation();
            if (clears) { e.preventDefault(); setText(""); setOff(""); }
          }} />
        <span class="sr-only" aria-live="polite">{gone ? "Sent. It goes on in the background." : shown?.label ?? ""}</span>
        {lost !== null && <button type="button" class="wv-act" title={`Not sent: ${lost}`} onClick={() => { setText(lost); setLost(text.trim() || null); box.current?.focus(); }}>Bring back</button>}
        {rest && !text && lost === null && !gone && <span class="wv-add-rest num">{rest}</span>}
        {text.trim() !== "" && <button type="submit" class="wv-act" data-wact={add.id} disabled={busy}>{adds ? (busy ? "Adding…" : "Add") : busy ? "Sending…" : "Send"}</button>}
        {shown && !busy && <span class="wv-add-more">{shown.guess ? <span class="wv-day" data-guess="">{shown.label}</span> : <DayChip label={shown.label} what={add.when ? "time" : add.minutes ? "length" : "day"} off={() => { setOff(shown.key); box.current?.focus(); }} />}</span>}
      </form>
      <span class="wv-add-note" role="status">{note}</span>
    </div>
  );
}

/** The day that was read out of the words. A press takes it off again, and the words stay as they were typed. */
function DayChip({ label, off, what = "day" }: { label: string; off: () => void; what?: string }) {
  if (!label) return null;
  return <button type="button" class="wv-day" title={`Leave the ${what} in the words`} aria-label={`${label}. Leave the ${what} in the words`} onClick={off}>{label}<Icon name="x" size={9} /></button>;
}
