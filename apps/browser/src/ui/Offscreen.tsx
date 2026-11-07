// Pages of off-screen engines (Chromium pack): a canvas the host's frames are painted on, plus a hidden textarea that takes the
// keyboard, IME and paste. One per tab, kept mounted so switching tabs shows the last frame at once.
import { useEffect, useRef } from "preact/hooks";
import { attachCanvas, bindInput, surfaceOf } from "../engines/offscreen";
import { pages } from "../pages";
import { tabs } from "../state";
import { titleOf } from "./common";

export function OffscreenPages({ shownId }: { shownId: string | null }) {
  const live = tabs.value.tabs.filter((t) => pages.value[t.id]?.adapter === "offscreen" && pages.value[t.id]?.wvId && !t.sleeping && !t.snoozedUntil);
  return (
    <>
      {live.map((t) => <OffscreenPage key={`${t.id}:${pages.value[t.id]!.wvId}`} wvId={pages.value[t.id]!.wvId!} label={titleOf(t)} shown={t.id === shownId} />)}
    </>
  );
}

function OffscreenPage({ wvId, label, shown }: { wvId: string; label: string; shown: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const s = surfaceOf(wvId);
    if (!s || !canvas.current || !ta.current) return;
    attachCanvas(wvId, canvas.current);
    const b = bindInput(s, canvas.current, ta.current);
    return () => { b.unbind(); attachCanvas(wvId, null); };
  }, [wvId]);
  return (
    <div class="eng-surface" data-wv={wvId} style={{ display: shown ? "block" : "none" }}>
      {/* The page is a picture here: say what it is, and that the keyboard goes to it once clicked. */}
      <canvas ref={canvas} class="eng-canvas" role="img" aria-label={`Page: ${label}. Click it to type into the page.`} data-testid="page" />
      <textarea ref={ta} class="eng-ime" aria-label="Keyboard input for the page" autocomplete="off" autocapitalize="off" spellcheck={false} tabIndex={-1} />
    </div>
  );
}
