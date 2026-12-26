// A long list that draws only the rows in view, so 50,000 of them scroll as easily as 50. Every row has the same height.
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** `keep`: an object that outlives the list, to come back to the same place. */
export function Rows<R extends { id: string }>({ rows, height, label, keep, children }: { rows: R[]; height: number; label: string; keep?: { top: number }; children: (row: R) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: keep?.top ?? 0, tall: 800 });
  const look = useCallback(() => { const b = box.current!; if (keep) keep.top = b.scrollTop; setView({ top: b.scrollTop, tall: b.clientHeight }); }, [keep]);
  useLayoutEffect(() => {
    box.current!.scrollTop = keep?.top ?? 0;
    const seen = new ResizeObserver(look);
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, [keep, look]);
  const from = Math.max(0, Math.floor(view.top / height) - 8), to = Math.min(rows.length, Math.ceil((view.top + view.tall) / height) + 8);
  return (
    <div className="rows" ref={box} onScroll={look} tabIndex={0} role="group" aria-label={label}>
      <ul style={{ height: rows.length * height }}>
        {rows.slice(from, to).map((row, i) => <li key={row.id} aria-setsize={rows.length} aria-posinset={from + i + 1} style={{ height, top: (from + i) * height }}>{children(row)}</li>)}
      </ul>
    </div>
  );
}
