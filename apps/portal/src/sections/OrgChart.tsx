// The org chart: everyone under their manager, as nested lists of real buttons (one opens the person, one folds their
// reports). With a search, the matches show with the managers above them, unfolded.
import { useState } from "preact/hooks";
import { Avatar, IconButton, Pill } from "@mini/kit";
import { EmptyState } from "../kitx";
import { shownFor, type ChartNode } from "../orgchart";
import { plural } from "../util";
import type { Person } from "../types";

export function OrgChart({ roots, q, meId, onOpen }: { roots: ChartNode[]; q: string; meId?: string; onOpen: (p: Person) => void }) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const shown = shownFor(roots, q);
  if (shown?.size === 0) return <EmptyState icon="search" title="Nobody matches" sub="Search by name, title, email or team." />;
  const toggle = (id: string) => setFolded((f) => { const n = new Set(f); if (!n.delete(id)) n.add(id); return n; });
  const branch = (n: ChartNode) => {
    const p = n.person;
    if (shown && !shown.has(p.userId)) return null;
    const open = !!shown || !folded.has(p.userId);
    const teams = p.teams ?? [];
    return (
      <li key={p.userId}>
        <div class="portal-chart-node">
          {!shown && n.reports.length > 0
            ? <IconButton icon={open ? "down" : "right"} size={14} expanded={open} label={`${open ? "Hide" : "Show"} the ${plural(n.below, "person", "people")} under ${p.name}`} onClick={() => toggle(p.userId)} />
            : <span class="portal-chart-spacer" aria-hidden="true" />}
          {/* In a narrow pane the lead pill and the count wrap under the name instead of squeezing it. */}
          <button type="button" class="portal-rowbtn" style={{ flexWrap: "wrap", rowGap: "var(--sp-05)" }} onClick={() => onOpen(p)}>
            <Avatar name={p.name} size={26} />
            <span style={{ flex: "1 1 120px", minWidth: 0 }}>
              <span class="ell" style={{ display: "block", fontWeight: "var(--fw-semibold)" }}>{p.name}{p.userId === meId ? " (you)" : ""}</span>
              <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{[p.title, teams.map((t) => t.name).join(", ")].filter(Boolean).join(" · ") || "No title yet"}</span>
            </span>
            {(teams.some((t) => t.lead) || n.reports.length > 0) && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)", marginLeft: "auto", flex: "none" }}>
                {teams.some((t) => t.lead) && <Pill kind="progress">Leads {teams.filter((t) => t.lead).map((t) => t.name).join(", ")}</Pill>}
                {n.reports.length > 0 && <span class="muted num" style={{ fontSize: "var(--fs-meta)" }}>{plural(n.reports.length, "report")}</span>}
              </span>
            )}
          </button>
        </div>
        {open && n.reports.length > 0 && <ul>{n.reports.map(branch)}</ul>}
      </li>
    );
  };
  return <ul class="portal-chart" aria-label="Org chart">{roots.map(branch)}</ul>;
}
