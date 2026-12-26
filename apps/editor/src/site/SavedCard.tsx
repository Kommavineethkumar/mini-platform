// "Your save changed this": the part of the page that looks otherwise since the last save, as a picture that turns from how it was to
// how it is. Shown while the page itself is out of sight; in sight, the Browser marks the part on the page. It goes by itself.
import { Icon, IconButton, Segmented } from "@mini/kit";
import { PageShot, type PageShotSide } from "@mini/kit/src/parts/pageShot";
import { useEffect, useId, useState } from "preact/hooks";
import type { YourPage } from "./useSite";
import "./pageshot.css";

/** How long it stays with nobody at it, and how long it first shows how it was. */
export const STAYS_MS = 9000, WAS_MS = 900;

export function SavedCard({ page }: { page: YourPage }) {
  const id = useId(), { shown, now } = page, [side, setSide] = useState<PageShotSide>("was"), [held, setHeld] = useState(false);
  useEffect(() => {
    if (!shown) return;
    setSide("was"); setHeld(false);
    const t = setTimeout(() => setSide("now"), WAS_MS);
    return () => clearTimeout(t);
  }, [shown]);
  useEffect(() => {
    if (!shown || held) return;
    const t = setTimeout(page.dismiss, STAYS_MS);
    return () => clearTimeout(t);
  }, [shown, held, page.dismiss]);
  if (!shown || !now) return null;
  const { picture } = shown;
  return (
    <section class="pageshot" aria-labelledby={id} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocusCapture={() => setHeld(true)}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); page.dismiss(); } }}>
      <PageShot picture={picture} side={side} title={`Show ${now.site.address}`} onClick={page.show} />
      <div class="pageshot-foot">
        <div class="pageshot-title">
          <h3 id={id}>{picture.all ? "Your save changed most of this" : "Your save changed this"}</h3>
          <span class="pageshot-page"><Icon name="globe" size={11} /><span>{now.site.address}</span></span>
        </div>
        <Segmented kind="choice" label="Which picture" value={side} onChange={(v: PageShotSide) => { setHeld(true); setSide(v); }} items={[{ value: "was", label: "Before" }, { value: "now", label: "Now" }]} />
        <IconButton icon="x" size={14} label="Close" onClick={page.dismiss} />
      </div>
    </section>
  );
}
