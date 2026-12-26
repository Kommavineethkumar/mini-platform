// The card that says where a part of a page comes from: a small map of the page with the part marked, what it is, and the lines
// that draw it, style it and word it, each a press away.
import { Button, Icon, IconButton, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useId, useState } from "preact/hooks";
import { basename, dirname } from "../paths";
import { type PagePart, type Place, pageName, partName } from "./model";
import type { FromPage } from "./useFromPage";
import "./frompage.css";

/** The page as a sheet of paper with the part where it stands on it. */
function PageMap({ part }: { part: PagePart }) {
  const { rect: r, view: v } = part, W = 72, H = 48;
  if (!r || !v) return null;
  const s = Math.min(W / v.w, H / v.h), w = v.w * s, h = v.h * s, left = (W - w) / 2, top = (H - h) / 2;
  const cut = (n: number, max: number) => Math.min(max, Math.max(0, n));
  const x = cut(r.x * s, w - 4), y = cut(r.y * s, h - 3);
  return (
    <svg class="frompage-map" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <rect class="frompage-sheet" x={left + 0.5} y={top + 0.5} width={w - 1} height={h - 1} rx={4} />
      <rect class="frompage-spot" x={left + x} y={top + y} width={Math.max(4, cut((r.x + r.w) * s, w) - x)} height={Math.max(3, cut((r.y + r.h) * s, h) - y)} rx={1.5} />
    </svg>
  );
}

function Row({ label, place, here, onOpen }: { label: string; place: Place; here: boolean; onOpen: () => void }) {
  const folder = dirname(place.path);
  return (
    <button type="button" class="frompage-row" aria-current={here ? "true" : undefined} title={`${place.path}, line ${place.line}`} onClick={onOpen}>
      <span class="frompage-what">{label}</span>
      <span class="frompage-file"><b>{basename(place.path)}</b>{folder && <span class="frompage-dir">{folder}</span>}</span>
      <span class="frompage-line num">line {place.line}</span>
    </button>
  );
}

export function FromPageCard({ from }: { from: FromPage }) {
  const id = useId(), { now } = from, [more, setMore] = useState(false);
  if (!now) return null;
  const { part, found, at } = now, { kind, name } = partName(part), same = (p: Place) => at?.path === p.path && at.line === p.line;
  const row = (label: string, place: Place, what: "element" | "rule" | "line") => <Row key={`${label}${place.path}:${place.line}`} label={label} place={place} here={same(place)} onOpen={() => void from.go(place, part, what)} />;
  const [first, ...others] = found?.drawn ?? [];
  const words = part.text ?? part.attrs["aria-label"] ?? "";
  const back = () => { void mini.intents.send({ intent: "open.url", data: { url: part.url, again: true, ...(part.text ? { quote: part.text } : {}) } }).catch(() => {}); };
  return (
    <section class="frompage" aria-labelledby={id} aria-busy={!found}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); from.close(); } }}>
      <div class="frompage-head">
        <PageMap part={part} />
        <div class="frompage-title">
          <h3 id={id}><span class="frompage-kind">{kind}</span>{name && <span class="frompage-name">{name}</span>}</h3>
          <button type="button" class="frompage-page" title="Go back to this part of the page" onClick={back}><Icon name="globe" size={12} /><span>{pageName(part.url)}</span></button>
        </div>
        <IconButton icon="x" size={14} label="Close" onClick={from.close} />
      </div>
      <div role="status" class="sr-only">{!found ? "" : first ? `${kind} ${name}: ${basename(first.path)}, line ${first.line}` : "Not found in this workspace"}</div>
      {!found && at && <div class="frompage-rows">{row("Drawn in", at, "element")}</div>}
      {!found && <p class="frompage-note"><Spinner size={12} /> {at ? "Looking for its style and words" : "Looking for its code"}</p>}
      {found && (first || found.styled.length > 0 || found.words.length > 0) && <div class="frompage-rows">
        {first && row("Drawn in", first, "element")}
        {found.styled.slice(0, more ? 4 : 1).map((p) => row("Styled in", p, "rule"))}
        {found.words.slice(0, 1).map((p) => row("Words in", p, "line"))}
        {more && others.map((p) => row("Or here", p, "element"))}
        {!more && others.length + Math.max(0, found.styled.length - 1) > 0 && <button type="button" class="frompage-more" onClick={() => setMore(true)}>{!others.length ? "Its other styles" : found.sure ? "Other places" : "Not this one? See other places"}</button>}
      </div>}
      {found && !first && <>
        <p class="frompage-note">No line in this workspace folder looks like it. Its project may be in another folder.</p>
        {words && <div><Button size="sm" icon="search" onClick={() => from.find(words)}>Find its words in files</Button></div>}
      </>}
    </section>
  );
}
