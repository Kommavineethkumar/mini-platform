// Versions in pictures (Labs): a row of small pictures of each version of the app, above the chat. See core/versions.ts.
import { drawFrame } from "./repaint";
import { useEffect, useRef, useState } from "preact/hooks";
import { pictureDoc } from "../core/pictures";
import { earlierLine, rowKey, type VersionRow, versionLabel } from "../core/versions";

export interface VersionsProps {
  row: VersionRow;
  /** Go back to (or forward to) the version that ends at turn `index`. */
  onGoTo: (index: number) => void;
  /** While a change runs the row is only a look. */
  busy?: boolean;
}

export function Versions({ row, onGoTo, busy = false }: VersionsProps) {
  const { versions, earlier } = row;
  const currentAt = Math.max(0, versions.findIndex((v) => v.current));
  // The version named under the row: the one focused or hovered, else the one on show.
  const [looking, setLooking] = useState<number | null>(null);
  const [focusAt, setFocusAt] = useState(currentAt);
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => { setFocusAt(currentAt); }, [currentAt, versions.length]);
  // The newest version stays in view as versions arrive.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollLeft = list.scrollWidth;
  }, [versions.length]);
  if (versions.length < 2) return null;
  const named = versions[looking ?? currentAt] ?? versions[currentAt];
  const onKey = (e: KeyboardEvent, i: number) => {
    const next = rowKey(i, e.key, versions.length);
    if (next === null) return;
    e.preventDefault();
    setFocusAt(next);
    setLooking(next);
    (listRef.current?.querySelectorAll("button")[next] as HTMLButtonElement | undefined)?.focus();
  };
  return (
    <nav class="bd-versions" aria-label="Versions">
      <ol ref={listRef} onMouseLeave={() => setLooking(null)}>
        {versions.map((v, i) => (
          <li key={v.index} class={v.current ? "is-current" : v.undone ? "is-undone" : undefined}>
            <button type="button" tabIndex={i === focusAt ? 0 : -1} aria-label={versionLabel(v)}
              {...(v.current ? { "aria-current": "true" } : {})} aria-disabled={busy || v.current}
              onClick={() => { if (!busy && !v.current) onGoTo(v.index); }}
              onKeyDown={(e) => onKey(e, i)} onFocus={() => { setFocusAt(i); setLooking(i); }} onBlur={() => setLooking(null)}
              onMouseEnter={() => setLooking(i)}>
              {v.html
                ? <iframe title={versionLabel(v)} aria-hidden="true" tabIndex={-1} sandbox="" srcDoc={pictureDoc(v.html)} onLoad={(e) => drawFrame(e.currentTarget)} loading="lazy" referrerpolicy="no-referrer" />
                : <span class="bd-versions-gone">Not kept</span>}
              <span class="bd-versions-n" aria-hidden="true">{v.number}</span>
            </button>
          </li>
        ))}
      </ol>
      <p class="bd-versions-name" aria-live="polite">
        {earlier > 0 && looking === null ? `${earlierLine(earlier)} before these. ` : ""}
        {named ? versionLabel(named) : ""}
        {named && !named.current && !busy ? " Press to show it." : ""}
      </p>
    </nav>
  );
}
