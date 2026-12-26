// The entries behind a figure, as the month lists them: they are changed, deleted and added again here too.
import { Button, EmptyPanel, Segmented, Skeleton } from "@mini/kit";
import { useState } from "preact/hooks";
import { EntryList } from "./EntryList";
import { entriesWord } from "./importPlan";
import { type Look, useAnswer } from "./insightsAsk";
import { type Desk, minorOf, spending } from "./shared";

const FEW = 300, ALL = 2500;

export function EntriesPanel({ desk, version, look }: { desk: Desk; version: number; look: Extract<Look, { kind: "entries" }> }) {
  const [at, setAt] = useState("0"), [whole, setWhole] = useState(false), part = look.parts[Number(at)] ?? look.parts[0];
  const { data, error, again } = useAnswer(() => spending.call("spending.search.v1", { ...part?.find, limit: whole ? ALL : FEW }), [version, at, whole]);
  const { from, to, shop } = part?.find ?? {}, plain = part?.find.category !== undefined && !shop;
  return (
    <div class="ins-list">
      {look.parts.length > 1 && <Segmented kind="choice" label="Month" value={at} onChange={setAt} items={look.parts.map((p, i) => ({ value: String(i), label: p.label }))} />}
      <p class="found-line muted" role="status">{error ?? (data?.count ? `${entriesWord(data.count)}, ${desk.money.say(minorOf(data.total, desk.money))} in all${data.more ? `. Showing the newest ${data.entries.length}` : ""}` : "")}</p>
      {error ? <Button size="sm" onClick={again}>Try again</Button> : !data ? <Skeleton width="70%" /> : data.count
        ? <EntryList key={`${from} ${to} ${at}`} desk={desk} entries={data.entries} plainCategory={plain} further={whole ? 0 : data.more} onFurther={() => setWhole(true)} />
        : <EmptyPanel size="compact" icon="note" title="No entries here" />}
    </div>
  );
}
