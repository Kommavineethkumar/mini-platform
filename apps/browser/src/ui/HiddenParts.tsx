// Hide parts of a site (Labs, docs/design/hide-parts.md): what is hidden on a site, and the way back. The list is the same in the
// panel under the mark by the address and in site information. Loads with the first of them while the lab is on.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Toggle, useKeepFocus } from "@mini/kit";
import { type HiddenPart, type PartBox, partName, partPlace, partsFor, stateWords } from "../core/hideParts";
import type { Tab } from "../core/types";
import { hostOf } from "../core/url";
import { isPaused, lookNow, setPaused, showAgain, siteParts } from "../hideParts";
import { pageParts } from "../hidePartsLab";
import { quietToast } from "../live";
import { Popup } from "./common";
import "./HideParts.css";

type Here = Pick<Tab, "id" | "url" | "private">;
/** Rows in sight before "Show all". */
const ROWS = 5;

/** The window in small, with the part where it was. */
function Where({ box, kind }: { box?: PartBox; kind: HiddenPart["kind"] }) {
  if (!box) return <span class="hp-pic" aria-hidden="true"><Icon name={kind === "video" ? "play" : kind === "picture" ? "image" : "window"} size={14} /></span>;
  // Small parts stay in sight, and large ones keep an edge of the window around them.
  const w = Math.max(18, Math.min(92, box.w * 100)), h = Math.max(20, Math.min(88, box.h * 100));
  const x = Math.min(96 - w, Math.max(4, box.x * 100)), y = Math.min(94 - h, Math.max(6, box.y * 100));
  return <span class="hp-pic" aria-hidden="true"><span class="hp-spot" style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }} /></span>;
}

export function HiddenList({ tab, onMore }: { tab: Here; onMore?: () => void }) {
  const [all, setAll] = useState(false), list = useRef<HTMLUListElement>(null);
  useKeepFocus(list);
  useEffect(() => { void lookNow(tab.id); }, [tab.id, tab.url]);
  const parts = siteParts(tab).slice().reverse(), paused = isPaused(tab), here = new Set(partsFor(parts, tab.url).map((p) => p.id)), told = pageParts.value[tab.id]?.parts;
  if (!parts.length) return null;
  // Those of this page first.
  const rows = [...parts.filter((p) => here.has(p.id)), ...parts.filter((p) => !here.has(p.id))];
  // One more row takes no more room than the button that would show it.
  const some = !all && rows.length > ROWS + 1;
  const again = (ids: string[], what: string) => void showAgain(tab, ids).then((undo) => quietToast(what, { label: "Undo", run: undo }));
  return <>
    <ul ref={list} class="hp-list" aria-label="Hidden parts">
      {(some ? rows.slice(0, ROWS) : rows).map((p) => {
        const name = partName(p), state = stateWords(told?.[p.id], here.has(p.id), paused);
        return (
          <li key={p.id}>
            <Where box={p.box} kind={p.kind} />
            <span class="hp-what"><span class="hp-name" title={name}>{name}</span><span class="muted hp-sub">{state || `${partPlace(p.box)}${p.page ? ", only on this page" : ""}`}</span></span>
            <Button size="sm" kind="ghost" label={`Show ${name} again`} onClick={() => again([p.id], `${name} shows again`)}>Show again</Button>
          </li>
        );
      })}
    </ul>
    {some && <Button size="sm" kind="ghost" class="hp-all" onClick={() => setAll(true)}>{`Show all ${rows.length}`}</Button>}
    <div class="hp-pause"><span>Pause for now</span><Toggle on={paused} label={`Show the hidden parts of ${hostOf(tab.url)} for now`} onChange={(v) => setPaused(tab, v)} /></div>
    {(onMore || parts.length > 1) && <div class="hp-foot">
      {onMore && <Button size="sm" onClick={onMore}>Hide more parts…</Button>}
      {parts.length > 1 && <Button size="sm" kind="ghost" title="Show everything on this site again" onClick={() => again(parts.map((p) => p.id), `Everything on ${hostOf(tab.url)} shows again`)}>Show everything</Button>}
    </div>}
  </>;
}

/** Under the mark by the address. */
export function HiddenPanel({ tab, x, y, onClose, onMore }: { tab: Here; x: number; y: number; onClose(): void; onMore(): void }) {
  const none = !siteParts(tab).length, more = () => { onClose(); onMore(); };
  return (
    <Popup label="Hidden parts" role="dialog" x={x} y={y} width={320} onClose={onClose}>
      <div class="hp-panel">
        <div class="hp-title">Hidden on {hostOf(tab.url)}</div>
        {none ? <p class="muted hp-sub">Nothing is hidden on this site now.</p> : <HiddenList tab={tab} onMore={more} />}
        {tab.private && !none && <p class="muted hp-sub">Hidden until this private tab closes.</p>}
        {none && <div class="hp-foot"><Button size="sm" onClick={more}>Hide more parts…</Button></div>}
      </div>
    </Popup>
  );
}

/** In site information. Nothing there while the site has no hidden parts. */
export function HiddenSection({ tab }: { tab: Here }) {
  if (!siteParts(tab).length) return null;
  return <div class="hp-section"><div class="hp-title">Hidden parts</div><HiddenList tab={tab} /></div>;
}
