// The code itself, and what can be done with it. It is always dark on white with its quiet margin: a phone may not read it otherwise.
import { Button, MenuItem, Popover, type QrCode, qrPath, qrSvg } from "@mini/kit";
import { useState } from "preact/hooks";
import { canCopy, copyPicture, explain, MARGIN, pngOf, saveFile } from "./api";
import { fileName } from "./core";

export function Picture({ qr, label }: { qr: QrCode; label: string }) {
  const dim = qr.size + 2 * MARGIN;
  return (
    <svg class="qr-svg" viewBox={`0 0 ${dim} ${dim}`} shape-rendering="crispEdges" role="img" aria-label={label}>
      <rect class="qr-light" width={dim} height={dim} />
      <path class="qr-dark" d={qrPath(qr, MARGIN)} />
    </svg>
  );
}

export function PictureButtons({ qr, name, onSay, onFail }: { qr: QrCode; name: string; onSay: (words: string) => void; onFail: (words: string) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const png = async () => { try { onSay(saveFile(fileName(name, "png"), await pngOf(qr), "image/png")); } catch (e) { onFail(explain(e)); } };
  const copy = async () => { try { await copyPicture(qr); onSay("Picture copied"); } catch (e) { onFail(explain(e)); } };
  return <>
    <Button icon="download" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}>Download</Button>
    {canCopy() && <Button icon="copy" onClick={() => void copy()}>Copy picture</Button>}
    {menu && <Popover x={menu.x} y={menu.y} width={240} label="Download" onClose={() => setMenu(null)}>
      <MenuItem icon="image" sub="PNG" onClick={() => { setMenu(null); void png(); }}>Picture</MenuItem>
      <MenuItem icon="print" sub="SVG" onClick={() => { setMenu(null); onSay(saveFile(fileName(name, "svg"), qrSvg(qr, { title: name ? `QR code: ${name}` : "QR code" }), "image/svg+xml")); }}>Sharp at any size</MenuItem>
    </Popover>}
  </>;
}
