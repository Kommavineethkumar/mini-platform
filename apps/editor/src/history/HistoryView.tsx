// See how a file got here (Labs, `labsHistory`), the view: a file's commits, all commits, one of them, or two points compared, over the file and its
// tabs with the status bar left in sight, as Changes is. Pages opened from one another stay as they were for the way back.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Empty } from "@mini/kit";
import { folderTakenLine } from "../accessTaken";
import { CommitPage } from "./CommitPage";
import { CommitsPage } from "./CommitsPage";
import { ComparePage } from "./ComparePage";
import { FilePage } from "./FilePage";
import { Head, Middle } from "./parts";
import type { History } from "./useHistory";
import "./history.css";

/** The pane is wide enough for the list and what it is on side by side. */
const TWO_SIDES = 620;

export function HistoryView({ history, onLibrary }: { history: History; onLibrary(): void }) {
  const root = useRef<HTMLElement>(null), [wide, setWide] = useState<boolean | null>(null), { screens } = history;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const look = (w: number) => setWide((was) => (w ? w >= TWO_SIDES : was ?? true));
    look(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => { if (e) look(e.contentRect.width); });
    ro.observe(el);
    // What the view covers is not to be reached with the keyboard behind it.
    const under = [...(el.parentElement?.children ?? [])].filter((x) => x !== el && !x.classList.contains("status") && !x.classList.contains("sr-only"));
    for (const x of under) x.setAttribute("inert", "");
    return () => { ro.disconnect(); for (const x of under) x.removeAttribute("inert"); };
  }, []);
  const deep = screens.length > 1, all = { history, wide: wide ?? true };
  return (
    <section ref={root} class={`ed-hist${wide === false ? "" : " wide"}`} aria-label="History" tabIndex={-1} data-mini-region="history" data-mini-region-label="History"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); history.goBack(); } }}>
      {history.taken ? <div class="hi-page"><Head title="History" deep={false} onBack={history.goBack} onClose={history.close} /><Middle><Empty icon="lock" title="Not allowed now" sub={folderTakenLine(["host.fs"])} action={<Button onClick={onLibrary}>Open in Library</Button>} /></Middle></div>
        : wide !== null && screens.map((s, i) => {
          const shown = i === screens.length - 1;
          return <div key={s.id} class="hi-layer" hidden={!shown}>
            {s.kind === "file" ? <FilePage screen={s} shown={shown} deep={deep && i > 0} {...all} /> : s.kind === "commit" ? <CommitPage screen={s} shown={shown} deep={deep && i > 0} {...all} /> : s.kind === "compare" ? <ComparePage screen={s} shown={shown} deep={deep && i > 0} {...all} /> : <CommitsPage screen={s} shown={shown} deep={deep && i > 0} {...all} />}
          </div>;
        })}
    </section>
  );
}
