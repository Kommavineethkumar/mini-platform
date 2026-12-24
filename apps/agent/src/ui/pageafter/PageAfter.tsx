// "This changed your page": under the run that changed files, what became of the page being built. A small picture beside the words,
// which opens to the page before and now; one quiet line when it looks as it did; its errors when it has any. Labs, `labsPageAfter`.
import { Button, Icon, IconButton, LinkButton, Segmented } from "@mini/kit";
import { PageShot, type PageShotSide } from "@mini/kit/src/parts/pageShot";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { usePageLook } from "./watch";
import "./pageafter.css";

/** How long the opened picture shows how it was before it turns. */
export const WAS_MS = 900;
const NEAR_PX = 24;
const errorsOn = (n: number): string => `${n} ${n === 1 ? "error" : "errors"} on your page now`;

/** Bring it into view. `quiet`: only when the end of the answer it stands under is on screen, so a person who reads further up stays there. */
function toView(el: HTMLElement | null, quiet = false): void {
  let up = el?.parentElement ?? null;
  while (up && up.scrollHeight <= up.clientHeight + 1) up = up.parentElement;
  if (!el || !up) return;
  if (!quiet || el.getBoundingClientRect().top < up.getBoundingClientRect().bottom + NEAR_PX) el.scrollIntoView({ block: "end" });
}

export function PageAfter({ run }: { run: string }) {
  const at = usePageLook(run), id = useId();
  const [open, setOpen] = useState(false), [side, setSide] = useState<PageShotSide>("was");
  const box = useRef<HTMLElement | null>(null), at0 = at?.look.at;
  useEffect(() => { if (at0) toView(box.current, true); }, [at0]);
  useEffect(() => {
    if (!open) return;
    toView(box.current);
    setSide("was");
    const t = setTimeout(() => setSide("now"), WAS_MS);
    return () => clearTimeout(t);
  }, [open, at0]);
  if (!at) return null;
  const { look, picture, show } = at, bad = look.errors > 0;
  const words = look.look === "changed" ? (picture?.all ? "This changed most of your page" : "This changed your page") : bad ? errorsOn(look.errors) : "Your page looks the same";
  if (look.look === "same") return (
    <div class="ag-check-again ag-page-line" role="status" ref={(el) => { box.current = el; }}>
      <span class={`ag-check-words ${bad ? "bad" : ""}`}><Icon name={bad ? "danger" : "globe"} size={13} /> {words}</span>
      <LinkButton tone="muted" label={`Show ${look.address} in the Browser`} onClick={show}>Show the page</LinkButton>
    </div>
  );
  return (
    <section ref={box} class="ag-page" data-open={open || undefined} aria-labelledby={id}>
      {open && picture && <PageShot picture={picture} side={side} title={`Show ${look.address}`} onClick={show} />}
      <div class="ag-page-foot">
        {!open && picture && <button type="button" class="ag-page-thumb" title="See it before and now" aria-label="See it before and now" onClick={() => setOpen(true)}><img src={picture.after} alt="" draggable={false} /></button>}
        <div class="ag-page-title" role="status">
          <h4 id={id}>{words}</h4>
          <span class="ag-page-at">{bad ? <span class="ag-page-bad"><Icon name="danger" size={12} /> {errorsOn(look.errors)}</span> : <><Icon name="globe" size={12} /><span>{look.address}</span></>}</span>
        </div>
        {open && picture
          ? <><Segmented kind="choice" label="Which picture" value={side} onChange={(v: PageShotSide) => setSide(v)} items={[{ value: "was", label: "Before" }, { value: "now", label: "Now" }]} /><IconButton icon="x" size={14} label="Make it small" onClick={() => setOpen(false)} /></>
          : <Button size="sm" onClick={show}>Show the page</Button>}
      </div>
    </section>
  );
}
