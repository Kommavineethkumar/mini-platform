// Renders one ViewSpec. Items keep their live value, so activating one calls `onInspect(value, label)`.
import { useState } from "preact/hooks";
import { Segmented } from "@mini/kit";
import type { ViewSpec } from "../core/views";
import { CodeView, ListView, TableView, TextView, TreeView, type Inspect } from "./BasicViews";
import { ChartView, toTable } from "./ChartViews";

type Chart = Extract<ViewSpec, { kind: "graph" | "bars" | "treemap" | "line" }>;

const MODES = [{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }] as const;

function Charted({ spec, onInspect, shownRows }: { spec: Chart; onInspect: Inspect; shownRows?: ShownRows }) {
  const [mode, setMode] = useState<"chart" | "table">("chart");
  return (
    <div class="mo-charted">
      <Segmented kind="choice" label="Show as" items={[...MODES]} value={mode} onChange={setMode} />
      {mode === "chart" ? <ChartView spec={spec} onInspect={onInspect} /> : <ViewHost spec={toTable(spec)} onInspect={onInspect} shownRows={shownRows} />}
    </div>
  );
}

type ShownRows = { current?: Extract<ViewSpec, { kind: "table" }>["rows"] };

/** `raw`: this is the Raw view, so a tree is drawn as a name/value/type grid. `shownRows`: told what a table shows now. */
export function ViewHost({ spec, onInspect, raw, shownRows }: { spec: ViewSpec; onInspect: Inspect; raw?: boolean; shownRows?: ShownRows }) {
  switch (spec.kind) {
    case "text": return <TextView {...spec} />;
    case "code": return <CodeView {...spec} />;
    case "list": return <ListView rows={spec.rows} onInspect={onInspect} />;
    case "table": return <TableView {...spec} onInspect={onInspect} shownRows={shownRows} />;
    case "tree": return <TreeView {...spec} onInspect={onInspect} grid={raw} />;
    default: return <Charted spec={spec} onInspect={onInspect} shownRows={shownRows} />;
  }
}
