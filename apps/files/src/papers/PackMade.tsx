// Photos of papers to a PDF (Labs): the PDF is there. The pages come together from where they stood into one named pack.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, reducedMotion, Sheet } from "@mini/kit";
import { parentPath } from "../policy";
import { sizeWords } from "./plan";

/** A page's picture, and where it stood in the sheet. */
export interface PackFrom { url: string; x: number; y: number; w: number; h: number }

/** Sheets drawn in the pack; more than this only makes it thicker. */
const SHEETS = 4;
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function PackMade({ path, pages, bytes, from, folder, title = "Your PDF is ready", still = "The photos are still there.", about = sizeWords(pages, bytes), done = "Done", onClose, onUndo, onOpen, onShow }: {
  path: string; pages: number; bytes: number; from: readonly PackFrom[]; folder: string;
  title?: string; /** What was not touched. */ still?: string; /** What it holds. */ about?: string; done?: string;
  onClose: () => void; onUndo: () => void; /** Left out where it is no PDF. */ onOpen?: () => void; /** The main button, where it is not opened in Reader. */ onShow?: () => void;
}) {
  const pack = useRef<HTMLDivElement>(null), sheets = from.slice(0, SHEETS);
  useLayoutEffect(() => {
    const el = pack.current;
    if (!el || reducedMotion()) return;
    const root = getComputedStyle(el), ms = (token: string, or: number) => { const v = root.getPropertyValue(token).trim(); return v.endsWith("ms") ? Number.parseFloat(v) : v.endsWith("s") ? Number.parseFloat(v) * 1000 : or; };
    const ease = root.getPropertyValue("--ease-settle").trim() || "ease-out", slow = ms("--dur-settle", 320), layout = ms("--dur-layout", 140);
    for (const [i, sheet] of [...el.querySelectorAll<HTMLElement>("[data-sheet]")].entries()) {
      const was = from[Number(sheet.dataset.sheet)], home = getComputedStyle(sheet).transform, box = sheet.getBoundingClientRect();
      if (!was?.w || !box.width || !sheet.animate) continue;
      const dx = was.x + was.w / 2 - (box.x + box.width / 2), dy = was.y + was.h / 2 - (box.y + box.height / 2);
      sheet.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${was.w / box.width})` }, { transform: home === "none" ? "none" : home }], { duration: slow + layout, delay: i * 45, easing: ease, fill: "backwards" });
    }
    el.querySelector<HTMLElement>(".papers-label")?.animate?.([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: layout * 2, delay: slow, easing: ease, fill: "backwards" });
  }, []);
  return <Sheet title={title} sub={`Saved in ${folder ? leaf(folder) : "your workspace folder"}. ${still}`} width={640} scrim onClose={onClose} footer={<div class="papers-madefoot">
    <Button kind="ghost" onClick={onUndo}>Undo</Button>
    <Button onClick={onClose}>{done}</Button>
    {onOpen && <Button kind="primary" icon="reader" onClick={onOpen}>Open in Reader</Button>}
    {onShow && <Button kind="primary" onClick={onShow}>Show it</Button>}
  </div>}>
    <span class="sr-only" role="status">{`${leaf(path)} was made, ${about}`}</span>
    <div ref={pack} class="papers-pack">
      <div class="papers-stack" data-count={sheets.length}>{[...sheets.entries()].reverse().map(([i, sheet]) => <img key={sheet.url + String(i)} data-sheet={i} src={sheet.url} alt="" style={{ "--i": i }} />)}</div>
      <div class="papers-label"><strong>{leaf(path)}</strong><span class="num">{about}</span>{parentPath(path) !== folder && <span>{parentPath(path)}</span>}</div>
    </div>
  </Sheet>;
}
