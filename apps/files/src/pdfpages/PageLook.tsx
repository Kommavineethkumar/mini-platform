// Arrange PDF pages (Labs): one page, large enough to read, so it is clear which one it is.
import { useEffect, useState } from "preact/hooks";
import { Button, IconButton, Sheet } from "@mini/kit";
import type { Page } from "./deck";
import { lookCloser, type Drawn, type Opened } from "./read";

export function PageLook({ page, at, total, name, small, opened, onGo, onTurn, onOut, onDone }: {
  page: Page; at: number; total: number; name: string; small: Drawn | undefined; opened: Opened | undefined;
  onGo: (by: 1 | -1) => void; onTurn: () => void; onOut: () => void; onDone: () => void;
}) {
  const [large, setLarge] = useState<{ id: string; look: Drawn }>();
  useEffect(() => {
    let live = true;
    // The little one shows at once; the sharp one takes its place.
    if (opened) void lookCloser(opened, page.at).then((look) => { if (live) setLarge({ id: page.id, look }); }, () => {});
    return () => { live = false; };
  }, [page.id, opened]);
  const look = large?.id === page.id ? large.look : small && page.turn === 0 ? small : undefined, across = page.turn % 180 !== 0, shape = look ? (across ? look.h / look.w : look.w / look.h) : small ? small.w / small.h : 210 / 297;
  const keys = (e: KeyboardEvent) => {
    const by = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, 1 | -1>)[e.key];
    if (by && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && at + by >= 0 && at + by < total) { e.preventDefault(); onGo(by); }
  };
  return <Sheet title={`Page ${at + 1} of ${total}`} sub={`Page ${page.at + 1} of ${name}`} width={760} scrim onClose={onDone} footer={<div class="papers-editfoot">
    {total > 1 && <span class="papers-steps"><IconButton icon="left" label="Page before" disabled={at === 0} onClick={() => onGo(-1)} /><IconButton icon="right" label="Next page" disabled={at === total - 1} onClick={() => onGo(1)} /></span>}
    <Button icon="rotate-right" onClick={onTurn}>Turn</Button>
    <Button onClick={onOut}>Leave out</Button>
    <Button kind="primary" onClick={onDone}>Done</Button>
  </div>}>
    <section class="pdfp-look" tabIndex={-1} aria-label={`Page ${at + 1}`} onKeyDown={keys}>
      <div class="pdfp-large" style={{ "--shape": shape }}>{look ? <img src={look.url} alt={`Page ${at + 1}`} data-across={across ? "" : undefined} style={{ "--turn": `${page.turn}deg` }} /> : <i class="mini-skel" />}</div>
    </section>
  </Sheet>;
}
