// "What was finished and decided", under each question of a look back: people remember the last few days best, and a look back is about
// weeks. The lines are the ones "How the week went" offers (state/weekRecap.ts), all of it shared with the place already. They are read
// when somebody opens it, and nothing of it is kept or sent.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Disclosure, Skeleton } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { useMoreRows } from "../pages/common/hooks";
import { announce } from "../state/announce";
import { weekKey } from "../state/weekRecap";
import { readWeek, type WeekRead } from "../state/weekRecapStore";

const WEEKS = 4, MOST = 6, DAY = 864e5;
const GROUPS = [["done", "Finished"], ["decided", "Decided"]] as const;
type Facts = Record<(typeof GROUPS)[number][0], string[]> & { missing: readonly string[] };

/** The weeks up to the one it was started in, the latest first. A line that stands in two of them is said once. */
export function factsOf(read: Pick<WeekRead, "offer" | "missing">, asked: number): Facts {
  // From the middle of a week, so that a day more or less when the clocks change is still the same week.
  const all = Array.from({ length: WEEKS }, (_, i) => read.offer(weekKey(asked - i * 7 * DAY)));
  // What was decided comes in the order it was said; here the newest is first, as with what was finished.
  return { done: [...new Set(all.flatMap((w) => w.done))], decided: [...new Set(all.flatMap((w) => [...w.decided].reverse()))], missing: read.missing };
}

export function LookBackFacts({ scope, asked }: { scope: CollabScope; asked: number }) {
  const [facts, setFacts] = useState<Facts | "failed" | null>(null), [all, setAll] = useState<ReadonlySet<string>>(new Set()), live = useRef(true), list = useRef<HTMLDivElement>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const read = () => { setFacts(null); readWeek(scope).then((r) => { if (!live.current) return; const f = factsOf(r, asked); setFacts(f); announce(`${f.done.length} finished, ${f.decided.length} decided.`); }, () => { if (live.current) setFacts("failed"); }); };
  const more = (part: string) => { setAll(new Set([...all, part])); list.current?.querySelector<HTMLElement>(`[data-part=${part}] h3`)?.focus(); };
  const some = facts && facts !== "failed" ? GROUPS.filter(([p]) => facts[p].length) : [];
  return (
    <Disclosure class="look-facts" title="What was finished and decided" sub="The four weeks up to this look back, to help you remember." onToggle={(open) => { if (open && (!facts || facts === "failed")) read(); }}>
      <div ref={list} class="look-was" aria-busy={!facts}>
        {!facts ? <><Skeleton width="70%" /><Skeleton width="50%" /></>
          : facts === "failed" ? <p class="look-line">Mini could not read this. <Button size="sm" onClick={read}>Try again</Button></p>
          : <>
            {some.map(([p, head]) => { const lines = all.has(p) || facts[p].length <= MOST + 1 ? facts[p] : facts[p].slice(0, MOST), rest = facts[p].length - lines.length; return (
              <section key={p} data-part={p} aria-labelledby={`look-was-${p}`}>
                <h3 id={`look-was-${p}`} tabIndex={-1}>{head}</h3>
                <Lines lines={lines} all={all.has(p)} />
                {rest > 0 && <Button size="sm" kind="ghost" label={`Show ${rest} more under ${head}`} onClick={() => more(p)}>Show {rest} more</Button>}
              </section>
            ); })}
            {!some.length && <p class="look-line">Nothing was finished or decided here in that time, as far as Mini knows.</p>}
            {facts.missing.length > 0 && <p class="look-line">Mini could not read {facts.missing.join(", ")}.</p>}
          </>}
      </div>
    </Disclosure>
  );
}

/** What the press on "Show more" brings drops in under the ones that were there. */
function Lines({ lines, all }: { lines: readonly string[]; all: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, MOST);
  return <ul ref={list}>{lines.map((x) => <li key={x}>{x}</li>)}</ul>;
}
