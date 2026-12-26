// The code itself, and what can be done with it. It keeps its colours and its quiet margin in every theme: a phone may not read it otherwise.
import { Button, MenuItem, Popover, qrPath, qrSvg } from "@mini/kit";
import { useId, useMemo, useState } from "preact/hooks";
import { canCopy, copyPicture, explain, MARGIN, pngOf, saveFile } from "./api";
import { fileName } from "./core";
import { type Design, drawingOf, drawingSvg, LETTERS, pictureBox, type Styled } from "./design";

/** A code with its look. */
export interface Shown extends Styled { design?: Design }

export function Picture({ code, label }: { code: Shown; label: string }) {
  const { qr, design } = code;
  if (design) return <Drawn code={code} label={label} />;
  const dim = qr.size + 2 * MARGIN;
  return (
    <svg class="qr-svg" viewBox={`0 0 ${dim} ${dim}`} shape-rendering="crispEdges" role="img" aria-label={label}>
      <rect class="qr-light" width={dim} height={dim} />
      <path class="qr-dark" d={qrPath(qr, MARGIN)} />
    </svg>
  );
}
function Drawn({ code, label }: { code: Shown; label: string }) {
  // Two codes can be on the page at once, each with its own run of colours.
  const id = useId().replace(/\W/g, ""), g = useMemo(() => drawingOf(code, code.design), [code]), ink = g.inkEnd ? `url(#${id}ink)` : g.ink;
  return (
    <svg class={`qr-svg drawn${code.design?.words ? " framed" : ""}`} viewBox={`0 0 ${g.w} ${g.h}`} style={{ aspectRatio: `${g.w} / ${g.h}` }} shape-rendering={g.sharp ? "crispEdges" : undefined} role="img" aria-label={label}>
      {g.inkEnd && <defs><linearGradient id={`${id}ink`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={g.w} y2={g.h}><stop stop-color={g.ink} /><stop offset="1" stop-color={g.inkEnd} /></linearGradient></defs>}
      {g.parts.map((p, i) => {
        if ("d" in p) return <path key={i} d={p.d} fill={p.fill === "ink" ? ink : g.paper} />;
        if ("line" in p) return <g key={i} transform={`translate(${p.x} ${p.y}) scale(${p.scale})`} fill="none" stroke={g.ink} stroke-width={p.width} stroke-linecap="round" stroke-linejoin="round">{p.line.map((d) => <path key={d} d={d} />)}</g>;
        if ("words" in p) return <text key={i} x={p.x} y={p.y} font-size={p.size} font-weight="700" font-family={LETTERS} text-anchor="middle" fill={g.paper}>{p.words.trim()}</text>;
        return <g key={i}><clipPath id={`${id}pic`}><path d={pictureBox(p.x, p.y, p.size, p.size, p.round)} /></clipPath><image href={p.picture} x={p.x} y={p.y} width={p.size} height={p.size} clip-path={`url(#${id}pic)`} /></g>;
      })}
    </svg>
  );
}

export function PictureButtons({ code, name, onSay, onFail }: { code: Shown; name: string; onSay: (words: string) => void; onFail: (words: string) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), title = name ? `QR code: ${name}` : "QR code";
  const png = async () => { try { onSay(saveFile(fileName(name, "png"), await pngOf(code), "image/png")); } catch (e) { onFail(explain(e)); } };
  const copy = async () => { try { await copyPicture(code); onSay("Picture copied"); } catch (e) { onFail(explain(e)); } };
  const svg = () => (code.design ? drawingSvg(drawingOf(code, code.design), title) : qrSvg(code.qr, { title }));
  return <>
    <Button icon="download" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}>Download</Button>
    {canCopy() && <Button icon="copy" onClick={() => void copy()}>Copy picture</Button>}
    {menu && <Popover x={menu.x} y={menu.y} width={240} label="Download" onClose={() => setMenu(null)}>
      <MenuItem icon="image" sub="PNG" onClick={() => { setMenu(null); void png(); }}>Picture</MenuItem>
      <MenuItem icon="print" sub="SVG" onClick={() => { setMenu(null); onSay(saveFile(fileName(name, "svg"), svg(), "image/svg+xml")); }}>Sharp at any size</MenuItem>
    </Popover>}
  </>;
}
