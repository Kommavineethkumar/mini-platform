// Mark up a page (`labsMarkup`): the editor over the page area. The picture with its marks (Stage.tsx), the remarks beside it (below it
// in a narrow pane), and where it can go. It holds the page occlusion while it is up, and lets go of it while a picture is taken.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "../mini";
import { BusyButton, Button, Dialog, Icon, IconButton, mayWriteHere, MenuItem, Segmented, Spinner, SvgIcon } from "@mini/kit";
import { occlude } from "../shell";
import { pages } from "../pages";
import { activeTab, tabs } from "../state";
import { anchorBelow, Popup } from "../ui/common";
import { focusFell, focusLeaves } from "../ui/focusFell";
import { regionByKey } from "../core/regionLasso";
import { addTask, cancelTaking, closeMarkup, copyMarked, coverRects, dropStaleMarkup, editDoc, hasUnsent, markups, redoMark, saveToFiles, saveToNotes, sendToAgent, setScope, undoMark, type Markup, type Sending } from "./live";
import { addMarks, clamp, covers, isNoted, keptArea, markInMiddle, moveMark, NOTE_MAX, numbered, outside, removeMark, replaceMark, resizeMark, setNote, type CoverMark, type Doc, type Rect, type Tool } from "./model";
import { coveredCount, pointsAt } from "./out";
import { Stage, type StageHandle } from "./Stage";
import { openDetails, shownWords, type Detail, type DetailKind } from "./words";
import "./markup.css";

/** Over the page area, for the tab in front. */
export function MarkupLayer() {
  const tab = activeTab.value, all = markups.value;
  void tabs.value; void pages.value;
  useEffect(() => { dropStaleMarkup(); });
  const m = tab ? all[tab.id] : undefined;
  const from = useRef<Element | null>(null), open = !!m;
  useLayoutEffect(() => {
    if (open) { from.current = document.activeElement; return; }
    // Closed or handed over: focus goes back to what it was opened from.
    const was = from.current;
    from.current = null;
    if (was instanceof HTMLElement && was.isConnected && focusFell()) was.focus({ preventScroll: true });
  }, [open]);
  const taking = m?.taking ? m.tabId : null;
  useEffect(() => {
    if (!taking) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); cancelTaking(taking); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [taking]);
  if (!m) return null;
  // A page drawn by the engine sits over this; where it is not back yet, this says what is going on.
  if (m.taking) return m.shots.view ? <div class="mkp-taking" role="status"><Spinner color="var(--muted)" label="" /> Taking a picture of the whole page…</div> : <span class="sr-only" role="status">Taking a picture of the page</span>;
  return <Editor key={m.tabId} m={m} />;
}

const glyph = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const TOOLS: { id: Exclude<Tool, "none">; label: string; key: string; tip: string; svg: string }[] = [
  { id: "arrow", label: "Arrow", key: "a", tip: "Point at something and say what it is about", svg: glyph('<path d="M3 13 12.5 3.5M6.5 3h6.5v6.5"/>') },
  { id: "box", label: "Box", key: "b", tip: "Draw a box around something and say what it is about", svg: glyph('<rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/>') },
  { id: "cover", label: "Cover", key: "c", tip: "Hide something. What is under a cover is never sent", svg: glyph('<rect x="2.5" y="4.5" width="11" height="7" rx="1" fill="currentColor"/>') },
  { id: "cut", label: "Cut", key: "x", tip: "Keep only a part of the picture", svg: glyph('<path d="M4.5 1.5v10h10M1.5 4.5h10v10"/>') },
];
const NARROW = 620;
let serial = 0;
const newId = () => `m${Date.now().toString(36)}${(serial++).toString(36)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const KIND: Record<DetailKind, [string, string]> = { email: ["an email address", "email addresses"], phone: ["a phone number", "phone numbers"], number: ["a long number", "long numbers"], field: ["a filled field", "filled fields"] };
/** "2 email addresses and a phone number" */
export function detailWords(ds: readonly Detail[]): string {
  const parts = (Object.keys(KIND) as DetailKind[]).map((k) => { const n = ds.filter((d) => d.kind === k).length; return n ? (n === 1 ? KIND[k][0] : `${n} ${KIND[k][1]}`) : ""; }).filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? "";
}
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable);

function Editor({ m }: { m: Markup }) {
  useLayoutEffect(() => occlude("Mark up a page"), []);
  const root = useRef<HTMLDivElement>(null), stage = useRef<StageHandle>(null);
  const [narrow, setNarrow] = useState(false);
  const [tool, setTool] = useState<Tool>("none");
  const [picked, setPicked] = useState<string | null>(null);
  const [part, setPart] = useState<Rect | null>(null); // the part to keep, while the arrow keys choose it
  const [asking, setAsking] = useState(false); // "leave without sending?"
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const shot = m.shots[m.scope] ?? m.shots.view;
  const doc = m.history.now, busy = !!m.busy || !!m.whole;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const size = () => setNarrow(el.clientWidth > 0 && el.clientWidth < NARROW);
    size();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(size);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  // The picture can arrive after the person has moved to another control of the Browser.
  useEffect(() => { const at = document.activeElement; if (!at || at === document.body || !at.isConnected || !at.closest("input,textarea,[contenteditable]")) root.current?.focus({ preventScroll: true }); }, []);

  // Undo that has nothing left, or the wait while a picture is kept, turns off what had the keyboard: the editor itself takes it.
  useLayoutEffect(() => { if (!busy && focusLeaves()) root.current?.focus({ preventScroll: true }); }, [busy, doc]);

  const area = shot ? keptArea(shot.area, doc.cut) : { x: 0, y: 0, w: 1, h: 1 };
  const rects = useMemo(() => coverRects(doc), [doc]);
  const list = numbered(doc, area);
  const shown = useMemo(() => (shot ? shownWords(shot.words, area, rects) : []), [shot, doc]);
  const offer = useMemo(() => (shot ? openDetails(shot.details, area, rects, doc.shown) : []), [shot, doc]);
  const hidden = coveredCount(doc, area), away = outside(doc, area);
  // Drawing, covering, removing and Undo change only the picture, so what is on it now is said, once something was put on it.
  const drawn = useRef(false);
  if (list.length || hidden) drawn.current = true;
  const onIt = drawn.current ? `${plural(list.length, "remark")}, ${plural(hidden, "place")} covered` : "";
  const mark = picked ? doc.marks.find((x) => x.id === picked) : undefined;
  const change = (next: Doc, tag?: string) => editDoc(m.tabId, next, tag);
  const ids = list.map((x) => x.mark.id).join();
  // A mark that Undo took away is not picked any more.
  useEffect(() => { if (picked && !doc.marks.some((x) => x.id === picked)) setPicked(null); }, [doc, picked]);

  const focusNote = (id: string) => requestAnimationFrame(() => root.current?.querySelector<HTMLTextAreaElement>(`textarea[data-mark="${id}"]`)?.focus({ preventScroll: false }));
  const leave = () => { if (m.busy) return; if (hasUnsent(m)) setAsking(true); else closeMarkup(m.tabId); };
  const remove = (id: string) => { change(removeMark(doc, id)); setPicked(null); root.current?.focus({ preventScroll: true }); };
  const coverAll = () => {
    const put: CoverMark[] = offer.flatMap((d) => d.rects.map((rect) => ({ id: newId(), kind: "cover" as const, rect, found: d.id })));
    change(addMarks(doc, ...put));
    root.current?.focus({ preventScroll: true });
  };
  const send = (what: Sending) => {
    if (what === "agent") void sendToAgent(m.tabId);
    else if (what === "notes") void saveToNotes(m.tabId);
    else if (what === "task") void addTask(m.tabId);
    else if (what === "copy") void copyMarked(m.tabId);
    else void saveToFiles(m.tabId);
  };
  // The editor has the keyboard while a tool is in hand: on the tool's own button Enter would only put it down again.
  const hold = (next: Tool) => { setTool(next); setPart(null); if (next !== "none") root.current?.focus({ preventScroll: true }); };
  const keep = (cut: Rect | null) => { change({ ...doc, cut }); hold("none"); setPicked(null); root.current?.focus({ preventScroll: true }); };
  const made = (id: string, noted: boolean) => { setPicked(id); if (noted) focusNote(id); };

  /** Escape: out of the text, then the tool, then the picked mark, then the editor. */
  const back = (target: EventTarget | null) => {
    if (typing(target)) { root.current?.focus({ preventScroll: true }); return; }
    if (stage.current?.stop()) return;
    if (tool === "cut" && part) { setPart(null); return; }
    if (tool !== "none") setTool("none");
    else if (picked) { setPicked(null); root.current?.focus({ preventScroll: true }); }
    else leave();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || asking || more) return;
    const text = typing(e.target), mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    const take = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Escape" && !mod && !e.altKey && !e.shiftKey) { take(); if (!e.repeat) back(e.target); return; }
    if (text || busy) return;
    if (mod && !e.altKey && key === "z") { take(); if (e.shiftKey) redoMark(m.tabId); else undoMark(m.tabId); return; }
    if (mod && !e.altKey && !e.shiftKey && key === "y") { take(); redoMark(m.tabId); return; }
    if (mod || e.altKey) return;
    const button = e.target instanceof HTMLElement && !!e.target.closest("button,[role=radio]");
    const chosen = TOOLS.find((x) => x.key === key);
    if (chosen && !e.shiftKey) { take(); hold(tool === chosen.id ? "none" : chosen.id); return; }
    if (e.key === "Enter" && !button && !e.repeat && tool === "cut" && part) { take(); keep(part); return; }
    if (e.key === "Enter" && !button && !e.repeat && tool !== "cut") {
      if (tool !== "none" && stage.current) {
        take();
        const at = stage.current.view(), put = markInMiddle(tool, newId(), at.view, at.unit);
        change(addMarks(doc, put)); made(put.id, false);
      } else if (mark && isNoted(mark)) { take(); focusNote(mark.id); }
      return;
    }
    if (tool === "cut" && shot && !button) {
      // As with Lasso: a box over the middle first, then the arrows move it and Shift with an arrow resizes it.
      const u = stage.current?.view().unit ?? 1, by = (x: Rect, k: number): Rect => ({ x: x.x * k, y: x.y * k, w: x.w * k, h: x.h * k }), from = part ?? doc.cut;
      const next = regionByKey(from && by(from, 1 / u), e.key, e.shiftKey, by(shot.area, 1 / u));
      if (next) { take(); setPart(by(next, u)); }
      return;
    }
    if (!mark) return;
    if (e.key === "Delete" || e.key === "Backspace") { if (!button) { take(); remove(mark.id); } return; }
    const step = 8 * (stage.current?.view().unit ?? 1);
    const dx = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0, dy = e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0;
    if ((dx || dy) && !button) { take(); change(replaceMark(doc, e.shiftKey ? resizeMark(mark, dx, dy, area) : moveMark(mark, dx, dy, area)), `keys:${mark.id}`); }
  };
  // Escape still leaves when focus fell to the page itself.
  const keyed = useRef(onKey);
  keyed.current = onKey;
  useEffect(() => {
    const onFallen = (e: KeyboardEvent) => { if (e.target === document.body) keyed.current(e); };
    window.addEventListener("keydown", onFallen);
    return () => window.removeEventListener("keydown", onFallen);
  }, []);
  if (!shot) return null;

  const say = tool === "none" ? "" : tool === "cut" ? part ? "Arrows move it · Shift and arrows resize · Enter keeps it · Esc cancels" : "Drag over the part to keep, or use the arrow keys" : tool === "cover" ? "Drag over what to hide, or press Enter" : tool === "box" ? "Drag a box around something, or press Enter" : "Drag, or press the place to point at, or Enter";
  return (
    <div ref={root} class="mkp" role="dialog" aria-label="Mark up this page" tabIndex={-1} data-narrow={narrow ? "" : undefined} onKeyDown={onKey}>
      <div class="mkp-bar">
        {m.longer && (
          <Segmented kind="choice" label="What to picture" value={m.scope} items={[{ value: "view", label: "What shows" }, { value: "page", label: "Whole page" }]}
            onChange={(v) => { setPicked(null); setTool("none"); void setScope(m.tabId, v); }} />
        )}
        {/* biome-ignore lint/a11y/useSemanticElements: a group of tools, not of form fields */}
        <div class="mkp-tools" role="group" aria-label="Tools">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" class="mkp-tool" aria-pressed={tool === t.id} aria-keyshortcuts={t.key.toUpperCase()} title={`${t.tip} (${t.key.toUpperCase()})`} disabled={busy}
              onClick={() => { hold(tool === t.id ? "none" : t.id); setPicked(null); }}>
              <SvgIcon svg={t.svg} size={15} />{t.label}
            </button>
          ))}
        </div>
        <div class="mkp-steps">
          <IconButton icon="undo" label="Undo" shortcut="Mod+Z" disabled={busy || !m.history.past.length} onClick={() => undoMark(m.tabId)} />
          <IconButton icon="redo" label="Redo" shortcut="Mod+Shift+Z" disabled={busy || !m.history.next.length} onClick={() => redoMark(m.tabId)} />
        </div>
        <IconButton icon="x" label="Close" onClick={leave} disabled={!!m.busy} />
      </div>
      <div class="mkp-main">
        <Stage ref={stage} shot={shot} doc={doc} area={area} tool={busy ? "none" : tool} picked={picked} hint={say} newId={newId} still={busy} narrow={narrow}
          onPick={setPicked} onChange={change} onMade={made} onRemove={remove}
          part={part} onCut={keep} />
        <aside class="mkp-side" aria-label="Remarks">
          {offer.length > 0 && (
            <div class="mkp-offer">
              <Button size="sm" icon="eyeoff" onClick={coverAll} disabled={busy}>Cover personal details ({offer.length})</Button>
              <p>Mini found {detailWords(offer)}. Look for others yourself.</p>
            </div>
          )}
          {list.length === 0 ? (
            <div class="mkp-empty">
              <h3>No remarks yet</h3>
              <p>Draw an arrow or a box on the picture. Each one gets a number, and a line here to say what it is about.</p>
            </div>
          ) : (
            <ol class="mkp-list" data-ids={ids}>
              {list.map(({ n, mark: x }) => (
                <Remark key={x.id} n={n} id={x.id} note={x.note} kind={x.kind} at={pointsAt(x, shown, 60)} picked={picked === x.id} disabled={busy}
                  onNote={(v) => change(setNote(doc, x.id, v), `note:${x.id}`)} onFocus={() => { setPicked(x.id); stage.current?.show(x); }}
                  onEnter={() => root.current?.focus({ preventScroll: true })} onRemove={() => remove(x.id)} />
              ))}
            </ol>
          )}
          {(hidden > 0 || away > 0 || shot.short) && (
            <div class="mkp-facts">
              {hidden > 0 && <p><Icon name="eyeoff" size={14} /><span>{plural(hidden, "place")} covered. What is under a cover is never sent.</span></p>}
              {away > 0 && <p><Icon name="info" size={14} /><span>{plural(away, "more remark")} {away === 1 ? "is" : "are"} outside this picture and will not be sent with it.</span></p>}
              {shot.short && <p><Icon name="info" size={14} /><span>This page is very long. The picture stops before its end.</span></p>}
            </div>
          )}
        </aside>
      </div>
      <div class="sr-only" role="status">{onIt}</div>
      <div class="mkp-foot">
        <p class="mkp-said" role="status" data-kind={m.problem ? "problem" : undefined}>
          {m.problem ? m.problem.text : busy ? <><Spinner color="var(--muted)" label="" /> {m.busy ? BUSY[m.busy] : "Taking a picture of the whole page…"}</> : m.done ?? ""}
          {m.problem?.without === "notes" && <Button size="sm" onClick={() => void saveToNotes(m.tabId, false)}>Save without the picture</Button>}
          {m.problem?.without === "task" && <Button size="sm" onClick={() => void addTask(m.tabId, false)}>Add without the picture</Button>}
        </p>
        <div class="mkp-acts">
          <BusyButton kind="primary" icon="agent" busy={m.busy === "agent"} disabled={busy} onClick={() => send("agent")}>Ask the Agent</BusyButton>
          <BusyButton icon="note" busy={m.busy === "notes"} disabled={busy} onClick={() => send("notes")}>Save to Notes</BusyButton>
          {mayWriteHere(mini) && <BusyButton icon="kanban" busy={m.busy === "task"} disabled={busy} onClick={() => send("task")}>Add a task</BusyButton>}
          <IconButton icon="more" label="More" haspopup="menu" expanded={!!more} disabled={busy} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: anchorBelow(e.currentTarget as HTMLElement, 220).x, y: Math.max(8, r.top - 72) }); }} />
        </div>
      </div>
      {more && (
        <Popup label="More" x={more.x} y={more.y} width={220} onClose={() => setMore(null)}>
          <MenuItem icon="copy" onClick={() => { setMore(null); send("copy"); }}>Copy picture</MenuItem>
          <MenuItem icon="folder" onClick={() => { setMore(null); send("files"); }}>Save picture to Files</MenuItem>
        </Popup>
      )}
      {asking && (
        <Dialog alert width={380} title={`Leave without sending ${plural(numberedAll(doc), "remark")}?`} onClose={() => setAsking(false)}
          footer={<><Button onClick={() => setAsking(false)}>Keep marking up</Button><Button kind="danger" onClick={() => { setAsking(false); closeMarkup(m.tabId); }}>Leave and drop them</Button></>}>
          <p class="mkp-ask">The picture and what you wrote on it are only here. They are gone once you leave.</p>
        </Dialog>
      )}
    </div>
  );
}
const numberedAll = (doc: Doc) => doc.marks.length - covers(doc).length;
const BUSY: Record<Sending, string> = { agent: "Handing it to the Agent…", notes: "Keeping the picture…", task: "Keeping the picture…", copy: "Copying…", files: "Saving the picture…" };

/** One remark: its number, what the person says, and the page's words it points at. The text is text, never part of the picture. */
function Remark({ n, id, note, kind, at, picked, disabled, onNote, onFocus, onEnter, onRemove }: { n: number; id: string; note: string; kind: "arrow" | "box"; at: string; picked: boolean; disabled: boolean; onNote: (v: string) => void; onFocus: () => void; onEnter: () => void; onRemove: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = `${clamp(el.scrollHeight, 0, 160)}px`; } }, [note, picked]);
  return (
    <li class="mkp-row" data-picked={picked ? "" : undefined}>
      <span class="mkp-num mini" aria-hidden="true">{n}</span>
      <div class="mkp-words">
        <textarea ref={box} class="inp" data-mark={id} rows={1} value={note} maxLength={NOTE_MAX} disabled={disabled} placeholder="What about it?" aria-label={`Remark ${n}, ${kind === "arrow" ? "an arrow" : "a box"}${at ? ` at “${at}”` : ""}`}
          onInput={(e) => onNote(e.currentTarget.value)} onFocus={onFocus}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); onEnter(); } }} />
        {at && <p class="mkp-at" title={at}>{at}</p>}
      </div>
      <IconButton icon="x" size={14} label={`Remove remark ${n}`} disabled={disabled} onClick={onRemove} />
    </li>
  );
}
