// Pages of off-screen engines (Chromium pack): a canvas the host's frames are painted on, plus a hidden textarea that takes the
// keyboard, IME and paste. One per tab; the latest frame is restored when switching back.
import { memo } from "preact/compat";
import { useEffect, useRef } from "preact/hooks";
import { computed } from "@preact/signals";
import { attachCanvas, bindInput, focusSurface, surfaceOf } from "../engines/offscreen";
import { toPage } from "../engines/input";
import { wv, type HitTest } from "../webview";
import type { PageMenu } from "./PageContextMenu";
import { capturePageActionSource, isCurrentPageActionSource } from "../integrations";
import { pages } from "../pages";
import { tabs } from "../state";
import { titleOf } from "./common";

// Narrow subscription to offscreen (tabId, wvId) topology so 5% progress ticks never re-render OffscreenPages.
const offscreenShape = computed(() => {
  const ps = pages.value;
  let sig = "";
  for (const [id, p] of Object.entries(ps)) {
    if (p.adapter === "offscreen" && p.wvId) sig += `${id}:${p.wvId};`;
  }
  return sig;
});

export const OffscreenPages = memo(function OffscreenPages({ shownId, interactive = true, onContextMenu }: { shownId: string | null; interactive?: boolean; onContextMenu?(menu: PageMenu): void }) {
  void offscreenShape.value;
  const ps = pages.peek();
  const live = tabs.value.tabs.filter((t) => ps[t.id]?.adapter === "offscreen" && ps[t.id]?.wvId && !t.sleeping && !t.snoozedUntil);
  return (
    <>
      {live.map((t) => <OffscreenPage key={`${t.id}:${ps[t.id]!.wvId}`} wvId={ps[t.id]!.wvId!} label={titleOf(t)} shown={t.id === shownId} tabId={t.id} interactive={interactive && (!t.agent || t.control === "person")} onContextMenu={onContextMenu} />)}
    </>
  );
});

const OffscreenPage = memo(function OffscreenPage({ wvId, tabId, label, shown, interactive, onContextMenu }: { wvId: string; tabId: string; label: string; shown: boolean; interactive: boolean; onContextMenu?(menu: PageMenu): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!shown) return;
    const s = surfaceOf(wvId);
    if (!s || !canvas.current || !ta.current) return;
    attachCanvas(wvId, canvas.current);
    const b = bindInput(s, canvas.current, ta.current, interactive);
    return () => { b.unbind(); attachCanvas(wvId, null); };
  }, [wvId, interactive, shown]);
  useEffect(() => { if (shown && interactive) focusSurface(wvId, { passive: true }); }, [wvId, shown, interactive]);
  const contextSequence = useRef(0);
  useEffect(() => () => { contextSequence.current++; }, [wvId, shown, interactive]);
  const contextMenu = async (e: MouseEvent) => {
    e.preventDefault();
    if (!shown || !interactive || !canvas.current || !onContextMenu || tabs.peek().activeId !== tabId) return;
    const sequence = ++contextSequence.current;
    const source = capturePageActionSource(tabId);
    if (!source || source.wvId !== wvId) return;
    const rect = canvas.current.getBoundingClientRect();
    const viewport = surfaceOf(wvId)?.viewport;
    const point = toPage(e.clientX, e.clientY, rect, viewport?.width && viewport.height ? viewport : { width: rect.width, height: rect.height });
    const remote = typeof location !== "undefined" && location.protocol === "https:" && location.hostname !== "localhost" && !/^127\./.test(location.hostname);
    let timer: ReturnType<typeof setTimeout>;
    const hit = await Promise.race([wv.hitTest(wvId, point.x, point.y).catch((): HitTest => ({})), new Promise<HitTest>((resolve) => { timer = setTimeout(() => resolve({}), remote ? 800 : 250); })]);
    clearTimeout(timer!);
    if (sequence === contextSequence.current && tabs.peek().activeId === tabId && isCurrentPageActionSource(source)) onContextMenu({ tabId, source, x: e.clientX, y: e.clientY, pageX: point.x, pageY: point.y, hit });
  };
  return (
    <div class="eng-surface" data-wv={wvId} style={{ display: shown ? "block" : "none" }}>
      {/* The page is a picture here: say what it is, and describe input only as it works now. */}
      <canvas ref={canvas} class="eng-canvas" role="img" aria-label={`Page: ${label}. ${interactive ? "Click it to type into the page." : "Page input is unavailable."}`} data-testid="page" onContextMenu={contextMenu} />
      <textarea ref={ta} class="eng-ime" aria-label="Keyboard input for the page" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck={false} tabIndex={-1} disabled={!interactive || !shown} />
    </div>
  );
});
