// Quick look (Labs): one thing, large, over the list. The arrow keys go to the next and the one before, and the key that opened it, or
// Escape, closes it with the keyboard back in the list.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, formatShortcut, Icon, IconButton, useExit, useFocusScope, useOverlayHold } from "@mini/kit";
import { fileIcon, fileTone, formatBytes, relativeTime } from "../core";
import { MAX_PICTURE_BYTES } from "../previews/pictures";
import { Details, Mark } from "./Details";
import { kindWords, nameOf, sortOf, type LookItem } from "./item";
import { Stage } from "./Stage";
import { idOf } from "./useFacts";
import { readAhead } from "./usePic";
import { count, placeWords } from "./words";
import type { Zoomer } from "./ZoomPicture";

export interface QuickLookProps {
  items: readonly LookItem[]; at: number; onAt: (at: number) => void;
  /** These were picked, so they are a set of their own. */ several: boolean;
  workspace: string | undefined;
  details: boolean; onDetails: (on: boolean) => void;
  onClose: () => void;
  /** Go to it in Files: a folder opens, a file opens in the preview. */ onOpen: (item: LookItem) => void;
  /** Show a file that is named on a page or in the facts. */ onShow: (path: string) => void;
  about: (path: string) => (() => void) | undefined;
  /** Whether the place it was opened from still has the keyboard's place. */ mayRestore: () => boolean;
}

/** So many are drawn in the strip to each side of the one that shows. */
const STRIP = 24, LINE = 72;
const OWN_KEYS = "input, textarea, select, video, audio, [contenteditable]:not([contenteditable=false])";
/** What scrolls in the large view, if anything does. */
function scrollerIn(stage: HTMLElement | null): HTMLElement | undefined {
  for (const el of stage?.querySelectorAll<HTMLElement>("[data-scroll], .pv-scroll, .pv.kd *, .pv.kd") ?? []) if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  return undefined;
}

export function QuickLook(p: QuickLookProps): JSX.Element {
  const { items, workspace } = p, at = Math.min(p.at, items.length - 1);
  const [beside, setBeside] = useState<{ item: LookItem; from: LookItem }>(), here = items[at] as LookItem, item = beside?.item ?? here;
  const root = useRef<HTMLElement>(null), back = useRef<HTMLDivElement>(null), stage = useRef<HTMLElement>(null), strip = useRef<HTMLElement>(null), zoomer = useRef<Zoomer>(null);
  const close = useRef(p.onClose);
  close.current = p.onClose;
  useFocusScope(root, { trap: true, onEscape: () => close.current(), first: [".look-stage"], mayRestore: p.mayRestore });
  useOverlayHold("quick-look");
  useExit(root); useExit(back);

  const id = idOf(item), first = useRef(true);
  const go = (to: number) => { const next = Math.min(items.length - 1, Math.max(0, to)); if (beside) setBeside(undefined); if (next !== at) p.onAt(next); };
  // What had the keyboard may have gone with the one before: the keys go on from the large view.
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    const on = document.activeElement;
    if (!root.current?.contains(on) || (on as HTMLButtonElement).disabled) stage.current?.focus({ preventScroll: true });
  }, [id]);
  useLayoutEffect(() => {
    const box = strip.current, on = box?.querySelector<HTMLElement>("[aria-current]");
    if (box && on) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  }, [at, items.length]);
  // The pictures next in line are read ahead, so the next one is there when the key is pressed.
  useEffect(() => {
    const timer = setTimeout(() => { for (const next of [items[at + 1], items[at - 1]]) if (next && sortOf(next) === "picture" && !next.blocked && next.size > 0 && next.size <= MAX_PICTURE_BYTES) readAhead(next); }, 200);
    return () => clearTimeout(timer);
  }, [at, items]);

  const onKey = (e: KeyboardEvent) => {
    const el = e.target as Element, mod = e.metaKey || e.ctrlKey, key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.isComposing || e.keyCode === 229) return;
    if (mod && !e.altKey && !e.shiftKey && key === "y") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) p.onClose(); return; }
    // Files' own keys for finding a file wait until this is closed.
    if ((key === "/" && !mod) || (mod && key === "p")) { if (!el.closest(OWN_KEYS)) { e.preventDefault(); e.stopPropagation(); } return; }
    if (e.defaultPrevented || mod || e.altKey || el.closest(OWN_KEYS)) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === " ") { if (el.closest("button, a, summary, [role=slider]")) return; done(); if (!e.repeat) p.onClose(); return; }
    if (zoomer.current?.key(e)) { done(); return; }
    if (key === "ArrowRight" || key === "ArrowLeft") { done(); go(at + (key === "ArrowRight" ? 1 : -1)); return; }
    if (key === "i" && !e.shiftKey) { done(); if (!e.repeat) p.onDetails(!p.details); return; }
    if (key === "Enter" && !el.closest("button, a, summary")) { done(); if (!e.repeat) p.onOpen(item); return; }
    if (key === "Backspace" && beside) { done(); setBeside(undefined); return; }
    if (!/^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/.test(key)) return;
    // A page that is longer than the window scrolls. Anything else has no up and down of its own, so these go on through the list.
    const box = el.closest(".look-side") ? undefined : scrollerIn(stage.current);
    if (el.closest(".look-side")) return;
    done();
    if (!box) { go(key === "Home" ? 0 : key === "End" ? items.length - 1 : at + (/Down$/.test(key) ? 1 : -1)); return; }
    const page = box.clientHeight * 0.9, by = { ArrowUp: -LINE, ArrowDown: LINE, PageUp: -page, PageDown: page, Home: -box.scrollHeight, End: box.scrollHeight }[key] ?? 0;
    box.scrollBy({ top: by });
  };
  /** A press with the pointer leaves the keyboard on the large view, so that Space still closes it. */
  const press = (work: () => void) => (e: MouseEvent) => { work(); if (e.detail) stage.current?.focus({ preventScroll: true }); };

  /** Nor does a press on a player keep the arrow keys. With Tab it takes the keyboard, and then they are its own. */
  const player = (e: MouseEvent) => { if (e.detail && (e.target as Element).closest("video, audio")) stage.current?.focus({ preventScroll: true }); };

  const name = nameOf(item.path), many = items.length > 1, from = Math.max(0, at - STRIP), about = p.about(item.path);
  const sub = [kindWords(item), item.kind === "file" ? formatBytes(item.size) : "", relativeTime(item.mtime) && `Changed ${relativeTime(item.mtime)}`].filter(Boolean).join(" · ");
  return <div ref={back} class="look-back" onPointerDown={(e) => { if (e.target === e.currentTarget && !e.button) p.onClose(); }}>
    <section ref={root} class={`look-win${p.details ? " with-side" : ""}`} role="dialog" aria-modal="true" aria-label={`Quick look at ${name}`} tabIndex={-1} data-mini-region="quick-look" data-mini-region-label="Quick look" onKeyDown={onKey}>
      <header class="look-head">
        {beside ? <IconButton icon="left" label={`Back to ${nameOf(beside.from.path)}`} onClick={press(() => setBeside(undefined))} /> : <span class={`ficon tone-${item.blocked ? "blocked" : fileTone({ kind: item.kind, name })}`} aria-hidden="true"><Icon name={item.blocked ? "lock" : fileIcon({ kind: item.kind, name })} size={16} /></span>}
        <div class="look-title"><h2 title={item.path}>{name}</h2><span>{sub}</span></div>
        {many && !beside && <div class="look-pager">
          <IconButton icon="left" size={14} label="The one before" shortcut="←" disabled={at === 0} onClick={press(() => go(at - 1))} />
          <span class="look-count" title={p.several ? "Of the ones you picked" : `In ${placeWords(here.path)}`}>{count(at + 1)} of {count(items.length)}{p.several && <small> picked</small>}</span>
          <IconButton icon="right" size={14} label="Next" shortcut="→" disabled={at === items.length - 1} onClick={press(() => go(at + 1))} /></div>}
        <IconButton icon="sidepanel" label={p.details ? "Hide details" : "Show details"} shortcut="I" pressed={p.details} onClick={press(() => p.onDetails(!p.details))} />
        <Button size="sm" kind="primary" title={`${item.kind === "dir" ? "Go into the folder" : "Open it in Files"} (${formatShortcut("Enter")})`} onClick={() => p.onOpen(item)}>Open</Button>
        <IconButton icon="x" label="Close" shortcut="Space" onClick={p.onClose} />
      </header>
      <span class="sr-only" role="status">{`${name}, ${kindWords(item)}${many && !beside ? `, ${at + 1} of ${items.length}` : ""}`}</span>
      <div class="look-body">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: it only gives the arrow keys back after a press with the pointer. */}
        <section ref={stage} class="look-stage" tabIndex={-1} aria-label={name} data-sort={sortOf(item)} onClick={player}>
          <Stage key={id} item={item} zoomer={zoomer} open={p.onShow} look={(next) => setBeside({ item: next, from: item })} />
        </section>
        {p.details && <aside class="look-side mini-scroll-fade" aria-label={`Details of ${name}`}><h3 class="look-side-head">Details</h3><Details target={{ kind: "one", item }} workspace={workspace} show={p.onShow} about={about} plain /></aside>}
      </div>
      {many && <nav ref={strip} class="look-strip" aria-label={p.several ? "The ones you picked" : "Everything in the list"}>
        {items.slice(from, at + STRIP + 1).map((one, i) => <button key={one.path} type="button" tabIndex={-1} aria-current={from + i === at ? "true" : undefined} aria-label={nameOf(one.path)} title={nameOf(one.path)} onClick={press(() => go(from + i))}><Mark item={one} size={44} draw={Math.abs(from + i - at) < 14} /></button>)}
      </nav>}
    </section>
  </div>;
}
