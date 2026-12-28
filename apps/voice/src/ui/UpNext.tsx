// Up next: the texts read after the one that is open. In the reader it is one line ("Next: …") that opens into the list; on the start
// screen the list stands open with a way to begin. Order is changed by the handle of a row: dragged, or with the up and down keys on it.
import { useEffect, useRef, useState, useLayoutEffect } from "preact/hooks";
import { agoInline, Button, Icon, IconButton, LinkButton, TextArea, useListMotion, personActed, SETTLE_SM, settle, useMakesRoom } from "@mini/kit";
import { appLabel, isOnlyAddress, ONLY_ADDRESS, readPasted } from "../core/readAloud";
import { KEPT_DAYS, type NextUp } from "../core/readKept";
import { isGo } from "./goKey";
import type { Reader } from "./useReader";

const minutes = (n: number) => `${n} min`;

export function UpNext({ reader, start = false, adding = false, onAdding }: { reader: Reader; /** The start screen can begin with the first of them. */ start?: boolean; adding?: boolean; onAdding?: (on: boolean) => void }) {
  const { next, note } = reader, inReader = !!reader.text;
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState("");
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const shown = !inReader || open;
  useEffect(() => { if (adding) box.current?.querySelector("textarea")?.focus(); }, [adding]);
  // The list and the box to add a text come in under what is there; when there was nothing yet, the whole part does.
  const gone = reader.gone?.list === "next" ? reader.gone : null, [wrong, setWrong] = useState("");
  const any = next.length > 0 || adding || !!note || !!gone, had = useRef(any);
  useMakesRoom(box, `${inReader && open ? "list" : ""}${adding ? "add" : ""}`, adding ? ":scope > .un-add" : ":scope > .un-list");
  useLayoutEffect(() => {
    if (any && !had.current && box.current && personActed()) settle(box.current, SETTLE_SM);
    had.current = any;
  }, [any]);
  // The line under the list may come with the words in it, which is not read out: the one that is always here says them too.
  useEffect(() => { if (note) setSaid(note.said); }, [note]);
  const spoken = <span class="sr-only" role="status">{said}</span>;
  if (!any) return spoken;
  // Cancel, Add and the last row's Remove go with their own press: the keyboard goes to the text that is open, or to the box for one.
  const onward = () => { const page = box.current?.closest(".vbody"); (page?.querySelector<HTMLElement>(".rd-play:not(:disabled)") ?? page?.querySelector<HTMLElement>(".rd-text, .vcard textarea, .vcard button"))?.focus({ preventScroll: true }); };
  const stop = () => { if (box.current?.querySelector(".un-add")?.contains(document.activeElement)) onward(); onAdding?.(false); setText(""); setWrong(""); };
  const add = () => { if (isOnlyAddress(text)) { setWrong(ONLY_ADDRESS); return; } const what = readPasted(text); if (!what) return; stop(); void reader.add(what); };
  const min = next.reduce((n, x) => n + x.min, 0);
  return <>
    <section ref={box} class="un" aria-label="Up next">
      {inReader ? next.length > 0 && (
        <div class="un-line">
          <span class="un-next">{open ? <>Up next<span class="num"> · {minutes(min)}</span></> : <>Next: <b title={next[0].title}>{next[0].title}</b></>}</span>
          <Button size="sm" kind="ghost" icon={open ? "down" : "up"} expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the list" : next.length === 1 ? "Show" : `Show all ${next.length}`}</Button>
        </div>
      ) : next.length > 0 && (
        <div class="hist-head"><h3 class="cap">Up next<span class="faint num"> · {next.length === 1 ? "1 text" : `${next.length} texts`}, {minutes(min)}</span></h3>{start && <LinkButton onClick={() => void reader.readNow(next[0].id)}>Read them</LinkButton>}</div>
      )}
      {shown && next.length > 0 && <NextList reader={reader} next={next} onSaid={setSaid} onEmpty={onward} />}
      {!inReader && next.length > 0 && <p class="sub read-note">One after another, then gone from here. A text waits on this device for {KEPT_DAYS} days at most.</p>}
      {gone && <p class="un-said sub mini-settle-sm"><span class="un-gone"><span class="ell" title={gone.title}>Removed “{gone.title}”.</span></span><LinkButton size="inline" onClick={() => { void reader.putBack(); setSaid("It is back in the list."); onward(); }}>Undo</LinkButton></p>}
      {adding && (
        <form class="un-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); stop(); } else if (isGo(e)) { e.preventDefault(); add(); } }}>
          <TextArea ariaLabel="Text to read next" rows={3} value={text} onInput={(t) => { setText(t); setWrong(""); }} placeholder="Paste or type a text" error={wrong} />
          <div class="btns"><Button size="sm" type="submit" disabled={!text.trim()}>Add to up next</Button><Button size="sm" kind="ghost" onClick={stop}>Cancel</Button></div>
        </form>
      )}
      {note && !(open && note.id) && <p class="un-said sub"><span>{note.said}</span>{note.id && next.some((x) => x.id === note.id) && inReader && <LinkButton size="inline" onClick={() => void reader.readNow(note.id)}>Read it now</LinkButton>}</p>}
    </section>
    {spoken}
  </>;
}

function NextList({ reader, next, onSaid, onEmpty }: { reader: Reader; next: readonly NextUp[]; onSaid: (s: string) => void; /** The last row is about to go. */ onEmpty: () => void }) {
  const list = useRef<HTMLOListElement>(null);
  const [held, setHeld] = useState("");
  /** Moved with the keys: the handle keeps the keyboard although its row was drawn somewhere else. */
  const focus = useRef<{ id: string; sel: string } | null>(null);
  useEffect(() => {
    const f = focus.current;
    focus.current = null;
    if (f) [...list.current?.children ?? []].find((li) => (li as HTMLElement).dataset.flipKey === f.id)?.querySelector<HTMLElement>(f.sel)?.focus();
  }, [next]);
  useListMotion(list, next.map((x) => x.id));
  const at = (id: string) => next.findIndex((x) => x.id === id);

  const key = (e: KeyboardEvent, row: NextUp) => {
    const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!step || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const to = at(row.id) + step;
    if (to < 0 || to >= next.length) return;
    focus.current = { id: row.id, sel: ".un-grip" };
    reader.moveNext(row.id, to);
    onSaid(`${row.title}: ${to + 1} of ${next.length}.`);
  };
  const live = useRef(next);
  live.current = next;
  /** The listeners are the window's: a row that is drawn in another place would lose a capture of its own. */
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => () => letGo.current?.(), []);
  const take = (e: PointerEvent, row: NextUp) => {
    if (e.button !== 0) return;
    // The press is not a text selection; the handle still takes the keyboard.
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus();
    const from = at(row.id);
    setHeld(row.id);
    const where = (y: number) => {
      const box = list.current;
      if (!box) return from;
      // Where the rows stand in the layout, not where they are drawn: they may still be sliding there.
      const top = y - box.getBoundingClientRect().top + box.scrollTop, rows = [...box.children] as HTMLElement[];
      const i = rows.findIndex((li) => top < li.offsetTop + li.offsetHeight);
      return i < 0 ? rows.length - 1 : i;
    };
    const move = (p: PointerEvent) => { const to = where(p.clientY), i = live.current.findIndex((x) => x.id === row.id); if (i >= 0 && to !== i) reader.showOrder(row.id, to); };
    const end = (p: PointerEvent | KeyboardEvent) => {
      if (p instanceof KeyboardEvent) { if (p.key !== "Escape") return; p.preventDefault(); p.stopPropagation(); }
      letGo.current?.();
      const back = p instanceof KeyboardEvent || p.type === "pointercancel", to = back ? from : live.current.findIndex((x) => x.id === row.id);
      if (back) reader.showOrder(row.id, from);
      else if (to >= 0 && to !== from) { focus.current = { id: row.id, sel: ".un-grip" }; reader.moveNext(row.id, to); onSaid(`${row.title}: ${to + 1} of ${live.current.length}.`); }
    };
    letGo.current = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); window.removeEventListener("keydown", end, true);
      letGo.current = null; setHeld("");
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end); window.addEventListener("keydown", end, true);
  };
  const remove = (row: NextUp) => {
    const i = at(row.id), then = next[i + 1] ?? next[i - 1];
    if (then) focus.current = { id: then.id, sel: ".ib:last-child" }; else onEmpty();
    reader.removeNext(row.id);
    onSaid(`Removed ${row.title}.`);
  };
  return (
    <ol ref={list} class="un-list">
      {next.map((row, i) => (
        <li key={row.id} data-flip-key={row.id} class="un-row" data-held={held === row.id ? "" : undefined}>
          {next.length > 1 && <button type="button" class="un-grip" aria-label={`Move “${row.title}”, ${i + 1} of ${next.length}`} title="Drag, or press the up and down keys" onPointerDown={(e) => take(e, row)} onKeyDown={(e) => key(e, row)}><Icon name="grip" size={16} /></button>}
          <button type="button" class="un-t" aria-label={`Read “${row.title}” now`} title={`Read it now. Added ${agoInline(row.when)}`} onClick={() => void reader.readNow(row.id)}>
            <span>{row.title}</span><span class="faint num">{row.from ? `${appLabel(row.from)} · ` : ""}{minutes(row.min)}</span>
          </button>
          <IconButton icon="x" label={`Remove “${row.title}”`} onClick={() => remove(row)} />
        </li>
      ))}
    </ol>
  );
}
