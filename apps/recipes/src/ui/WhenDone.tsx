// "When done" in the routine sheet: how the routine tells the person (../tellWhen.ts). While the daily summary is on
// (../dailySummary.ts) that is a choice of its own, and telling at every run is the routine's exception from it.
import { Select } from "@mini/kit";
import type { Routine } from "../core";
import { inSummary } from "../dailySummary";
import { tellChoices } from "../tellWhen";
import { useDailySummary } from "./DailySummary";

export type Telling = Pick<Routine, "notify" | "tell">;
type Choice = Routine["notify"] | "summary";

export function WhenDone({ value, setting, onChange }: { value: Telling; setting: unknown; onChange: (v: Telling) => void }) {
  const { on } = useDailySummary();
  const summary = on !== null;
  const chosen: Choice = summary && inSummary(value) ? "summary" : value.notify;
  const pick = (c: Choice) => {
    // Back in the summary, a routine keeps the way it told at every run, for when the summary is turned off.
    if (c === "summary") onChange({ notify: value.notify === "island" ? "island" : "toast" });
    else onChange({ notify: c, ...((c === "toast" || c === "island") && (summary || value.tell) ? { tell: "now" as const } : {}) });
  };
  return (
    <Select<Choice> key={summary ? "summary" : "plain"} label="When done" value={chosen} onChange={pick}
      options={[...(summary ? [{ value: "summary" as const, label: `In the daily summary, at ${on.at}` }] : []), ...tellChoices(value.notify, setting)]} />
  );
}
