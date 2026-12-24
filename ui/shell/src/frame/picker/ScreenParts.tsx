// The parts an app's screen is drawn from (CONTRACT § 5 "Launcher screens"): a row's mark, the detail beside a list or on its
// own, the filter in the head, and what shows while there are no rows. Everything here is somebody else's words: drawn as text,
// with nothing in it to press but the actions Place.tsx looks up.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Kbd, Skeleton, Tile, formatShortcut, textPx } from "@mini/kit";
import { LAUNCHER_FILTER_KEY, type LauncherDetail, type LauncherEmpty, type LauncherFilter, type LauncherItem } from "@mini/types/launcher";
import { Blocks } from "../palette/Peek";
import { readable } from "../palette/peekText";
import { plain } from "./rows";

/** A picture that cannot be drawn leaves no broken frame: what stands in for it is shown. */
function usePicture(src: string | undefined): [string | undefined, () => void] {
  const [bad, setBad] = useState<string | null>(null);
  return [src && src !== bad ? src : undefined, () => setBad(src ?? null)];
}

export function Mark({ it, grid = false, size = grid ? 44 : 24 }: { it: LauncherItem; grid?: boolean; size?: number }) {
  const [image, gone] = usePicture(it.image);
  if (image) return <img class={grid ? "lp-pic" : "lp-mark lp-thumb"} src={image} alt="" loading="lazy" decoding="async" draggable={false} style={grid ? undefined : { width: size, height: size }} onError={gone} />;
  if (it.color) return <span class="lp-mark" style={{ width: size, height: size, background: it.color }} aria-hidden="true" />;
  if (it.mark) return <span class="lp-mark" style={{ width: size, height: size, fontSize: textPx(Math.round(size * 0.62)) }} aria-hidden="true">{it.mark}</span>;
  return <Tile icon={it.icon ?? "doc"} size={size} radius={grid ? 10 : 7} />;
}

const NO_WORDS: readonly string[] = [];

/** `wide`: the whole screen is this detail. `bare`: inside a panel that is there already. Beside a list, give it the row's id as its key: each row starts at its top. */
export function Detail({ d, heading, wide, bare }: { d: LauncherDetail; heading?: string; wide?: boolean; bare?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const blocks = useMemo(() => (d.markdown ? readable(d.markdown, plain) : []), [d.markdown]);
  const [image, gone] = usePicture(d.image);
  const [long, setLong] = useState(false);
  const measure = () => { const el = box.current; setLong(!wide && !bare && !!el && el.scrollHeight > el.clientHeight + 1); };
  useLayoutEffect(measure, [d.text, blocks, wide]);
  return (
    <div ref={box} class={wide ? "lp-detail wide" : bare ? "lp-detail" : "pal-detail lp-detail"} tabIndex={wide ? 0 : undefined}>
      {heading && <h2>{heading}</h2>}
      {long && <div class="lp-read"><Kbd>{formatShortcut("Alt+Page Down")}</Kbd> to read on</div>}
      {image && <img class="lp-picture" src={image} alt={d.alt ?? ""} decoding="async" draggable={false} onLoad={measure} onError={gone} />}
      {d.text && <div class="lp-text">{d.text}</div>}
      {blocks.length > 0 && <div class="pal-peek lp-md"><Blocks blocks={blocks} words={NO_WORDS} /></div>}
      {d.facts && <dl>{d.facts.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
    </div>
  );
}

/** Alt+Page Down and Alt+Page Up move the detail from the field; with the whole screen a detail, the plain keys and the arrows do too. */
export function scrollDetail(e: KeyboardEvent, body: HTMLElement | null, wide: boolean): boolean {
  const el = body?.querySelector<HTMLElement>(".lp-detail");
  const page = (e.key === "PageDown" || e.key === "PageUp") && (wide || e.altKey);
  if (!el || e.metaKey || e.ctrlKey || e.shiftKey || !(page || (wide && !e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")))) return false;
  // A line or two stays in sight, so the place is not lost.
  el.scrollTop += (e.key.endsWith("Down") ? 1 : -1) * (page ? Math.max(40, el.clientHeight - 48) : 40);
  return true;
}

export function FilterButton({ filter, on, open, onOpen }: { filter: LauncherFilter; on: string; open: boolean; onOpen: () => void }) {
  const name = filter.options.find((o) => o.value === on)?.title ?? "";
  return (
    // The press leaves the keyboard in the field, as the buttons in the foot do.
    <button type="button" class="lp-filter" aria-label={`${filter.title}: ${name}`} aria-haspopup="dialog" aria-expanded={open} title={filter.title} onMouseDown={(e) => e.preventDefault()} onClick={onOpen}>
      <span class="t">{name}</span><Icon name="down" size={12} /><Kbd>{formatShortcut(LAUNCHER_FILTER_KEY)}</Kbd>
    </button>
  );
}

/** There is nothing to list. `said`: our own words, when the app gave none or the person's words match no row. */
export function Nothing({ empty, said, onAct }: { empty?: LauncherEmpty; said: string; onAct: () => void }) {
  return (
    <div class="pal-empty lp-empty">
      {empty?.icon && <Icon name={empty.icon} size={22} />}
      <b>{empty?.title ?? said}</b>
      {empty?.text && <div>{empty.text}</div>}
      {empty?.action && <Button size="sm" kind="primary" icon={empty.action.icon} onClick={onAct}>{empty.action.title}</Button>}
    </div>
  );
}

/** Rows to come, while the app has not answered for the first time. The head's spinner says it to a screen reader. */
export const Waiting = () => (
  <div class="lp-wait" aria-hidden="true">
    {[46, 62, 38, 54, 42].map((w) => <div key={w}><Skeleton width={24} height={24} radius={7} /><Skeleton width={`${w}%`} /></div>)}
  </div>
);
