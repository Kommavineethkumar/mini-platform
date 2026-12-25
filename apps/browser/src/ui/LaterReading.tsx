// A page of the Read later list, read from its saved copy: Reader's own article view over the words kept on this device, so it works
// without the internet. A quiet bar above it says when the copy was saved, and has the way back, the page itself and "Mark as
// read". It opens where the person stopped, keeps the place as they read, and at the end offers "Mark as read" without doing it.
import type { Ref } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, IconButton, useDelayed } from "@mini/kit";
import { LATER_END, laterArticle, type LaterCopy, type LaterPlace } from "../core/laterCopy";
import { isWaiting, savedWords, setLaterCopy, type LaterItem } from "../core/readLater";
import { loadLaterCopy } from "../laterCopies";
import { changeReadLater, keepLaterPlace, shownName } from "../readLater";
import { Popup, anchorBelow } from "./common";
import { readProgress } from "./reader-progress";
import { ReaderControls, ReaderView, type ReaderPrefs } from "./Reader";
import type { ReaderLinks } from "./ReaderLink";

/** Reader's look, shared with Reader over a page, and whether passages can be marked (Labs, never in a private tab). */
export interface LaterReader { prefs: ReaderPrefs; onPrefs(p: ReaderPrefs): void; gather?: boolean }

/** How long the page must rest before the place is kept: once per pause, not once per notch of the wheel. */
const PLACE_MS = 700;

/** Where the view stands in the article: the block at its top edge, and how much of that block has gone past. */
export function placeNow(scroller: HTMLElement): LaterPlace {
  const top = scroller.getBoundingClientRect().top;
  const done = Math.round(readProgress(scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight) * 1000) / 1000;
  if (scroller.scrollTop <= 0) return { block: 0, into: 0, done: 0 };
  for (const el of scroller.querySelectorAll<HTMLElement>("[data-b],[data-tb]")) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= top || !r.height) continue;
    return { block: Number(el.dataset.b ?? el.dataset.tb), into: Math.round(Math.max(0, Math.min(1, (top - r.top) / r.height)) * 1000) / 1000, done };
  }
  return { block: 0, into: 0, done };
}

/** Bring the view back to a kept place. A place at the end starts over: there is nothing left to carry on with. */
export function goToPlace(scroller: HTMLElement, place: LaterPlace | undefined): boolean {
  if (!place || place.done <= 0 || place.done >= LATER_END) return false;
  const el = scroller.querySelector<HTMLElement>(`[data-b="${place.block}"],[data-tb="${place.block}"]`);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  scroller.scrollTop += r.top - scroller.getBoundingClientRect().top + place.into * r.height;
  return true;
}

export function LaterReading({ box, item, reader, onBack, onOpen, onMark, keepPlace = true }: {
  /** The whole view, for whoever opened it. */ box?: Ref<HTMLDivElement>;
  item: LaterItem; reader: LaterReader; onBack(): void;
  /** Open an address on the web: the page itself, or a link in it. */
  onOpen(url: string): void;
  onMark(read: boolean): Promise<boolean>; keepPlace?: boolean;
}) {
  const [copy, setCopy] = useState<LaterCopy | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const name = shownName(item), read = !isWaiting(item);
  useEffect(() => {
    let on = true;
    setFailed(false); setCopy(undefined);
    loadLaterCopy(item.id).then((c) => {
      if (!on) return;
      setCopy(c);
      // The row says there is a copy and there is none: it opens on the web from now on.
      if (!c) void changeReadLater((s) => setLaterCopy(s, item.id, null)).catch(() => {});
    }, () => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [item.id, asked]);
  const article = useMemo(() => copy && laterArticle(copy, name), [copy]);
  const links = useMemo<ReaderLinks>(() => ({ open: onOpen }), []);
  const gather = useMemo(() => (reader.gather && article ? { url: article.url, title: article.title } : undefined), [reader.gather, article]);

  const paper = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(false);
  const start = useRef(item.place);
  useLayoutEffect(() => {
    const el = paper.current?.querySelector<HTMLElement>(".reader");
    if (!el || !article) return;
    goToPlace(el, start.current);
    el.focus({ preventScroll: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const keep = () => {
      if (timer === undefined) return;
      clearTimeout(timer); timer = undefined;
      if (el.isConnected && el.clientHeight > 0) void keepLaterPlace(item.id, placeNow(el));
    };
    const onScroll = () => {
      // A page that fits the window has no end to come to; its "Mark as read" is in the bar.
      setAtEnd(el.scrollHeight > el.clientHeight + 1 && readProgress(el.scrollTop, el.scrollHeight, el.clientHeight) >= LATER_END);
      if (!keepPlace) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(keep, PLACE_MS);
    };
    const onHide = () => { if (document.visibilityState === "hidden") keep(); };
    el.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onHide);
    addEventListener("pagehide", keep);
    return () => { keep(); el.removeEventListener("scroll", onScroll); document.removeEventListener("visibilitychange", onHide); removeEventListener("pagehide", keep); };
  }, [article]);

  // The offer at the end: once pressed it says so, with the way back, until the person scrolls away or leaves.
  const [marked, setMarked] = useState(false);
  const offer = useRef<HTMLDivElement>(null);
  const mark = async (to: boolean, fromOffer = false) => {
    if (!await onMark(to)) return;
    setMarked(to && fromOffer);
    if (fromOffer) requestAnimationFrame(() => offer.current?.querySelector("button")?.focus({ preventScroll: true }));
  };
  const [look, setLook] = useState<{ x: number; y: number; opener: HTMLElement } | null>(null);
  const closeLook = () => { const opener = look?.opener; setLook(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  const slow = useDelayed(copy === undefined && !failed);
  const saved = copy ? lowerFirst(savedWords(copy.savedAt, Date.now())) : "";
  return (
    <div ref={box} class="rl-read" data-testid="later-reading">
      <div class="rl-bar" role="toolbar" aria-label="Saved page">
        <Button size="sm" kind="ghost" icon="left" label="Back to Read later" onClick={onBack}>Read later</Button>
        <span class="rl-when" title={copy?.cut ? "This page is very long, so only its first part was saved." : undefined}>{copy ? (copy.cut ? `First part only, saved ${saved}` : `Saved copy from ${saved}`) : ""}</span>
        {article && <IconButton icon="sliders" label="Reader appearance" haspopup="dialog" expanded={!!look}
          onClick={(e) => { const opener = e.currentTarget as HTMLElement; setLook(look ? null : { ...anchorBelow(opener, 280), opener }); }} />}
        {article && <Button size="sm" kind="ghost" icon={read ? "undo" : "check"} label={read ? "Mark as unread" : "Mark as read"} title={read ? "Mark as unread" : "Mark as read"} onClick={() => void mark(!read)}><span class="rl-word">{read ? "Mark as unread" : "Mark as read"}</span></Button>}
        <Button size="sm" icon="globe" label="Open the page" title="Open the page" onClick={() => onOpen(item.url)}><span class="rl-word">Open the page</span></Button>
      </div>
      <div class="rl-paper" ref={paper}>
        {article && <ReaderView key={item.id} article={article} prefs={reader.prefs} gather={gather} links={links} onOpenPage={(u) => onOpen(u)} />}
        {slow && <p class="rl-note" role="status">Opening the saved copy…</p>}
        {failed && <div class="rl-note"><p role="alert">Couldn’t open the saved copy.</p><Button size="sm" onClick={() => setAsked((n) => n + 1)}>Try again</Button></div>}
        {copy === null && <Empty icon="book" title="This page has no saved copy" sub="Its words are not on this device, so it opens on the web." action={<Button size="sm" onClick={() => onOpen(item.url)}>Open the page</Button>} />}
        <div class="rl-end" ref={offer} role="status">
          {atEnd && marked && read && <div class="rl-end-card"><span>Marked as read.</span><Button size="sm" kind="ghost" onClick={() => void mark(false, true)}>Undo</Button></div>}
          {atEnd && !read && <div class="rl-end-card"><span>You reached the end.</span><Button size="sm" onClick={() => void mark(true, true)}>Mark as read</Button></div>}
        </div>
      </div>
      {look && <Popup label="Reader appearance" role="dialog" x={look.x} y={look.y} width={280} onClose={closeLook}>
        <fieldset class="rd-panel" aria-label="Reader appearance"><legend>Reader appearance</legend><ReaderControls prefs={reader.prefs} onChange={reader.onPrefs} /></fieldset>
      </Popup>}
    </div>
  );
}

/** "Yesterday" inside a sentence. A date ("Nov 20") keeps its capital. */
const lowerFirst = (s: string) => (/^(Today|Yesterday)$/.test(s) ? s.toLowerCase() : s);
