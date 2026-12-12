// Settings opened from a part (docs/design/mini-vision/settings.html#point): the section list gives way to that part's rows, each
// opening its section and lighting its row, with "Show all settings" to bring the whole list back. Escape inside it does the same.
// partFilter.ts reads the route; this draws it. It only opens pages in Settings; nothing is changed from here.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { partFilterSays, type PartFilter, type PartFilterRow } from "./partFilter";
import { markPartRows, partMarksSay, partRowsHere } from "./partMarks";
import "./partFilter.css";

export function PartFilterList({ f, current, labelOf, onPick, onClear }: {
  f: PartFilter;
  /** The (section, row) the page shows now, marked in the list. */
  current: { section: string; row: string | undefined };
  labelOf: (section: string) => string;
  onPick: (r: PartFilterRow) => void;
  onClear: () => void;
}) {
  const status = useRef<HTMLSpanElement>(null);
  // Said once each time a part opens Settings, not on every step through its rows.
  useEffect(() => {
    const el = status.current;
    if (!el) return;
    el.textContent = "";
    const t = setTimeout(() => { el.textContent = partFilterSays(f); }, 50);
    return () => clearTimeout(t);
  }, [f.region, f.at]);
  const headId = `set-part-h-${f.region.replace(/[^\w-]/g, "_")}`;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a list of a part's rows to open, not a form; a fieldset brings a form's box and disabled semantics, and the tests find it by role="group"
    <div class="set-part" role="group" aria-labelledby={headId}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onClear(); } }}>
      <div class="set-part-h">
        <span id={headId} class="set-part-n">{f.name}</span>
        <span class="set-part-c">{f.rows.length === 1 ? "1 setting styles this part" : `${f.rows.length} settings style this part`}</span>
      </div>
      <div class="set-part-rows">
        {f.rows.map((r) => {
          const on = r.section === current.section && r.row === current.row;
          return (
            <button type="button" key={`${r.section}/${r.row}`} class="set-hit" data-part-row={r.row} aria-current={on ? "true" : undefined} onClick={() => onPick(r)}>
              <span class="tl"><span class="a">{r.title}</span><span class="b">{labelOf(r.section)}</span></span>
            </button>
          );
        })}
      </div>
      <button type="button" class="btn ghost sm set-part-all" onClick={onClear}><Icon name="list" size={13} />Show all settings</button>
      <span ref={status} class="sr-only" role="status" aria-live="polite" aria-atomic="true" />
    </div>
  );
}

/**
 * On the section a part's row opened, the part's rows there are marked (partMarks.ts) and this line, above the section, names the
 * ones that are. Nothing when the section holds none of them. It only marks.
 */
export function PartMarks({ f, section, root }: { f: PartFilter; section: string; root: { current: HTMLElement | null } }) {
  const here = partRowsHere(f, section);
  const key = here.map((r) => r.row).join("\n");
  const [found, setFound] = useState<string[]>([]);
  useEffect(() => {
    const el = root.current;
    if (!el || !key) { setFound([]); return; }
    return markPartRows(el, key.split("\n"), setFound);
  }, [key, root]);
  const words = partMarksSay(f.name, here.filter((r) => found.includes(r.row)).map((r) => r.title));
  if (!words) return null;
  return <p class="set-part-note" data-part-note=""><span class="set-part-dot" aria-hidden="true" />{words}</p>;
}
