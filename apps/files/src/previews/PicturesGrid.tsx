import { EmptyPanel, Icon, useRovingGrid, useScrollEdges } from "@mini/kit";
import type { MutableRef } from "preact/hooks";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { FileEntry } from "../core";
import { MAX_PICTURE_BYTES, splitName } from "./pictures";
import { usePicture } from "./usePicture";
import "./previews.css";

/** True once `ref` has come near the view, and from then on. Without an observer (an old webview) everything counts as near. */
function useNear(ref: { current: HTMLElement | null }): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver !== "function");
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const io = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) setNear(true); }, { root: el.closest(".pv-grid"), rootMargin: "160px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return near;
}

function Tile({ entry, selected, tabIndex, onOpen }: { entry: FileEntry; selected: boolean; tabIndex: number; onOpen: () => void }) {
  const cell = useRef<HTMLLIElement>(null);
  const near = useNear(cell), big = entry.size > MAX_PICTURE_BYTES;
  const [state, undrawable] = usePicture(near && !big ? entry.path : null, entry.size, { small: true, turn: entry.mtime ?? 0 });
  const [head, tail] = splitName(entry.name);
  const problem = big ? "Too large to show" : state.kind === "failed" ? "Can't be shown" : "";
  return <li ref={cell} data-grid-cell data-flip-key={entry.path}>
    <button type="button" class="pv-tile" data-grid-focus tabIndex={tabIndex} aria-current={selected || undefined} aria-label={problem ? `${entry.name}. ${problem}` : entry.name} title={entry.path} onClick={onOpen}>
      <span class={`pv-thumb${state.kind === "ready" ? " drawn" : ""}`}>{state.kind === "ready" ? <img src={state.url} alt="" draggable={false} decoding="async" onError={undrawable} />
        : problem ? <span class="pv-problem"><Icon name="image" size={16} />{problem}</span> : null}</span>
      <span class="pv-name" aria-hidden="true"><span class="pv-head">{head}</span>{tail && <span class="pv-tail">{tail}</span>}</span>
    </button>
  </li>;
}

/** The folder's pictures as a grid: one stop for Tab, the arrows move, Enter opens the preview. Each is read as it comes into view. */
export function PicturesGrid({ entries, selection, listRef, onOpen }: { entries: FileEntry[]; selection: string | null; listRef: MutableRef<HTMLElement | null>; onOpen: (entry: FileEntry) => void }) {
  const grid = useRovingGrid<HTMLUListElement>(entries.length);
  const box = grid.props.ref;
  useLayoutEffect(() => { listRef.current = box.current; return () => { listRef.current = null; }; }, [!entries.length]);
  useScrollEdges(box, entries.length);
  if (!entries.length) return <div class="file-list"><EmptyPanel size="compact" fill icon="image" title="No pictures in this folder" body="Choose All to see the other items." /></div>;
  // Coming back from the preview puts focus on the list; the picture in use takes it from there.
  const enter = (e: FocusEvent) => { if (e.target === e.currentTarget) box.current?.querySelector<HTMLElement>('[data-grid-focus][tabindex="0"]')?.focus({ preventScroll: true }); };
  return <ul {...grid.props} class="pv-grid mini-scroll-fade" aria-label="Pictures" tabIndex={-1} onFocus={enter} data-mini-region="file-column/pictures" data-mini-region-label="Pictures">
    {entries.map((entry, i) => <Tile key={entry.path} entry={entry} selected={entry.path === selection} tabIndex={grid.tabIndex(i)} onOpen={() => onOpen(entry)} />)}
  </ul>;
}
