// "The 5 biggest" are rows, so the answer is a short list of them: what each one is, a second line that tells it from the others,
// and the value that put it there. Each goes to its row in the table.
import { useRef, useState } from "preact/hooks";
import { useListMotion } from "@mini/kit";
import { stepped } from "./keys";
import type { Telled } from "./headline";

export function FewRows({ list, onRow, name }: { list: readonly Telled[]; onRow?: (row: number) => void; name: string }) {
  const root = useRef<HTMLOListElement>(null), [stop, setStop] = useState(0), focusAt = Math.min(stop, list.length - 1);
  useListMotion(root, list.map((t) => String(t.row)), { view: "rows" });
  return (
    <ol ref={root} class={`tb-few${list.length === 1 ? " one" : ""}`} aria-label={name} onKeyDown={(e) => { const next = stepped(e, root.current, ".tb-told"); if (next !== null) setStop(next); }}>
      {list.map((t, i) => (
        <li key={t.row} data-flip-key={t.row}>
          <button type="button" class="tb-told" tabIndex={i === focusAt ? 0 : -1} disabled={!onRow} title={onRow ? "Show it in the table" : undefined} onFocus={() => setStop(i)} onClick={() => onRow?.(t.row)}>
            {list.length > 1 && <span class="tb-told-n" aria-hidden="true">{i + 1}</span>}
            <span class="tb-told-l"><span class="tb-told-t">{t.name}</span>{t.more && <span class="tb-told-m">{t.more}</span>}</span>
            <span class="tb-told-v">{t.shown || "–"}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
