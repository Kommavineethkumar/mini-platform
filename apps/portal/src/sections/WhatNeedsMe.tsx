import { Card, Pill } from "@mini/kit";
import type { NeedRow } from "../whatNeedsMe";

/** Home's one "What needs me" list (PTL-01): each row opens where it is dealt with (the board, the message, Approvals). */
export function WhatNeedsMe({ rows, total, loading, onOpen }: { rows: NeedRow[]; total: number; loading?: boolean; onOpen: (row: NeedRow) => void }) {
  return (
    <section data-testid="what-needs-me" aria-label="What needs me"><Card>
      <h2 class="cap-t" style={{ margin: 0 }}>What needs me{total > 0 ? ` · ${total}` : ""}</h2>
      {rows.length === 0 ? (
        <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-1)" }}>{loading ? "Checking…" : "Nothing needs you right now. Overdue tasks, mentions and approvals show up here."}</div>
      ) : (
        <ul class="portal-list" aria-label="Items that need you">
          {rows.map((r) => (
            <li key={r.key} class="portal-row">
              <button type="button" class="portal-rowbtn" onClick={() => onOpen(r)} aria-label={`${r.label}: ${r.title}. Open`}>
                <Pill kind={r.urgent ? "warn" : r.kind === "mention" ? "progress" : "neutral"}>{r.label}</Pill>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{r.title}</span>
                  {r.sub && <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)", color: r.urgent && r.kind === "task" ? "var(--danger-ink)" : undefined }}>{r.sub}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {total > rows.length && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{total - rows.length} more below in Your work and the Mentions inbox.</div>}
    </Card></section>
  );
}
