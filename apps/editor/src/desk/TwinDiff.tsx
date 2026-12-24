// The file in front against the same file in another project (./useTwins), in the Diff view's rows: − is the other project's line, + is the
// one here. Each part that differs has one row above it with the button that brings it over.
import { Button, Empty, Spinner } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { DiffView } from "../DiffView";
import { beginsPart, partWords, twinName } from "./twins";
import type { TwinDiff as Shown } from "./useTwins";

export function TwinDiff({ diff, name }: { diff: Shown; name: string }) {
  const { rows, parts, state, landing } = diff, there = twinName(diff.twin.project), root = useRef<HTMLDivElement>(null);
  /** Which part begins at each row. */
  const begins = useMemo(() => { const m = new Map<number, number>(); rows.forEach((_, i) => { if (beginsPart(rows, i)) m.set(i, m.size); }); return m; }, [rows]);
  // The button that was pressed is gone with its part: the keyboard goes to the next one, or to the words that say nothing is left.
  useLayoutEffect(() => {
    if (landing.current === null) return;
    const all = root.current?.querySelectorAll<HTMLElement>("[data-part] button");
    (all?.[Math.min(landing.current, all.length - 1)] ?? root.current?.querySelector<HTMLElement>("[data-same]"))?.focus();
    landing.current = null;
  });
  return (
    <div ref={root} class="twin">
      <span class="sr-only" role="status">{diff.said}</span>
      {state === "loading" ? <div class="center"><Spinner color="var(--muted)" /></div>
        : state === "trouble" ? <div class="center"><Empty icon="info" title={diff.trouble?.title ?? ""} sub={diff.trouble?.sub} action={<Button size="sm" icon="refresh" onClick={diff.again}>Try again</Button>} /></div>
        : state === "same" ? <section class="center" data-same="" aria-label={`Same as in ${there}`} tabIndex={-1}><Empty icon="check" title={`Same as in ${there}`} sub={diff.breaks ? "Every line is the same. Only the kind of line break differs." : undefined} /></section>
        : <DiffView rows={rows} label={`${name} here and in ${there}`} signs={{ add: "Here", del: `In ${there}` }} before={(i) => {
          const k = begins.get(i), part = k === undefined ? undefined : parts[k];
          if (k === undefined || !part) return null;
          const words = partWords(part, there);
          return <div class="dr twin-part" data-part={k}><span class="twin-part-in"><span>{words.head}</span><Button size="sm" kind="ghost" label={words.name} onClick={() => diff.bring(k)}>{words.button}</Button></span></div>;
        }} />}
    </div>
  );
}
