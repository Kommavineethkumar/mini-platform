// Every size at once (Labs `labsAllSizes`; core/sizes.ts). Three live copies of the app, phone, tablet and wide, side by side
// at one scale. Each runs in its own copy of the preview sandbox with the same start data and no channel back but the fit it
// measured. A caption under each picks that size; a line under it says whether it fits; a Fix button puts a change request in
// the box when something does not.
import { drawFrame } from "./repaint";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { buildAppDoc } from "../core/preview";
import { fitLine, fits, fixAsk, readFit, SIZES, sizesScale, type Fit, type SizeId } from "../core/sizes";

/** Space between the copies, in CSS pixels of the stage (not of the scaled apps). */
const GAP = 12; // the gap of .bd-sizes-row in styles.css
/** Room kept under each copy for its caption and fit line. */
const CAPTION = 78;

const channelOf = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

export function AllSizes({ html, theme, kv, sandbox, onPick, onFix }: {
  html: string; theme: "light" | "dark"; kv?: Record<string, string>; sandbox: string;
  /** A caption was pressed: show only that size. */
  onPick: (id: SizeId) => void;
  /** Absent: no Fix button. */
  onFix?: (ask: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [found, setFound] = useState<Partial<Record<SizeId, Fit>>>({});
  // A new app (or start data, or theme) is a new set of copies, each with its own channel, and nothing measured yet.
  const docs = useMemo(() => SIZES.map((s) => {
    const channel = channelOf();
    return { id: s.id, channel, doc: buildAppDoc(html, { theme, ...(kv ? { kv } : {}), fit: { phone: s.id === "phone" } }, channel) };
  }), [html, theme, kv]);
  useEffect(() => setFound({}), [docs]);
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      const env = e.data as Record<string, unknown> | null;
      if (!env || typeof env !== "object" || env.miniPreview !== 1 || typeof env.payload !== "string") return;
      const at = docs.find((d) => d.channel === env.channel);
      if (!at) return;
      let fit: Fit | null = null;
      try { fit = readFit(JSON.parse(env.payload)); } catch { return; }
      if (fit) setFound((now) => ({ ...now, [at.id]: fit as Fit }));
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [docs]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = sizesScale(room.w, GAP);
  // Every copy is as tall as the stage allows at this scale, so a phone shows a phone's worth of page.
  const tall = scale > 0 ? Math.max(200, Math.floor((room.h - CAPTION) / scale)) : 0;
  const ask = fixAsk(found);
  const measured = SIZES.every((s) => found[s.id]);
  const allFit = measured && SIZES.every((s) => fits(found[s.id]));
  return (
    <div class="bd-sizes">
      <div class="bd-sizes-row" ref={box}>
        {scale > 0 && SIZES.map((s, i) => {
          const f = found[s.id];
          const line = fitLine(f);
          const bad = Boolean(f) && !fits(f);
          return (
            <figure key={s.id} class="bd-size" style={{ width: `${Math.round(s.px * scale)}px` }}>
              <div class="bd-size-frame" style={{ height: `${Math.round(tall * scale)}px` }}>
                {/* Opaque origin, scripts and the app's dialogs only, as on the stage: no copy can reach Builder or Mini. */}
                <iframe title={`Your app at ${s.label.toLowerCase()} size`} sandbox={sandbox} srcDoc={docs[i]?.doc} onLoad={(e) => drawFrame(e.currentTarget)}
                  referrerpolicy="no-referrer"
                  style={{ width: `${s.px}px`, height: `${tall}px`, transform: `scale(${scale})` }} />
              </div>
              <figcaption>
                <button type="button" class="bd-size-name" onClick={() => onPick(s.id)} title={`Show only the ${s.label.toLowerCase()} size`}>
                  {s.label} <span class="muted num">{s.px} px</span>
                </button>
                <span class={`bd-size-fit small${bad ? " bad" : ""}`} role="status">
                  {line === null ? <span class="muted">Checking…</span>
                    : bad ? <><Icon name="warn" size={12} />{line}</>
                    : <span class="muted"><Icon name="check" size={12} /> {line}</span>}
                </span>
              </figcaption>
            </figure>
          );
        })}
      </div>
      {(ask || allFit) && (
        <p class="bd-sizes-sum small" role="status">
          {ask
            ? <>
                <span>{onFix ? "Some sizes need a change. The marked parts are outlined in each copy." : "Some sizes need a change."}</span>
                {onFix && <Button size="sm" icon="wand" onClick={() => onFix(ask)} title="Put a change request in the box, to read before you send it">Ask for a fix</Button>}
              </>
            : <span class="muted">Fits at every size.</span>}
        </p>
      )}
    </div>
  );
}
