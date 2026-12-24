// Moments of a video (Labs, `labsMoments`; docs/design/video-moments.md): the rail beside a page that plays something. "Keep this
// moment" notes the time and the video goes on; each moment is a row with its time (a press goes there), what is being said there when
// the page has captions, and a line for the person's own words. The whole list goes to Notes, or to the clipboard, as links that open
// the video at that place. The page keeps its own room: the rail takes its width from the card around both (Moments.css).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { momentLabel, momentUrl, sourceUrl } from "@mini/sdk";
import { Button, IconButton, MenuItem, MenuSep, useKeepFocus, useListMotion } from "@mini/kit";
import { copyRich } from "../clipboardRich";
import { citedHighlightsOf } from "../core/kinCited";
import { MOMENT_LIMITS, STEP_S, momentList, momentPageKey, type Moment } from "../core/moments";
import type { Tab } from "../core/types";
import { quietToast } from "../live";
import { showMoment } from "../momentOpen";
import { justKept, keep, loadMoments, momentsOf, moveMoment, putBack, removeMoment, setNote } from "../moments";
import { momentsRail } from "../momentsOpen";
import { Popup, anchorBelow } from "./common";
import { highlightsToNotes } from "./Highlights";
import "./Moments.css";

const UNDO_MS = 10_000;
const NO_COPY = "Couldn’t copy. Try again in a moment.";
const MENU_WIDTH = 210;

export function MomentsRail({ tab }: { tab: Tab }) {
  // Another page in the same tab starts the rail afresh: its undo, its marks and an open menu belong to the page before.
  return <Rail key={`${tab.id}\n${momentPageKey(tab.url)}`} tab={tab} />;
}

function Rail({ tab }: { tab: Tab }) {
  const items = momentsOf(tab), last = justKept.value;
  const rail = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null), keepBtn = useRef<HTMLSpanElement>(null);
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState<string>();
  const [menu, setMenu] = useState<{ m: Moment; x: number; y: number; opener: HTMLElement } | null>(null);
  const [gone, setGone] = useState<{ m: Moment; index: number } | null>(null);
  const [said, setSaid] = useState("");
  useKeepFocus(rail);
  useEffect(() => { if (!tab.private) void loadMoments(); }, [tab.private]);
  useEffect(() => {
    if (!gone) return;
    const timer = setTimeout(() => setGone(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [gone]);

  const rows: (Moment | null)[] = [...items];
  if (gone) rows.splice(Math.min(gone.index, rows.length), 0, null);
  useListMotion(list, rows.map((m) => m?.id ?? "gone"));
  // The moment just kept comes into sight with its line ready to type in.
  const seen = useRef(0);
  useLayoutEffect(() => {
    if (!last || last.n === seen.current) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(last.id)}"]`);
    if (!row) return;
    seen.current = last.n;
    setHere(last.id);
    row.scrollIntoView?.({ block: "nearest" });
    row.querySelector<HTMLInputElement>(".vm-note")?.focus({ preventScroll: true });
  }, [last, items]);

  const keepNow = async () => {
    if (busy) return;
    setBusy(true);
    try { await keep(tab.id); } finally { setBusy(false); }
  };
  const goTo = async (m: Moment) => { if ((await showMoment(tab.id, m.at)) === "there") setHere(m.id); };
  const step = async (m: Moment, by: number) => {
    const at = Math.max(0, m.at + by);
    if (at !== m.at && await moveMoment(tab, m.id, at)) setSaid(`Now at ${momentLabel(at)}`);
  };
  const remove = async (m: Moment) => {
    const index = items.findIndex((x) => x.id === m.id);
    if (await removeMoment(tab, m.id)) setGone({ m, index });
  };
  const copyLink = async (m: Moment) => {
    const url = sourceUrl(tab.url), to = url && (momentUrl(url, m.at) ?? url), name = momentLabel(m.at);
    const ok = !!to && await copyRich({ text: to, html: `<a href="${to.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">${name}</a>` });
    quietToast(ok ? `Link to ${name} copied` : NO_COPY);
  };
  const copyAll = async () => {
    const l = momentList(tab.url, items, 200_000);
    quietToast(await copyRich({ text: l.text, html: l.html }) ? `${l.count === 1 ? "1 moment" : `${l.count} moments`} copied` : NO_COPY);
  };
  const toNotes = () => {
    const l = momentList(tab.url, items), url = sourceUrl(tab.url) ?? undefined;
    if (highlightsToNotes({ title: tab.title, markdown: l.text, url, private: tab.private, kin: citedHighlightsOf(tab, tab.url, tab.private) }) && l.cut) quietToast(`Notes got the first ${l.count} moments. ${l.cut} more didn’t fit.`);
  };
  const closeMenu = () => { const opener = menu?.opener; setMenu(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  const fromMenu = (fn: (m: Moment) => unknown) => () => { const m = menu && items.find((x) => x.id === menu.m.id); closeMenu(); if (m) void fn(m); };

  return (
    <aside ref={rail} class="vm-rail" aria-label="Moments of this video" data-mini-region="moments" data-mini-region-label="Moments">
      <div class="vm-head">
        <h2 class="vm-title">Moments{items.length > 0 && <span class="vm-count num">{items.length}</span>}</h2>
        {items.length > 0 && <IconButton icon="copy" size={14} label="Copy all moments" onClick={() => void copyAll()} />}
        <IconButton icon="x" size={14} label="Close moments" onClick={() => { momentsRail.value = null; }} />
      </div>
      <span ref={keepBtn} class="vm-keep"><Button kind="primary" icon="clock" busy={busy} onClick={() => void keepNow()}>Keep this moment</Button></span>
      {rows.length === 0
        ? <p class="vm-empty">Nothing kept on this page yet. The video goes on while you keep a moment.</p>
        : <ul ref={list} class="vm-list">
          {rows.map((m) => m ? (
            <li key={m.id} data-flip-key={m.id} class="vm-row" data-here={here === m.id ? "" : undefined}>
              <button type="button" class="vm-time num" aria-label={`Go to ${momentLabel(m.at)}`} title={`Go to ${momentLabel(m.at)}. The left and right arrow keys move it by ${STEP_S} seconds.`} onClick={() => void goTo(m)}
                onKeyDown={(e) => {
                  if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault(); e.stopPropagation();
                  void step(m, e.key === "ArrowLeft" ? -STEP_S : STEP_S);
                }}>{momentLabel(m.at)}</button>
              <div class="vm-words">
                {m.said && <p class="vm-said" title={m.said}>{m.said}</p>}
                <NoteLine moment={m} onSave={(t) => setNote(tab, m.id, t)} onDone={() => keepBtn.current?.querySelector("button")?.focus({ preventScroll: true })} />
              </div>
              <IconButton icon="more" size={14} label={`More for ${momentLabel(m.at)}`} haspopup="menu" expanded={menu?.m.id === m.id}
                onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu({ m, ...anchorBelow(opener, MENU_WIDTH), opener }); }} />
            </li>
          ) : (
            <li key="gone" data-flip-key="gone" class="vm-gone" role="status">Removed {gone && momentLabel(gone.m.at)}
              <Button size="sm" kind="ghost" onClick={() => { const g = gone; setGone(null); if (g) void putBack(tab, g.m); }}>Undo</Button></li>
          ))}
        </ul>}
      {tab.private ? <p class="vm-foot vm-private">This tab is private. Its moments go when you close it.</p>
        : items.length > 0 && <div class="vm-foot"><Button icon="note" onClick={toNotes}>Save to Notes</Button></div>}
      <span class="sr-only" role="status">{said}</span>
      {menu && <Popup x={menu.x} y={menu.y} width={MENU_WIDTH} label={`Moment at ${momentLabel(menu.m.at)}`} onClose={closeMenu}>
        <MenuItem icon="left" disabled={menu.m.at === 0} onClick={fromMenu((m) => step(m, -STEP_S))}>{STEP_S} seconds earlier</MenuItem>
        <MenuItem icon="right" onClick={fromMenu((m) => step(m, STEP_S))}>{STEP_S} seconds later</MenuItem>
        <MenuItem icon="link" onClick={fromMenu(copyLink)}>Copy link</MenuItem>
        <MenuSep />
        <MenuItem icon="trash" danger onClick={fromMenu(remove)}>Remove</MenuItem>
      </Popup>}
    </aside>
  );
}

/** The person's own words, one line, written in place: Enter or leaving the line keeps them, Escape puts back what was there. */
function NoteLine({ moment, onSave, onDone }: { moment: Moment; onSave(text: string): Promise<boolean>; onDone(): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const save = async () => {
    const text = draft?.trim();
    // What could not be saved stays in the line, to be tried again.
    if (text === undefined || text === (moment.note ?? "") || await onSave(text)) setDraft(null);
  };
  return <input class="vm-note" aria-label={`Your words for ${momentLabel(moment.at)}`} placeholder="Add your words" maxLength={MOMENT_LIMITS.note} value={draft ?? moment.note ?? ""}
    onInput={(e) => setDraft(e.currentTarget.value)}
    onBlur={() => { if (cancelled.current) { cancelled.current = false; setDraft(null); } else void save(); }}
    onKeyDown={(e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") { e.preventDefault(); onDone(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelled.current = true; onDone(); }
    }} />;
}
