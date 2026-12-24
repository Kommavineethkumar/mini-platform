// "Your save changed this": the part of the page that looks otherwise since the last save, as a picture that turns from how it was to
// how it is. Shown while the page itself is out of sight; in sight, the Browser marks the part on the page. It goes by itself.
import { Icon, IconButton, Segmented } from "@mini/kit";
import { useEffect, useId, useState } from "preact/hooks";
import type { YourPage } from "./useSite";
import "./pageshot.css";

/** How long it stays with nobody at it, and how long it first shows how it was. */
export const STAYS_MS = 9000, WAS_MS = 900;
type Side = "was" | "now";

export function SavedCard({ page }: { page: YourPage }) {
  const id = useId(), { shown, now } = page, [side, setSide] = useState<Side>("was"), [held, setHeld] = useState(false);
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
  const { picture } = shown, { spot } = picture, pc = (n: number) => `${n * 100}%`;
  return (
    <section class="pageshot" aria-labelledby={id} data-side={side} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocusCapture={() => setHeld(true)}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); page.dismiss(); } }}>
      <button type="button" class="pageshot-img" style={{ aspectRatio: `${picture.w} / ${picture.h}` }} title={`Show ${now.site.address}`} onClick={page.show}>
        <img src={picture.after} alt="How it looks now" aria-hidden={side !== "now"} draggable={false} />
        <img class="pageshot-was" src={picture.before} alt="How it looked before" aria-hidden={side !== "was"} draggable={false} />
        {spot && <span class="pageshot-spot" aria-hidden="true" style={{ left: pc(spot.x), top: pc(spot.y), width: pc(spot.w), height: pc(spot.h) }} />}
      </button>
      <div class="pageshot-foot">
        <div class="pageshot-title">
          <h3 id={id}>{picture.all ? "Your save changed most of this" : "Your save changed this"}</h3>
          <span class="pageshot-page"><Icon name="globe" size={11} /><span>{now.site.address}</span></span>
        </div>
        <Segmented kind="choice" label="Which picture" value={side} onChange={(v: Side) => { setHeld(true); setSide(v); }} items={[{ value: "was", label: "Before" }, { value: "now", label: "Now" }]} />
        <IconButton icon="x" size={14} label="Close" onClick={page.dismiss} />
      </div>
    </section>
  );
}
