// The list of highlights and what opens from it, one at a time. Loaded the first time Highlights is opened.
import { useState } from "preact/hooks";
import { HighlightEditor } from "./HighlightEditor";
import { HighlightsImport } from "./HighlightsImport";
import { HighlightsList } from "./HighlightsList";
import { blank, type Rule } from "./model";
import type { HighlightsApp } from "./useHighlights";
import "./highlights.css";

export type SampleId = "sample" | "yours";
export function HighlightsDialogs({ app }: { app: HighlightsApp }) {
  const [view, setView] = useState<{ kind: "list" } | { kind: "edit"; rule: Rule; fresh: boolean } | { kind: "import" }>({ kind: "list" });
  /** The row to go back to, and what to say there. */
  const [back, setBack] = useState<{ focus?: string; said?: string }>({});
  const [sample, setSample] = useState<SampleId>("sample");
  const list = (b: { focus?: string; said?: string } = {}) => { setBack(b); setView({ kind: "list" }); };
  if (view.kind === "edit") return <HighlightEditor app={app} start={view.rule} fresh={view.fresh} sample={sample} setSample={setSample} onDone={(id) => list(id ? { focus: id } : { focus: view.fresh ? undefined : view.rule.id })} />;
  if (view.kind === "import") return <HighlightsImport app={app} onDone={(said) => list({ said })} />;
  return <HighlightsList app={app} sample={sample} setSample={setSample} back={back} onEdit={(rule) => setView({ kind: "edit", rule: rule ?? blank(), fresh: !rule })} onImport={() => setView({ kind: "import" })} />;
}
