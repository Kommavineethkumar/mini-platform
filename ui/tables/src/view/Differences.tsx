// What is different between two tables: four counts to press, and the rows behind the one that is. A changed row says which columns
// changed, with what stood there before and what stands there now side by side.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { type Compared, differing, type Older } from "../match";
import type { Sheet } from "../types";
import { FewCells, STEP } from "./FewCells";
import { changedWhere, compareNotes, different, laterOf, type Two } from "./matchWords";
import { oneLine } from "./gridMath";
import { many } from "./words";
import "./tables.css";
import "./match.css";

type Which = "changed" | "new" | "gone" | "same";

export function Differences({ mine, theirs, found: c, older, names }: { mine: Sheet; theirs: Sheet; found: Compared; older: Older; names: Two }) {
  const late = laterOf(older), now = late === "mine" ? mine : theirs, was = late === "mine" ? theirs : mine, fresh = c[late], gone = c[older], counts: Record<Which, number> = { changed: c.changed.mine.length, new: fresh.length, gone: gone.length, same: c.same.mine.length };
  const first = (): Which => (["changed", "new", "gone"] as const).find((w) => counts[w]) ?? "same", [which, setWhich] = useState<Which>(first);
  // Other tables, or other columns to match by: what was chosen was about the last ones. Turned round, new rows are gone ones.
  useEffect(() => setWhich(first()), [c]);
  const notes = compareNotes(mine, theirs, c, names), total = different(c);
  const tiles: { is: Which; label: string; sub: string }[] = [
    { is: "changed", label: "changed", sub: changedWhere(mine, c) || "in both tables" },
    { is: "new", label: "new", sub: `only in ${names[late]}` },
    { is: "gone", label: "gone", sub: `only in ${names[older]}` },
    { is: "same", label: "the same", sub: "in both tables" },
  ];
  // Without a column to match by, a row is there or it is not.
  const shown = tiles.filter((t) => t.is !== "changed" || c.key);
  const all = (sheet: Sheet, rows: ArrayLike<number>, label: string) => <FewCells key={label} label={label} columns={sheet.columns} rows={rows} cell={(r, col) => sheet.text(r, col)} />;
  return (
    <section class="tb-diff" aria-label="What is different">
      <p class={total ? "sr-only" : "tb-alike"} role="status">{total ? `${many(counts.changed, "row")} changed, ${counts.new.toLocaleString("en-US")} new, ${counts.gone.toLocaleString("en-US")} gone, ${counts.same.toLocaleString("en-US")} the same.` : c.shared.length ? <><Icon name="check" size={16} />Nothing is different. {counts.same === 1 ? "The row is" : `All ${counts.same.toLocaleString("en-US")} rows are`} the same.</> : ""}</p>
      {total > 0 && c.shared.length > 0 && (
        // biome-ignore lint/a11y/useSemanticElements: a row of buttons, not form fields
        <div class="tb-tiles" role="group" aria-label="Rows">
          {shown.map((t) => (
            <button key={t.is} type="button" class="tb-tile" aria-pressed={which === t.is} disabled={!counts[t.is]} onClick={() => setWhich(t.is)}>
              <span class="tb-tile-n num">{counts[t.is].toLocaleString("en-US")}</span><span class="tb-tile-l">{t.label}</span>
              <span class="tb-tile-s" title={t.sub}>{counts[t.is] ? t.sub : ""}</span>
            </button>
          ))}
        </div>
      )}
      {notes.length > 0 && <p class="tb-notes">{notes.join(" ")}</p>}
      {total > 0 && c.shared.length > 0 && counts[which] > 0 && (which === "changed" ? <ChangedRows key="changed" mine={mine} theirs={theirs} found={c} late={late} names={names} />
        : which === "new" ? all(now, fresh, "New rows") : which === "gone" ? all(was, gone, "Rows that are gone") : all(now, c.same[late], "Rows that are the same"))}
    </section>
  );
}

function ChangedRows({ mine, theirs, found: c, late, names }: { mine: Sheet; theirs: Sheet; found: Compared; late: "mine" | "theirs"; names: Two }) {
  const [most, setMost] = useState(STEP), tell = useMemo(() => differing(mine, theirs, c.shared), [c]), n = c.changed.mine.length, now = late === "mine" ? mine : theirs, was = late === "mine" ? theirs : mine, early = late === "mine" ? "theirs" : "mine";
  useEffect(() => setMost(STEP), [c]);
  // The first words that stand beside the key say what the row is: "1002 · Omar Haddad".
  const name = c.shared.find((p) => p.mine !== c.key?.mine && mine.columns[p.mine]?.kind === "text")?.[late], key = c.key?.[late] ?? 0;
  const rows = Array.from({ length: Math.min(most, n) }, (_, i) => { const a = c.changed.mine[i] ?? 0, b = c.changed.theirs[i] ?? 0; return { r: late === "mine" ? a : b, before: late === "mine" ? b : a, what: tell(a, b) }; });
  const value = (text: string) => (text.trim() ? oneLine(text, 200) : <span class="tb-dim">empty</span>);
  return (
    <div class="tb-changes">
      <div class="tb-change-head" aria-hidden="true"><span /><span title={names[early]}>Before</span><span /><span title={names[late]}>After</span></div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls has to take the keyboard to be scrolled by it */}
      <ul tabIndex={0} aria-label="Rows that changed">
        {rows.map(({ r, before, what }) => (
          <li key={r}>
            <p class="tb-change-t"><b>{oneLine(now.text(r, key), 60)}</b>{name !== undefined && now.text(r, name).trim() && <span>{oneLine(now.text(r, name), 80)}</span>}</p>
            {what.map((i) => { const p = c.shared[i]; return p && <p key={i} class="tb-change"><span class="tb-change-c">{now.columns[p[late]]?.name}</span><span class="tb-was"><span class="sr-only">was </span>{value(was.text(before, p[early]))}</span><Icon name="right" size={11} /><span class="tb-now"><span class="sr-only">is now </span>{value(now.text(r, p[late]))}</span></p>; })}
          </li>
        ))}
      </ul>
      {n > rows.length && <button type="button" class="tb-quiet" onClick={() => setMost(most + STEP * 4)}>Show {Math.min(n - rows.length, STEP * 4).toLocaleString("en-US")} more of {(n - rows.length).toLocaleString("en-US")}</button>}
    </div>
  );
}
