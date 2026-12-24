// Fill in and sign: making a signature: drawn, typed, or taken from a picture of one on paper. It is only ever a drawn mark, and
// says so once, here. Kept on this device only when the person turns that on.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Segmented, Spinner, useMakesRoom } from "@mini/kit";
import { Choice } from "./Choice";
import { SCRIPT, pictureLook, pngUrl, typedLook } from "./canvas";
import type { FillDesk } from "./desk";
import { drawn, outline, svgPath, type Dot, type Look } from "./look";
import type { Which } from "./store";

type Way = "draw" | "type" | "picture";
const PAD = { w: 480, h: 180 };

export function SignatureDialog({ desk, as, onClose }: { desk: FillDesk; as: Which; onClose(): void }) {
  const had = desk.signatures[as], [again, setAgain] = useState(!had && !desk.inHand[as]);
  const [way, setWay] = useState<Way>("draw");
  const [strokes, setStrokes] = useState<Dot[][]>([]);
  const [name, setName] = useState(() => { const full = desk.details.find((d) => d.kind === "name")?.value ?? ""; return as === "initials" ? full.split(/\s+/).map((w) => [...w][0] ?? "").join("") : full; });
  const [picture, setPicture] = useState<Look | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const [keep, setKeep] = useState(!!had);
  const what = as === "initials" ? "initials" : "signature";
  const typed = useMemo(() => (way === "type" ? typedLook(name) : null), [way, name]);
  const look = way === "draw" ? drawn(strokes) : way === "type" ? typed : picture;
  // Another way to make one, or making a new one: what it needs comes in on the same paper, and the switch under it follows.
  const parts = useRef<HTMLElement | null>(null);
  useMakesRoom(parts, again ? way : "have", ":scope > :is(.sign-have, .sign-paper ~ div), :scope > .sign-paper > *");
  const now = again ? look : desk.inHand[as] ?? had ?? null;
  const read = async (file?: File | null) => {
    if (!file) return;
    setBusy(true); setProblem("");
    try { setPicture(await pictureLook(file)); } catch (e) { setPicture(null); setProblem((e as Error).message); }
    setBusy(false);
  };
  return (
    <Dialog title={`Your ${what}`} width={544} onClose={onClose} class="fill-dialog"
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!now} onClick={() => { if (now) void desk.take(as, now, keep); }}>{desk.waiting?.at ? "Put it on the page" : "Use it"}</Button></>}>
      {!again && now ? (
        <div class="sign-have">
          <div class="sign-paper"><LookView look={now} label={`Your ${what}`} /></div>
          <div class="sign-row"><Button size="sm" icon="edit" onClick={() => setAgain(true)}>Make a new one</Button>
            {had && <Button size="sm" kind="ghost" icon="trash" onClick={() => { void desk.forget(as); setKeep(false); setAgain(true); }}>Remove from this device</Button>}</div>
        </div>
      ) : (
        <>
          <Segmented label={`How to make your ${what}`} kind="choice" value={way} onChange={(v) => { setWay(v); setProblem(""); }} items={[{ value: "draw", label: "Draw" }, { value: "type", label: "Type" }, { value: "picture", label: "Picture" }]} />
          {way === "draw" && <Pad strokes={strokes} onChange={setStrokes} what={what} />}
          {way === "type" && <><div class="sign-paper">{typed ? <LookView look={typed} label={name} /> : <span class="sign-hint" style={{ fontFamily: SCRIPT }}>Your name</span>}</div><Field label={as === "initials" ? "Your initials" : "Your name"} value={name} onInput={setName} autoFocus /></>}
          {way === "picture" && (
            // biome-ignore lint/a11y/noStaticElementInteractions: a place to drop a picture; "Choose a picture" under it does the same.
            <><div class="sign-paper" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void read(e.dataTransfer?.files?.[0]); }}>
              {busy ? <span class="sign-hint" role="status"><Spinner size={14} label="" /> Taking the paper away…</span> : picture ? <LookView look={picture} label={`Your ${what}, without the paper`} /> : <span class="sign-hint">Sign on plain paper, take a photo, and choose it here. Only the ink is used.</span>}
            </div>
            <div class="sign-row"><label class="btn sm sign-file"><input type="file" accept="image/png,image/jpeg,image/webp" class="sr" onChange={(e) => { void read(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />{picture ? "Choose another picture" : "Choose a picture"}</label></div>
            {problem && <ErrorNote error={problem} />}</>
          )}
        </>
      )}
      <Choice on={keep} onChange={setKeep} label="Keep it on this device" sub="So you can use it again. You can remove it here at any time." />
      <p ref={(el) => { parts.current = el?.parentElement ?? null; }} class="fill-note">This puts a picture of your {what} on the page. It is not a certified digital signature.</p>
    </Dialog>
  );
}

/** A signature as large as it fits, with room around it. */
export function LookView({ look, label }: { look: Look; label: string }) {
  const pad = Math.max(look.w, look.h) * 0.04;
  if (look.how !== "drawn") return <img class="sign-look" src={pngUrl(look.png)} alt={label} />;
  return <svg class="sign-look" viewBox={`${-pad} ${-pad} ${look.w + 2 * pad} ${look.h + 2 * pad}`} role="img" aria-label={label}><path d={svgPath(look.path)} /></svg>;
}

function Pad({ strokes, onChange, what }: { strokes: Dot[][]; onChange(s: Dot[][]): void; what: string }) {
  const el = useRef<SVGSVGElement>(null), live = useRef<Dot[] | null>(null), frame = useRef(0);
  const [, paint] = useState(0);
  const done = useMemo(() => strokes.map((s) => svgPath(outline(s))), [strokes]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const dots = (e: PointerEvent): Dot[] => {
    const r = (el.current as SVGSVGElement).getBoundingClientRect(), all = e.getCoalescedEvents?.() ?? [];
    return (all.length ? all : [e]).map((p) => ({ x: ((p.clientX - r.left) / r.width) * PAD.w, y: ((p.clientY - r.top) / r.height) * PAD.h, t: p.timeStamp || e.timeStamp, ...(p.pointerType === "pen" && p.pressure > 0 ? { p: p.pressure } : {}) }));
  };
  const end = () => { const s = live.current; live.current = null; if (s?.length) onChange([...strokes, s]); };
  return (
    <>
      <div class="sign-paper pad">
        <svg ref={el} class="sign-pad" viewBox={`0 0 ${PAD.w} ${PAD.h}`} preserveAspectRatio="none" role="img" aria-label={`Draw your ${what} here. To use the keyboard, choose Type.`}
          onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* gone already */ } live.current = dots(e); paint((n) => n + 1); }}
          onPointerMove={(e) => { if (!live.current) return; live.current.push(...dots(e)); cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(() => paint((n) => n + 1)); }}
          onPointerUp={end} onPointerCancel={end}>
          <line x1="40" x2={PAD.w - 40} y1="132" y2="132" class="sign-rule" />
          {done.map((d, i) => <path key={i} d={d} />)}
          {live.current && <path d={svgPath(outline(live.current))} />}
        </svg>
        {!strokes.length && !live.current && <span class="sign-hint" aria-hidden="true">Draw with your mouse, trackpad or pen</span>}
      </div>
      {/* Taken back a stroke at a time, as with a rubber: the good half of a signature is not lost with the bad. */}
      <div class="sign-row"><Button size="sm" kind="ghost" icon="undo" disabled={!strokes.length} onClick={() => onChange(strokes.slice(0, -1))}>Take back a stroke</Button><Button size="sm" kind="ghost" disabled={!strokes.length} onClick={() => onChange([])}>Start again</Button></div>
    </>
  );
}
