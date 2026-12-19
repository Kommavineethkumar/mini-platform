// Downloads land (Labs, browse.html#downloads-land): the strip at the bottom of the pane where a finished download lands as a
// card, and the shelf of recent ones. A card can be dragged into another pane or app (it carries the file's location, never the
// address it came from), a PDF can be opened in Reader with the existing `open.file` intent, and the location can be copied:
// every drag has buttons beside it. Nothing is opened or run on its own. The strip sits in the pane's flow under the page, so
// it never covers a native page. With the Labs switch off it draws nothing.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { canOpenInReader, nameWarning, sourceLine, type Download } from "../core/downloads";
import { MAX_LANDED, SETTLE_MS, cardLine, dragPayload, kindOf } from "../core/landing";
import { closeStrip, downloadsLandOn, landed, landingRetirementEpoch, openShelf, settle, shelf, shelfHistory, shelfOpen, shelfRemovalsKnown, takeOffShelf } from "../landing";
import { openDownloadInReader, openingDownloads, reviewedDownload } from "../live";
import { downloadOriginOf } from "../askWhere";
import { downloadOriginLine } from "../core/askDownload";
import { copyText } from "../tabActions";
import { mini } from "../mini";

export function DownloadLanding() {
  const on = downloadsLandOn.value;
  const cards = landed.value;
  const open = shelfOpen.value;
  const onShelf = shelf.value;
  const history = shelfHistory.value;
  const strip = useRef<HTMLElement>(null);
  const fullStrip = useRef<{ area: HTMLElement; cards: readonly Download[]; epoch: number }>();
  const retryAnchor = useRef<HTMLButtonElement>();
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const held = hovered || focusWithin;
  const oldest = cards[cards.length - 1]?.id;

  // The oldest landed card settles onto the shelf after a while, but never while the pointer or focus is on the strip.
  useEffect(() => {
    if (!on || !oldest || held) return;
    const t = setTimeout(() => settle(oldest), SETTLE_MS);
    return () => clearTimeout(t);
  }, [on, oldest, held, cards.length]);

  const drawn = on && (cards.length > 0 || open);
  useEffect(() => { if (!drawn) setHovered(false); }, [drawn]);
  const full = on && !open && cards.length === MAX_LANDED;
  const epoch = landingRetirementEpoch();
  const previous = fullStrip.current;
  const displaced = previous?.cards[MAX_LANDED - 1];
  let lostFocus: { area: HTMLElement; control: HTMLElement } | undefined;
  if (full && previous && previous.area === strip.current && previous.epoch === epoch && displaced &&
      !previous.cards.some(d => d.id === cards[0]?.id) &&
      cards.every((d, i) => i === 0 || d.id === previous.cards[i - 1]?.id) && onShelf.includes(displaced)) {
    // Read the active control while the old strip still exists; a newer focus never belongs to this handoff.
    const active = previous.area.ownerDocument.activeElement;
    if (active instanceof HTMLElement && previous.area.contains(active) &&
        active.closest<HTMLElement>(".dll-card.fresh")?.dataset.download === displaced.id) {
      lostFocus = { area: previous.area, control: active };
    }
  }
  // Removing a focused card or its action need not dispatch blur, even if the strip stays open.
  useLayoutEffect(() => {
    const area = strip.current;
    fullStrip.current = full && area ? { area, cards, epoch } : undefined;
    if (area && lostFocus?.area === area && area.isConnected && !lostFocus.control.isConnected &&
        landingRetirementEpoch() === epoch && downloadsLandOn.peek() && !shelfOpen.peek() &&
        area.ownerDocument.hasFocus() &&
        area.ownerDocument.activeElement === area.ownerDocument.body) {
      area.querySelector<HTMLButtonElement>(".dll-shelf-toggle")?.focus({ preventScroll: true });
    }
    if (focusWithin && !area?.contains(area.ownerDocument.activeElement)) setFocusWithin(false);
  });
  useLayoutEffect(() => {
    const anchor = retryAnchor.current;
    if (!anchor || (drawn && open && history === "loading")) return;
    retryAnchor.current = undefined;
    if (drawn && open && history === "unavailable" && anchor.isConnected &&
        anchor.ownerDocument.activeElement === anchor) {
      strip.current?.querySelector<HTMLButtonElement>(".dll-retry")?.focus({ preventScroll: true });
    }
  }, [drawn, open, history]);
  const retry = (e: MouseEvent) => {
    if (!shelfOpen.peek() || shelfHistory.peek() !== "unavailable") return;
    const trigger = e.currentTarget;
    if (trigger instanceof HTMLButtonElement && strip.current?.contains(trigger) &&
        trigger.ownerDocument.activeElement === trigger) {
      const anchor = strip.current.querySelector<HTMLButtonElement>(".dll-shelf-toggle");
      retryAnchor.current = anchor ?? undefined;
      anchor?.focus({ preventScroll: true });
    }
    void openShelf();
  };
  if (!drawn) return null;
  const removalsKnown = shelfRemovalsKnown.value;
  const rest = open && removalsKnown ? onShelf.filter((d) => !cards.some((c) => c.id === d.id)) : [];
  const count = removalsKnown ? onShelf.length : 0;
  return (
    <section ref={strip} class="dl-land" role="region" aria-label="Downloads that landed" data-mini-region="downloads-land" data-mini-region-label="Downloads that landed"
      onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocusWithin(true)} onBlurCapture={(e) => {
        if (retryAnchor.current === e.target) retryAnchor.current = undefined;
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setFocusWithin(false);
      }}>
      <div class="dll-row" role="list">
        {cards.map((d) => <LandCard key={d.id} d={d} fresh />)}
        {rest.map((d) => <LandCard key={d.id} d={d} />)}
        {open && history === "loading" && <span class="dll-empty" role="status">Loading the download shelf…</span>}
        {open && history === "unavailable" && <div class="dll-empty">
          <span role="alert">Couldn’t load the download shelf.</span>
          <Button class="dll-retry" size="sm" kind="ghost" onClick={retry}>Retry shelf</Button>
        </div>}
        {open && history === "ready" && !cards.length && !rest.length && <span class="dll-empty">The shelf is empty. Finished downloads land here.</span>}
      </div>
      <div class="dll-side">
        <Button class="dll-shelf-toggle" size="sm" kind="ghost" icon="box" expanded={open} onClick={() => { if (open) shelfOpen.value = false; else void openShelf(); }}>{open ? "Hide shelf" : count ? `Shelf · ${count}` : "Shelf"}</Button>
        <IconButton icon="x" label="Close the downloads strip" size={13} onClick={closeStrip} />
      </div>
    </section>
  );
}

function LandCard({ d, fresh }: { d: Download; fresh?: boolean }) {
  const payload = dragPayload(d);
  const live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const currentCard = () => {
    if (!live.current || !downloadsLandOn.peek()) return false;
    const isLanded = landed.peek().some(row => row.id === d.id);
    return fresh ? isLanded : !isLanded && shelfOpen.peek() && shelf.peek().some(row => row.id === d.id);
  };
  const readable = canOpenInReader(d);
  const opening = openingDownloads.value.includes(d.id);
  // Labs, Ask from where it asked, round sixty-four (core/askDownload.ts `downloadOriginLine`): where the download came from, the
  // same line as its row in the Downloads list, for as long as that row is listed. Only shown; the drag never carries it.
  const origin = d.private ? undefined : downloadOriginOf(d.id);
  const from = origin ? downloadOriginLine(origin) : sourceLine(d);
  const warning = nameWarning(d);
  return (
    <div class={`dll-card${fresh ? " fresh" : ""}`} role="listitem" draggable={!!payload} data-download={d.id}
      title={payload ? `Drag ${d.name} into another pane or app` : d.name}
      onDragStart={(e) => {
        const dt = e.dataTransfer;
        const current = currentCard() ? reviewedDownload(d) : undefined;
        const transfer = current && dragPayload(current);
        if (!transfer || !dt) { e.preventDefault(); return; }
        dt.effectAllowed = "copy";
        for (const [type, value] of Object.entries(transfer)) dt.setData(type, value);
      }}
      onDragEnd={(e) => { const effect = e.dataTransfer?.dropEffect; if (fresh && currentCard() && effect && effect !== "none") settle(d.id); }}>
      <span class="dll-kind" aria-hidden="true">{kindOf(d.name)}</span>
      <div class="dll-main">
        <div class="dll-name">{d.name}</div>
        <div class="dll-sub">{fresh ? <><Icon name="check" size={11} /> Landed · </> : null}{cardLine(d)}</div>
        {from && <div class="dll-sub dll-from" data-download-from="" title={from}>{from}</div>}
        {warning && <div class="dll-sub dll-from dll-warn" data-download-warning="" title={warning}>{warning}</div>}
      </div>
      <div class="dll-acts">
        {readable && <Button size="sm" kind="ghost" label={opening ? `Opening ${d.name} in Reader` : `Open ${d.name} in Reader`} disabled={opening} onClick={() => { if (currentCard()) void openDownloadInReader(d); }}>{opening ? "Opening…" : "Open"}</Button>}
        {d.path && <IconButton icon="copy" size={13} label={`Copy the location of ${d.name}`} onClick={async () => {
          const path = currentCard() ? reviewedDownload(d)?.path : undefined;
          if (!path) return;
          const current = () => currentCard() && reviewedDownload(d)?.path === path;
          const copied = await copyText(path, current);
          if (current()) {
            if (copied) mini.ui.toast("Location copied"); else mini.ui.toastError("Couldn't copy the location");
          }
        }} />}
        {fresh
          ? <IconButton icon="down" size={13} label={`Put ${d.name} on the shelf`} onClick={(e) => {
            if (!currentCard()) return;
            const control = e.currentTarget;
            // The focused action will disappear, but with another fresh card the closed Shelf control survives.
            if (control instanceof HTMLButtonElement && control.ownerDocument.activeElement === control &&
                !shelfOpen.peek() && landed.peek().some(row => row.id !== d.id)) {
              control.closest(".dl-land")?.querySelector<HTMLButtonElement>(".dll-shelf-toggle")?.focus({ preventScroll: true });
            }
            settle(d.id);
          }} />
          : <IconButton icon="x" size={13} label={`Take ${d.name} off the shelf`} onClick={() => { if (currentCard()) takeOffShelf(d.id); }} />}
      </div>
    </div>
  );
}
