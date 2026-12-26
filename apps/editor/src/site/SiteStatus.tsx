// "1 error on your page" in the status bar (Labs, `labsYourPage`): a press goes to the line it comes from, and the arrow beside it
// lists them all, with the way to the page and to the Agent. After a save it says that the page took it in, for a moment.
import { useEffect, useState } from "preact/hooks";
import { formatShortcut, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { CHANGED, pageWords, timesWords } from "./model";
import type { YourPage } from "./useSite";

/** How long "Page updated, no errors" stays. */
export const GOOD_MS = 6000;

export function SiteStatus({ page }: { page: YourPage }) {
  const p = page.now, said = p ? pageWords(p, page.save) : null, errors = p?.placed ?? [], bad = said?.tone === "danger";
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const [over, setOver] = useState("");
  const key = said?.brief ? page.save : "";
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(() => setOver(key), GOOD_MS);
    return () => clearTimeout(t);
  }, [key]);
  useEffect(() => { if (!bad) setList(null); }, [bad]);
  const shown = page.on && !!said && !(key && over === key);
  const open = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).closest(".ed-lastrun")?.getBoundingClientRect(); if (r) setList({ x: r.left, y: r.top - 6 }); };
  return <>
    {shown && said && (bad ? (
      <span class="sb ed-lastrun" data-tone="danger">
        <button type="button" class="ed-lastrun-next" title={errors.length ? `Go to the next one (${formatShortcut("F8")})` : "See what the page says"} onClick={(e) => { if (!errors.length || !page.step(1)) open(e); }}><Icon name="globe" size={11} />{said.words}</button>
        <button type="button" class="ed-lastrun-more" aria-label="List the errors on your page" title="List the errors on your page" aria-haspopup="menu" aria-expanded={!!list} onClick={open}><Icon name="up" size={11} /></button>
      </span>
    ) : (
      <span class="sb ed-lastrun" data-tone={said.tone}>
        <button type="button" class="ed-lastrun-next" title={`Show ${p?.site.address}`} onClick={page.show}><Icon name={said.tone === "ok" ? "check" : "globe"} size={11} />{said.words}</button>
      </span>
    ))}
    <span class="ed-problem-said" role="status">{shown && said && !p?.site.busy ? said.words : ""}</span>
    {page.said && <span class="ed-problem-said">{page.said}</span>}
    {list && shown && bad && <PageList page={page} at={list} onClose={() => setList(null)} />}
  </>;
}

function PageList({ page, at, onClose }: { page: YourPage; at: { x: number; y: number }; onClose(): void }) {
  const p = page.now;
  if (!p) return null;
  const act = (fn: () => void) => () => { onClose(); fn(); }, more = p.site.total - p.placed.length - p.loose.length;
  return (
    <Popover x={at.x} y={at.y} up width={Math.min(420, window.innerWidth - 16)} label="Errors on your page" onClose={onClose}>
      <div class="ed-lastrun-head">{p.site.address}</div>
      {p.placed.map((e, i) => <>
        {e.file !== p.placed[i - 1]?.file && <div class="ed-lastrun-file" title={e.file}><bdi>{e.file}</bdi></div>}
        <MenuItem key={i} icon="danger" sub={page.gone.has(i) ? CHANGED : `Line ${e.line}`} onClick={act(() => page.goTo(i))}>{e.words}</MenuItem>
      </>)}
      {p.loose.length > 0 && p.placed.length > 0 && <div class="ed-lastrun-file">Not in a file of this folder</div>}
      {p.loose.map((e, i) => <MenuItem key={`l${i}`} icon="danger" sub={[e.path, timesWords(e.times)].filter(Boolean).join(" · ") || "Shown on the page"} onClick={act(page.show)}>{e.words}</MenuItem>)}
      {more > 0 && <p class="ed-lastrun-note">{more} more on the page.</p>}
      <MenuSep />
      <MenuItem icon="globe" onClick={act(page.show)}>Show the page</MenuItem>
      <MenuItem icon="agent" agent sub="With the errors and the code around them" onClick={act(() => void page.ask())}>Ask the Agent</MenuItem>
    </Popover>
  );
}
