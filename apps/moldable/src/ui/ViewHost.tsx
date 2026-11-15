// Renders one ViewSpec. Items keep their live value, so activating one calls `onInspect(value, label)`.
import { useState } from "preact/hooks";
import { Segmented } from "@mini/kit";
import type { ViewSpec } from "../core/views";
import { CodeView, ListView, TableView, TextView, TreeView, type Inspect } from "./BasicViews";
import { ChartView, toTable } from "./ChartViews";

type Chart = Extract<ViewSpec, { kind: "graph" | "bars" | "treemap" }>;

const MODES = [{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }] as const;

function Charted({ spec, onInspect }: { spec: Chart; onInspect: Inspect }) {
  const [mode, setMode] = useState<"chart" | "table">("chart");
  return (
    <div class="mo-charted">
      <Segmented label="Show as" items={[...MODES]} value={mode} onChange={setMode} />
      {mode === "chart" ? <ChartView spec={spec} onInspect={onInspect} /> : <ViewHost spec={toTable(spec)} onInspect={onInspect} />}
    </div>
  );
}

/** `raw`: this is the Raw view, so a tree is drawn as a name/value/type grid. */
export function ViewHost({ spec, onInspect, raw }: { spec: ViewSpec; onInspect: Inspect; raw?: boolean }) {
  switch (spec.kind) {
    case "text": return <TextView {...spec} />;
    case "code": return <CodeView {...spec} />;
    case "list": return <ListView rows={spec.rows} onInspect={onInspect} />;
    case "table": return <TableView {...spec} onInspect={onInspect} />;
    case "tree": return <TreeView {...spec} onInspect={onInspect} grid={raw} />;
    default: return <Charted spec={spec} onInspect={onInspect} />;
  }
}
