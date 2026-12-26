// Slides on paper, or as a PDF from the print window: one to a page, in their own colours. The same window as for a note (print/).
import { render } from "preact";
import { titleOf } from "../core";
import type { PictureDraw } from "../markdown";
import { picturesForPage } from "../pictures/host";
import { pictureName, pictureRow, picturePath, rowsOf, type NotePicture } from "../pictures/model";
import { exportFileName } from "../portable";
import type { Paper } from "../print/paper";
import { SlideView, type Drawing, type Theme } from "./SlideView";
import type { Slide } from "./model";

// Off the screen but laid out, so that words are fitted as they are on the stage.
const PAGE = [
  "@media screen{.note-print{position:fixed;left:-20000px;top:0;visibility:hidden}}", // style-ok: out of sight until it prints
  "@page{size:1280px 720px;margin:0}",
  "@media print{html,body{display:block!important;position:static!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important;background:none!important}",
  "body>:not(.note-print){display:none!important}.note-print .notes{display:block;height:auto;background:none}.note-print .slide{break-after:page;break-inside:avoid}.note-print .slide:last-child{break-after:auto}}",
].join("");

/** Pictures that are read already: nothing on paper waits to be near the window. */
function still(all: ReadonlyMap<string, string>): PictureDraw {
  const one = (p: NotePicture) => { const url = all.get(p.path); return url ? <img src={url} alt={p.label || pictureName(p.path)} /> : <span class="md-pic-frame">{p.label || pictureName(p.path)}</span>; };
  return {
    row: pictureRow,
    block: (pictures) => <div class="md-pics">{rowsOf(pictures).map((row) => <div class="md-pics-row">{row.map((p) => <span class="md-pic ready">{one(p)}</span>)}</div>)}</div>,
    inline: (label, url) => { const path = picturePath(url); return path ? <span class="md-pic-small ready">{one({ label: label.trim(), path })}</span> : null; },
  };
}

export async function slidesPaper(text: string, slides: readonly Slide[], theme: Theme, draw: Drawing): Promise<Paper> {
  const name = titleOf(text), pictures = draw.pictures && text.includes("![") ? still(await picturesForPage(text)) : draw.pictures;
  return {
    name: exportFileName(name, "html").replace(/\.html$/, ""), html: "", page: PAGE,
    draw: (at) => {
      render(<div class="notes">{slides.map((s, i) => <SlideView key={i} slide={s} no={i + 1} of={slides.length} name={name} theme={theme} draw={{ pictures, hasNote: draw.hasNote }} />)}</div>, at);
      return () => render(null, at);
    },
  };
}
