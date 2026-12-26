// Versions in pictures (Labs): a row of small pictures of each version of the app, above the chat. See core/versions.ts.
import { drawFrame } from "./repaint";
import { useEffect, useRef, useState } from "preact/hooks";
import { pictureDoc } from "../core/pictures";
import { earlierLine, rowKey, type Version, type VersionRow, versionLabel } from "../core/versions";

export interface VersionsProps {
  row: VersionRow;
  /** Go back to (or forward to) the version that ends at turn `index`. */
  onGoTo: (index: number) => void;
  /** While a change runs the row is only a look. */
  busy?: boolean;
}

export function Versions({ row, onGoTo, busy = false }: VersionsProps) {
  const { versions, earlier } = row;
  const current = versions.find((v) => v.current) ?? versions[0];
  const currentId = current?.turnId;
  // Keep browsing anchored to a turn, not a slot that changes when the capped row slides.
  const [looking, setLooking] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const looked = versions.find((v) => v.turnId === looking);
  const focused = versions.find((v) => v.turnId === focusId);
  const lookingVisible = versions.length >= 2 && looked !== undefined;
  const focusVisible = versions.length >= 2 && focused !== undefined;
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    // When the row is not being walked, the version on show is its entry point after a change.
    if (currentId !== undefined && versions.length >= 2 && !listRef.current?.contains(document.activeElement)) setFocusId(null);
  }, [currentId, versions.length]);
  useEffect(() => {
    if (!lookingVisible) setLooking(null);
    if (!focusVisible) setFocusId(null);
  }, [lookingVisible, focusVisible]);
  // The newest version stays in view as versions arrive.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollLeft = list.scrollWidth;
  }, [versions.length]);
  if (versions.length < 2) return null;
  const named = looked ?? current;
  const tabId = focused?.turnId ?? currentId;
  // Metadata can outlive a pruned snapshot. It remains browsable, but cannot be restored.
  const canRestore = (v: Version) => !busy && !v.current && v.html !== undefined;
  const onKey = (e: KeyboardEvent, i: number) => {
    const next = rowKey(i, e.key, versions.length);
    if (next === null) return;
    e.preventDefault();
    setFocusId(versions[next].turnId);
    setLooking(versions[next].turnId);
    (listRef.current?.querySelectorAll("button")[next] as HTMLButtonElement | undefined)?.focus();
  };
  return (
    <nav class="bd-versions" aria-label="Versions">
      <ol ref={listRef} onMouseLeave={() => setLooking(null)}>
        {versions.map((v, i) => (
          <li key={v.turnId} class={v.current ? "is-current" : v.undone ? "is-undone" : undefined}>
            <button type="button" tabIndex={v.turnId === tabId ? 0 : -1} aria-label={versionLabel(v)}
              {...(v.current ? { "aria-current": "true" } : {})} aria-disabled={!canRestore(v)}
              onClick={() => { if (canRestore(v)) onGoTo(v.index); }}
              onKeyDown={(e) => onKey(e, i)} onFocus={() => { setFocusId(v.turnId); setLooking(v.turnId); }} onBlur={() => setLooking(null)}
              onMouseEnter={() => setLooking(v.turnId)}>
              {v.html
                ? <iframe title={versionLabel(v)} aria-hidden="true" tabIndex={-1} sandbox="" srcDoc={pictureDoc(v.html)} onLoad={(e) => drawFrame(e.currentTarget)} loading="lazy" referrerpolicy="no-referrer" />
                : <span class="bd-versions-gone">Not kept</span>}
              <span class="bd-versions-n" aria-hidden="true">{v.number}</span>
            </button>
          </li>
        ))}
      </ol>
      <p class="bd-versions-name" aria-live="polite">
        {earlier > 0 && !looked ? `${earlierLine(earlier)} before these. ` : ""}
        {named ? versionLabel(named) : ""}
        {named && canRestore(named) ? " Press to show it." : named && !named.current && !busy && named.html === undefined ? " Not kept." : ""}
      </p>
    </nav>
  );
}
