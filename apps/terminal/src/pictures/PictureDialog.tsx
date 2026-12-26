// One picture of a session, larger: to fit or at its own size, with the others a step away.
import { Button, Dialog, EmptyPanel, IconButton, Segmented } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { spoken, typeWord, weight } from "./format";
import type { Shot } from "./session";
import { copyShot, saveShot } from "./usePictures";
import "./dialog.css";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
type Size = "fit" | "actual";

export function PictureDialog({ shots, start, onClose }: { shots: readonly Shot[]; start: number; onClose: () => void }) {
  const [at, setAt] = useState(start), [size, setSize] = useState<Size>("fit"), [playing, setPlaying] = useState(() => !reduced());
  const shot = shots[at]!, many = shots.length > 1;
  const step = (by: 1 | -1) => { setAt((i) => Math.min(shots.length - 1, Math.max(0, i + by))); };
  const stage = useRef<HTMLElement>(null);
  const onKey = (e: KeyboardEvent) => {
    if (!many || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as HTMLElement).closest("[role=radiogroup]")) return;
    // At its own size the arrows scroll a picture that is wider than the window.
    if (e.target === stage.current && stage.current && stage.current.scrollWidth > stage.current.clientWidth) return;
    if (e.key === "ArrowLeft") step(-1); else if (e.key === "ArrowRight") step(1); else return;
    e.preventDefault();
  };
  useEffect(() => { stage.current?.scrollTo?.(0, 0); }, [at, size]);
  return (
    <Dialog class="pic" title={shot.name || "Picture"} sub={`${shot.width.toLocaleString()} by ${shot.height.toLocaleString()} pixels, ${typeWord(shot.type)}, ${weight(shot.blob.size)}`} width={1080} onClose={onClose} first=".pic-stage"
      footer={<>
        <Button icon="copy" onClick={() => copyShot(shot)}>Copy</Button>
        <Button icon="download" onClick={() => saveShot(shot)}>Save as a file</Button>
        <span class="pic-gap" />
        <Button kind="primary" onClick={onClose}>Done</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys are a second way to the two buttons in it. */}
      <div class="pic-body" onKeyDown={onKey}>
        <div class="pic-bar">
          <Segmented<Size> kind="choice" label="Size" value={size} onChange={setSize} items={[{ value: "fit", label: "Fit" }, { value: "actual", label: "Actual size" }]} />
          {shot.animated && reduced() && <Button size="sm" icon={playing ? "pause" : "play"} onClick={() => setPlaying(!playing)}>{playing ? "Hold still" : "Play"}</Button>}
          {many && <span class="pic-steps">
            <IconButton icon="left" label="Picture before" disabled={at === 0} onClick={() => step(-1)} />
            <span role="status" class="num">{at + 1} of {shots.length}</span>
            <IconButton icon="right" label="Next picture" disabled={at === shots.length - 1} onClick={() => step(1)} />
          </span>}
        </div>
        <Stage key={`${shot.id} ${playing}`} shot={shot} size={size} playing={playing || !shot.animated} at={stage} />
      </div>
    </Dialog>
  );
}

function Stage({ shot, size, playing, at }: { shot: Shot; size: Size; playing: boolean; at: { current: HTMLElement | null } }) {
  const [url, setUrl] = useState(""), [bad, setBad] = useState(false), canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let on = true;
    if (playing) { const u = URL.createObjectURL(shot.blob); setUrl(u); return () => { URL.revokeObjectURL(u); }; }
    void createImageBitmap(shot.blob).then((bmp) => { const c = canvas.current; if (on && c) { c.width = bmp.width; c.height = bmp.height; c.getContext("2d")?.drawImage(bmp, 0, 0); } bmp.close(); }, () => { if (on) setBad(true); });
    return () => { on = false; };
  }, [shot, playing]);
  const words = spoken(shot);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
    <section class="pic-stage" data-size={size} ref={at} style={{ "--pic-w": `${shot.width}px`, "--pic-h": `${shot.height}px` }} tabIndex={0} aria-label={size === "actual" ? `${words}. Scroll to see all of it` : words}>
      {bad ? <EmptyPanel icon="image" title="This picture could not be shown" />
        : playing ? url && <img src={url} alt="" width={shot.width} height={shot.height} onError={() => setBad(true)} />
          : <canvas ref={canvas} width={shot.width} height={shot.height} />}
    </section>
  );
}
