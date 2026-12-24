// Drawings that only show: nothing in them can be focused, sorted, pressed or inspected. A change made by talking before and after
// (MoldTalk.tsx), and a pinned result (Pins.tsx).
import { groupRuns, groupSize, type Still } from "../core/molds";
import type { Tone, ViewSpec } from "../core/views";
import { Cell, GroupHead, numberColumns, RowNote } from "./BasicViews";
import { ChartView } from "./ChartViews";

type Table = Extract<ViewSpec, { kind: "table" }>;
type TableRow = Table["rows"][number];

const toneClass = (tone?: Tone): string | undefined => (tone ? `mo-tone mo-tone-${tone}` : undefined);
export const nothing = () => {};

/** A small, still table for a before or after: no sorting, no keyboard stops, nothing to inspect. Groups keep their headers. */
export function StillTable({ spec, caption }: { spec: Table; caption: string }) {
  const nums = numberColumns(spec);
  const line = (row: TableRow) => (
    <tr class={toneClass(row.tone)}>
      {row.cells.map((cell, k) => <td class={nums[k] ? "mo-num" : undefined}>{k === 0 && row.note && <RowNote tone={row.tone} note={row.note} />}<Cell table={spec} column={spec.columns[k] ?? ""} cell={cell} /></td>)}
    </tr>
  );
  const groupBy = spec.groupBy;
  return (
    <div class="mo-scroll">
      <table class="tbl mo-table sf-still">
        <caption>{caption}</caption>
        <thead><tr>{spec.columns.map((c, k) => <th scope="col" class={nums[k] ? "mo-num" : undefined}>{c}</th>)}</tr></thead>
        {groupBy === undefined ? <tbody>{spec.rows.map(line)}</tbody> : groupRuns(spec.rows).map((run) => (
          <tbody class="mo-group">
            <GroupHead columns={spec.columns.length} groupBy={groupBy} name={run.key} size={groupSize(spec, run.key, run.rows.length)} />
            {run.rows.map(line)}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** A still before or after of a list, a bar chart or a tree's lines, with a caption. Nothing in it can be focused or pressed. */
export function StillView({ still, caption }: { still: Still; caption: string }) {
  if (still.kind === "table") return <StillTable spec={still} caption={caption} />;
  return (
    <figure class="sf-still sf-still-fig">
      <figcaption>{caption}</figcaption>
      {still.kind === "bars" ? <ChartView spec={still} onInspect={nothing} />
        : still.kind === "list" ? (
          <ul class="sf-still-lines">
            {still.rows.map((r) => (
              <li class={`mo-row${r.tone ? ` mo-tone mo-tone-${r.tone}` : ""}`}>
                {r.note && <RowNote tone={r.tone} note={r.note} />}<span class="mo-cell">{r.label}</span>{r.detail && <span class="mo-detail">{r.detail}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <ul class="sf-still-lines">
            {still.lines.map((l) => (
              <li class={`mo-row${l.tone ? ` mo-tone mo-tone-${l.tone}` : ""}`} style={`--level:${l.level - 1}`}>
                <span class="mo-cell sf-still-indent">{l.note && <RowNote tone={l.tone} note={l.note} />}{l.label}</span>{l.detail && <span class="mo-detail">{l.detail}</span>}
              </li>
            ))}
          </ul>
        )}
      {(still.kind === "list" ? still.rows.length : still.kind === "bars" ? still.items.length : still.lines.length) === 0 && <p class="sf-muted">Nothing shown.</p>}
    </figure>
  );
}
