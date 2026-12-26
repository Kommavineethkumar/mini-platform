// "Switch apps" (state/switcher.ts; docs/design/app-switcher.md): over the whole window, every open app as a card with the app itself
// drawn small on it, the one used last first. Type to find one, Enter goes to it. Two cards chosen stand side by side in the tray at the
// foot, where the line between them is dragged, and can be kept as a pair that opens in one press. Under the cards: where you have been.
//
// The field has the keyboard all the while: arrows move the mark over the cards, Space chooses a side while nothing is typed, and the
// key that opened it goes on to the next card. Everything a card's buttons do has a key here, so the buttons are no tab stops.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Empty, Icon, IconButton, Kbd, formatShortcut, gridStep, isApplePlatform, useExit, useFocusScope, useOverlayHold, useScrollEdges } from "@mini/kit";
import { api, type ShellApp } from "../../api/client";
import { announce } from "../../state/announce";
import { canPair, clampShare, keepPair, openPair, pairName, pairOnScreen, pairs, pairSides, pairWith, shareText, SHARE_MIN, sideOf, TOO_NARROW, type Side } from "../../state/appPairs";
import { categoryIcon } from "../../state/launcher";
import { snapshots, snapshotSrc } from "../../state/occlusion";
import { closeOpenApp, showApp, type OpenRow } from "../../state/openApps";
import { applySavedLayout, isLayoutActive } from "../../state/savedLayouts";
import { entries } from "../../state/sidebar";
import { keyShown } from "../../state/shortcuts";
import { SWITCH_APPS } from "../../state/shortcutsModel";
import { appById, openView, toast } from "../../state/store";
import { closedApps, closeSwitcher, matches, mayPicture, recentRows, switcherPick, switcherSteps, viewOf } from "../../state/switcher";
import { beenTo, goToStop } from "../../state/trail";
import { stopWords } from "../../state/trailModel";
import { lockedNow } from "../../state/audience";
import { focusFrontView, focusOrigin, returnFocus } from "../focusReturn";
import { picturesForPanes } from "../../state/zoomDesk";
import { StopIcons } from "../StopIcons";
import { TrailButtons } from "../TrailButtons";
import { PairCard } from "./PairCard";
import { hasFrame, LIVE, useLivePreviews } from "./livePreviews";
import "./switcher.css";

/** What a card stands for: an open app, or one that is not open yet. */
interface Card { appId: string; app: ShellApp; row: OpenRow | null }
const ROWS = 4;
/** The places under the cards, and the pairs above them before the row scrolls. */
const BEEN = 6;
const nativePage = (a: ShellApp): boolean => !!a.manifest.capabilities?.some((c) => c.id === "host.webview");
const onDesktop = (): boolean => !!(window as unknown as { __MINI__?: { desktop?: boolean } }).__MINI__?.desktop;

/** What a card shows when there is no frame to draw: the app's mark, and the first things its own list names. */
function Listed({ c }: { c: Card }) {
  const rows = entries.value.filter((e) => e.appId === c.appId).slice(0, ROWS);
  return (
    <span class="aps-listed" data-bare={rows.length ? undefined : ""}>
      <AppIcon src={api.iconUrl(c.appId)} size={rows.length ? 28 : 44} fallback={categoryIcon(c.app)} />
      {rows.length > 0 && <span class="aps-lines">{rows.map((e) => <span key={e.id} class="aps-line" dir="auto">{e.title}</span>)}</span>}
    </span>
  );
}

/** A native page is not in this document: on the desktop its picture from under the switcher stands in for it. */
function pagePicture(id: string): string | undefined {
  const shots = snapshots.value?.pages;
  const at = shots?.length ? document.querySelector(`[data-frame-slot="${CSS.escape(id)}"]`)?.getBoundingClientRect() : undefined;
  return at && picturesForPanes((shots ?? []).map((p) => ({ id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, src: snapshotSrc(p) })), [{ id, x: at.left, y: at.top, w: at.width, h: at.height }])[id];
}

function Picture({ c }: { c: Card }) {
  const view = c.row ? viewOf(c.appId) : null;
  const may = !!view && mayPicture(view);
  const native = nativePage(c.app) && onDesktop();
  const page = may && native && view ? pagePicture(view.id) : undefined;
  if (page) return <span class="aps-pic"><img src={page} alt="" draggable={false} /></span>;
  if (may && view && !native && hasFrame(view.id)) return <span class="aps-pic" {...{ [LIVE]: view.id }}><Listed c={c} /></span>;
  return <span class="aps-pic"><Listed c={c} /></span>;
}

const stateWords = (r: OpenRow | null): string => (!r ? "Not open" : r.asks ? "Needs you" : r.working ? "Working" : r.front ? "You are here" : r.shown ? "On screen" : "");

interface CardProps { c: Card; on: boolean; side: 0 | 1 | 2; id: string; onGo: () => void; onSide: () => void; onClose: () => void; onPoint: () => void }
function AppCard({ c, on, side, id, onGo, onSide, onClose, onPoint }: CardProps) {
  const name = c.app.manifest.name, said = stateWords(c.row), title = c.row?.title ?? "";
  return (
    <div class="aps-card" data-on={on ? "" : undefined} data-side={side || undefined} data-app={c.appId} onPointerMove={onPoint}>
      {/* biome-ignore lint/a11y/useFocusableInteractive: as below (aria-activedescendant) */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the field has the keyboard for the whole list (role="combobox"), and Enter there does this */}
      <div class="aps-main" id={id} role="option" aria-selected={on} aria-label={[name, title, said, side === 1 ? "chosen for the left" : side === 2 ? "chosen for the right" : ""].filter(Boolean).join(", ")} onClick={(e) => { if (e.altKey || e.shiftKey) onSide(); else onGo(); }}
        onAuxClick={(e) => { if (e.button === 1 && c.row) { e.preventDefault(); onClose(); } }}>
        <Picture c={c} />
        <span class="aps-foot">
          <AppIcon src={api.iconUrl(c.appId)} size={20} fallback={categoryIcon(c.app)} />
          <span class="aps-words">
            <span class="aps-name" dir="auto">{name}</span>
            {title && title !== name && <span class="aps-title" dir="auto">{title}</span>}
          </span>
        </span>
      </div>
      <span class="aps-marks">
        {said && !side && <span class="aps-state" data-tone={c.row?.asks ? "asks" : undefined}>{said}</span>}
        {side > 0 && <span class="aps-state" data-tone="side">{side === 1 ? "Left" : "Right"}</span>}
        {(side > 0 || canPair.value) && <button type="button" class="ib aps-do" tabIndex={-1} aria-label={side ? `Take ${name} out of the pair` : `Put ${name} side by side`} aria-pressed={side > 0} title={side ? "Take out" : "Side by side"} onClick={onSide}><Icon name="beside" size={15} /></button>}
        {c.row && <button type="button" class="ib aps-do aps-x" tabIndex={-1} aria-label={`Close ${name}`} title={`Close ${name}`} onClick={onClose}><Icon name="x" size={14} /></button>}
      </span>
    </div>
  );
}

/** The two sides as they will stand, with the line between them to drag. */
function Tray({ pick, share, setShare, swap, drop, open }: { pick: readonly string[]; share: number; setShare: (n: number) => void; swap: () => void; drop: () => void; open: (keep: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [left, right] = pick;
  const kept = left && right ? pairWith(left, right) : undefined;
  const drag = (e: PointerEvent) => {
    if (e.button) return;
    e.preventDefault();
    const grip = e.currentTarget as HTMLElement, r = box.current?.getBoundingClientRect();
    if (!r) return;
    grip.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => { const at = (ev.clientX - r.left) / r.width; setShare(Math.abs(at - 0.5) < 0.02 ? 0.5 : clampShare(at)); };
    const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up); };
    grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
  };
  const onKey = (e: KeyboardEvent) => {
    const to = e.key === "ArrowLeft" ? share - 0.05 : e.key === "ArrowRight" ? share + 0.05 : e.key === "Home" ? SHARE_MIN : e.key === "End" ? 1 - SHARE_MIN : null;
    if (to === null || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    setShare(clampShare(to));
  };
  const half = (id: string | undefined, empty: string) => {
    const a = id ? appById.value.get(id) : undefined;
    return a ? <><AppIcon src={api.iconUrl(a.id)} size={22} fallback={categoryIcon(a)} /><span class="aps-half-n" dir="auto">{a.manifest.name}</span></> : <span class="aps-half-e">{empty}</span>;
  };
  return (
    <section class="aps-tray" aria-label="Side by side">
      <div ref={box} class="aps-stage" style={{ "--aps-share": `${share * 100}%` }}>
        <div class="aps-half" data-full={left ? "" : undefined}>{half(left, "Choose an app")}</div>
        <div class="aps-half" data-full={right ? "" : undefined}>{half(right, "Choose the other app")}</div>
        {right && (
          // biome-ignore lint/a11y/useSemanticElements: a window splitter a person can move, not a thematic break
          <div class="aps-grip" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Width of the left app" aria-valuemin={SHARE_MIN * 100} aria-valuemax={(1 - SHARE_MIN) * 100} aria-valuenow={Math.round(share * 100)} aria-valuetext={shareText(share)}
            onPointerDown={drag as never} onKeyDown={onKey as never} onDblClick={() => setShare(0.5)}><i /></div>
        )}
      </div>
      <div class="aps-tray-t">
        <span class="aps-tray-n">{right ? pairName(left as string, right) : "Side by side"}</span>
        <span class="aps-tray-s num">{right ? shareText(share) : "Press a second card, or Space on it."}</span>
      </div>
      <span class="aps-grow" />
      {right && <Button size="sm" kind="ghost" onClick={swap}>Swap sides</Button>}
      <Button size="sm" kind="ghost" onClick={drop}>Cancel</Button>
      {right && !kept && <Button size="sm" icon="pin" onClick={() => open(true)}>Open and keep</Button>}
      <Button size="sm" kind="primary" disabled={!right} onClick={() => open(false)}>Open side by side</Button>
    </section>
  );
}

export function Switcher() {
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), grid = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<string[]>(() => (switcherPick.peek() ? [switcherPick.peek() as string] : []));
  const [share, setShare] = useState(0.5);
  const open: Card[] = recentRows.value.flatMap((row) => { const app = appById.value.get(row.appId); return app && matches(q, `${row.name} ${row.title}`) ? [{ appId: row.appId, app, row }] : []; });
  const more: Card[] = closedApps(q).map((app) => ({ appId: app.id, app, row: null }));
  const cards = [...open, ...more];
  // The mark starts on the app before this one, so the key and Enter go back to it, as switching windows does.
  const [mark, setMark] = useState<string | null>(null);
  const first = !q.trim() && open.length > 1 && open[0]?.row?.front ? 1 : 0;
  const found = cards.findIndex((c) => c.appId === mark);
  const at = found >= 0 ? found : Math.min(first, cards.length - 1);
  const cur = cards[at];

  const opener = useRef<HTMLElement | null>(null), wentOn = useRef(false);
  useLayoutEffect(() => {
    opener.current = focusOrigin();
    input.current?.focus();
    return () => { if (wentOn.current) focusFrontView(); else returnFocus(opener.current); };
  }, []);
  useExit(root);
  useOverlayHold("launcher"); // native pages are swapped for pictures while it is up
  useLivePreviews(root, list);
  useScrollEdges(list, cards.length);
  useEffect(() => { if (lockedNow.value) closeSwitcher(); }, [lockedNow.value]);
  // Escape first clears what is typed, then lets go of what is chosen, then closes.
  useFocusScope(root, { onEscape: () => { if (q) { setQ(""); input.current?.focus(); } else if (pick.length) setPick([]); else closeSwitcher(); }, trap: true, autofocus: false, restore: false });
  useLayoutEffect(() => { document.getElementById(`aps-o-${cur?.appId}`)?.closest(".aps-card")?.scrollIntoView({ block: "nearest" }); }, [cur?.appId]);

  const go = (c: Card | undefined) => {
    if (!c) return;
    wentOn.current = true;
    closeSwitcher();
    if (c.row) showApp(c.appId); else openView({ appId: c.appId });
  };
  const close = (c: Card | undefined) => {
    if (!c?.row) return;
    setPick((p) => p.filter((id) => id !== c.appId));
    const beside = cards[at + 1] ?? cards[at - 1];
    if (c === cur) setMark(beside?.appId ?? null);
    closeOpenApp(c.appId);
  };
  const side = (c: Card | undefined) => {
    if (!c) return;
    if (!canPair.peek()) { toast(TOO_NARROW, { icon: "warn" }); return; }
    const has = pick.includes(c.appId);
    const next = has ? pick.filter((id) => id !== c.appId) : pick.length < 2 ? [...pick, c.appId] : [pick[0] as string, c.appId];
    setPick(next);
    setMark(c.appId);
    const kept = next.length === 2 ? pairWith(next[0] as string, next[1] as string) : undefined;
    announce(has ? `${c.app.manifest.name} taken out.` : next.length === 1 ? `${c.app.manifest.name} is on the left. Choose the other app.` : `${pairName(next[0] as string, next[1] as string)}${kept ? ", kept already" : ""}. Enter opens them side by side.`);
  };
  const openBoth = (left: string | undefined, right: string | undefined, keep: boolean) => {
    const a = left ? sideOf(left) : null, b = right ? sideOf(right) : null;
    if (!a || !b) return;
    wentOn.current = true;
    closeSwitcher();
    if (!openPair(a, b, share)) { toast("One of these apps can't open in a pane.", { icon: "warn" }); return; }
    if (keep) { keepPair(a, b, share); announce("Kept as a pair."); }
  };
  /** Beside the app in front, in one press. */
  const besideFront = (c: Card | undefined) => {
    const front = open.find((x) => x.row?.front) ?? recentRows.peek().flatMap((r) => (r.front ? [{ appId: r.appId }] : []))[0];
    if (!c) return;
    if (!canPair.peek()) { toast(TOO_NARROW, { icon: "warn" }); return; }
    if (!front || front.appId === c.appId) side(c); else openBoth(front.appId, c.appId, false);
  };

  // The key that opened it: the next card each time. When it was held down for that, letting go of it goes there, as Alt+Tab does.
  const steps = switcherSteps.value, seen = useRef(steps), held = useRef(false);
  const move = (to: number) => { const c = cards[(to + cards.length) % (cards.length || 1)]; if (c) setMark(c.appId); };
  useEffect(() => { if (steps === seen.current) return; seen.current = steps; held.current = true; move(at + 1); }, [steps]);
  const curNow = useRef(cur);
  curNow.current = cur;
  useEffect(() => {
    const up = (e: KeyboardEvent) => { if (!held.current || !["Alt", "Control", "Meta"].includes(e.key)) return; held.current = false; go(curNow.current); };
    const lost = () => { held.current = false; };
    window.addEventListener("keyup", up); window.addEventListener("blur", lost);
    return () => { window.removeEventListener("keyup", up); window.removeEventListener("blur", lost); };
  }, []);

  const mac = isApplePlatform();
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const n = mod && !e.altKey && !e.shiftKey ? /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1] : undefined;
    if (n) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) go(cards[Number(n) - 1]); return; }
    if (e.target !== input.current || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) besideFront(cur);
      else if (pick.length === 2) openBoth(pick[0], pick[1], false);
      else if (pick.length === 1) { if (cur && cur.appId !== pick[0]) side(cur); }
      else go(cur);
    } else if (e.key === " " && !q && !e.shiftKey) { e.preventDefault(); side(cur); }
    else if (e.key === "Delete" && !q) { e.preventDefault(); close(cur); }
    else if (["ArrowDown", "ArrowUp"].includes(e.key) || (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) && !q)) {
      if (e.shiftKey) return;
      e.preventDefault();
      const rects = [...(root.current?.querySelectorAll<HTMLElement>(".aps-card") ?? [])].map((x) => x.getBoundingClientRect());
      const to = gridStep(e.key, at, cards.length, { rects, rtl: grid.current ? getComputedStyle(grid.current).direction === "rtl" : false });
      if (to !== null) move(to);
    }
  };

  const here = pairOnScreen.value;
  const kept = pairs.value.filter((s) => { const [a, b] = pairSides(s); return appById.value.has(a.appId) && appById.value.has(b.appId) && matches(q, s.name); });
  const unkept = here && !pairWith(here.left.appId, here.right.appId) && !q ? here : null;
  // A place that only names an app whose card is above says nothing new.
  const been = q ? [] : beenTo(BEEN * 2).filter(({ stop }) => stop.panes.length > 1 || !recentRows.value.some((r) => r.appId === stop.panes[0]?.appId && (!stop.panes[0]?.title || stop.panes[0].title === stop.panes[0].app || stop.panes[0].title === r.title))).slice(0, BEEN);
  const card = (c: Card) => (
    <AppCard key={c.appId} c={c} id={`aps-o-${c.appId}`} on={c === cur} side={(pick.indexOf(c.appId) + 1) as 0 | 1 | 2} onPoint={() => { if (mark !== c.appId) setMark(c.appId); }}
      onGo={() => { if (pick.length === 1 && pick[0] !== c.appId) side(c); else go(c); }} onSide={() => side(c)} onClose={() => close(c)} />
  );
  const asSide = (i: { appId: string; viewId: string; params?: unknown }): Side => ({ appId: i.appId, viewId: i.viewId, params: i.params });
  const key = keyShown(SWITCH_APPS);
  return (
    <div ref={root} class="aps" role="dialog" aria-modal="true" aria-label="Switch apps" data-tray={pick.length ? "" : undefined} onKeyDown={onKey as never}>
      <header class="aps-head">
        <TrailButtons always onGo={() => { wentOn.current = true; closeSwitcher(); }} />
        <div class="aps-field">
          <Icon name="search" size={15} />
          <input ref={input} value={q} onInput={(e) => { setQ(e.currentTarget.value); setMark(null); }} placeholder={pick.length === 1 ? "Choose the other app" : "Switch to…"} aria-label="Find an app" autocomplete="off" spellcheck={false}
            role="combobox" aria-expanded="true" aria-controls="aps-list" aria-autocomplete="list" aria-activedescendant={cur ? `aps-o-${cur.appId}` : undefined} />
          {key && !q && <Kbd>{formatShortcut(key)}</Kbd>}
        </div>
        <IconButton icon="x" label="Close" onClick={closeSwitcher} />
      </header>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: as below */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a press beside the cards closes, as Escape does */}
      <div ref={list} class="aps-body mini-scroll-fade" onClick={(e) => { if (e.target instanceof Element && !e.target.closest("button, .aps-card, .aps-pair, .aps-been")) closeSwitcher(); }}>
        <div class="aps-in" data-few={recentRows.value.length <= 4 ? "" : undefined}>
          {(kept.length > 0 || unkept) && (
            <section class="aps-sec" aria-labelledby="aps-pairs">
              <h2 id="aps-pairs">Pairs</h2>
              <div class="aps-pairs">
                {kept.map((s) => <PairCard key={s.id} s={s} active={isLayoutActive(s)} disabled={!canPair.value} onOpen={() => { wentOn.current = true; closeSwitcher(); applySavedLayout(s.id); }} />)}
                {unkept && (
                  <button type="button" class="aps-pair aps-pair-new" onClick={() => { const s = keepPair(asSide(unkept.left), asSide(unkept.right), unkept.share); if (s) { announce(`${s.name} is kept as a pair.`); input.current?.focus(); } }}>
                    <Icon name="plus" size={15} /><span>Keep {pairName(unkept.left.appId, unkept.right.appId)}</span>
                  </button>
                )}
              </div>
            </section>
          )}
          <div id="aps-list" role="listbox" aria-label="Apps">
            {open.length > 0 && <section class="aps-sec" aria-label="Open apps"><div class="aps-h" aria-hidden="true">Open apps</div><div ref={grid} class="aps-grid" data-n={Math.min(open.length, 4)}>{open.map(card)}</div></section>}
            {more.length > 0 && <section class="aps-sec" aria-label="Not open"><div class="aps-h" aria-hidden="true">Not open</div><div class="aps-grid aps-small">{more.map(card)}</div></section>}
          </div>
          {!cards.length && (q
            ? <Empty icon="search" title={`Nothing matches "${q.trim()}"`} sub="Try the app's name, or a word from what it shows." />
            : <Empty icon="layers" title="No apps are open" sub="Type an app's name to open one." />)}
          {been.length > 0 && (
            <section class="aps-sec" aria-labelledby="aps-been">
              <h2 id="aps-been">Where you've been</h2>
              <div class="aps-beens">
                {been.map(({ stop, index }) => (
                  <button key={index} type="button" class="aps-been" title={stopWords(stop)} onClick={() => { wentOn.current = true; closeSwitcher(); goToStop(index); }}>
                    <StopIcons s={stop} />
                    <span class="t" dir="auto">{stop.panes.length === 1 ? stop.panes[0]?.title || stop.panes[0]?.app : stopWords(stop)}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
      {pick.length > 0
        ? <Tray pick={pick} share={share} setShare={setShare} swap={() => { setPick(([a, b]) => [b as string, a as string]); setShare(clampShare(1 - share)); }} drop={() => { setPick([]); input.current?.focus(); }} open={(keep) => openBoth(pick[0], pick[1], keep)} />
        : (
          <footer class="aps-keys">
            {cur && <span><Kbd>{formatShortcut("Enter")}</Kbd> {cur.row ? "go to it" : "open it"}</span>}
            {cur && !q && canPair.value && <span><Kbd>{formatShortcut("Space")}</Kbd> choose for side by side</span>}
            {cur && canPair.value && !cur.row?.front && recentRows.value.some((r) => r.front) ? <span><Kbd>{formatShortcut("Shift+Enter")}</Kbd> beside this app</span> : null}
          </footer>
        )}
    </div>
  );
}
