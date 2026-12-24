// "Sources": how a note's sources are written as it leaves Notes, wherever that is asked (LeaveWindow.tsx, ui/PublishPage.tsx),
// and what the Reader knows of the PDFs among them. A change is kept on this device at once.
import { useEffect, useMemo, useState } from "preact/hooks";
import { CITE_STYLE_NAMES, type CiteDetails, type CiteStyle } from "@mini/sdk/cite";
import { Segmented, Select } from "@mini/kit";
import { askReader } from "../sources/askReader";
import { citesOf } from "../sources/parse";
import { keepAs, keepStyle } from "./kept";
import type { SourcesAs } from "./turn";
import "./leave.css";

const CHOICES: { value: SourcesAs; label: string }[] = [{ value: "footnotes", label: "As footnotes" }, { value: "inText", label: "In the text" }, { value: "asIs", label: "As they are" }];
const STYLES = (["apa", "mla", "chicago"] as const satisfies readonly CiteStyle[]).map((value) => ({ value, label: CITE_STYLE_NAMES[value] }));

export interface Chosen { as: SourcesAs; style: CiteStyle }

export function SourcesChoice({ value, onChange, disabled }: { value: Chosen; onChange: (v: Chosen) => void; disabled?: boolean }) {
  return (
    <div class="leave-how" inert={disabled}>
      <span class="leave-label" aria-hidden="true">Sources</span>
      <Segmented kind="choice" label="Sources" items={CHOICES} value={value.as} onChange={(as) => { onChange({ ...value, as }); keepAs(as); }} />
      {value.as !== "asIs" && <Select ariaLabel="Citation style" value={value.style} options={STYLES} onChange={(style) => { onChange({ ...value, style }); keepStyle(style); }} width={120} />}
    </div>
  );
}

/** The details of the note's PDFs: null until the Reader has answered, or its time ran out. */
export function useDetails(text: string): ReadonlyMap<string, CiteDetails> | null {
  const [facts, setFacts] = useState<ReadonlyMap<string, CiteDetails> | null>(null);
  const paths = useMemo(() => [...new Set(citesOf(text).flatMap((c) => (c.place.kind === "document" ? [c.place.path] : [])))].join("\n"), [text]);
  useEffect(() => {
    let on = true;
    void askReader(paths ? paths.split("\n") : []).then((found) => { if (on) setFacts(found); });
    return () => { on = false; };
  }, [paths]);
  return facts;
}
