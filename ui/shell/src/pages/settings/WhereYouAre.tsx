// Settings › General › Where you are: one country for the whole of Mini, and the two things people set apart from it. What it changes is
// how days, times, numbers and weeks are written, and the currency an app begins with (@mini/types/region). Nothing kept is converted.
import { Button, Select } from "@mini/kit";
import { countries, currencyIn, currencyOf } from "@mini/types/currencies";
import { homeOf, type FirstDay, type Region, REGION_KEY } from "@mini/types/region";
import { useMemo, useRef, useState } from "preact/hooks";
import { chooseRegion, region } from "../../state/region";
import { useRowMotion } from "../common/hooks";
import { Setting, SettingGroup } from "./SettingsUi";

const DAY: Record<number, string> = { 1: "Monday", 6: "Saturday", 7: "Sunday" };
const names = () => {
  const say = new Intl.DisplayNames(["en"], { type: "region" });
  return countries().map((value) => ({ value, label: say.of(value) ?? value })).sort((a, b) => a.label.localeCompare(b.label));
};
/** "Dates like 5 Mar 2026, numbers like 1.234.567,5. New lists begin in euros." */
export function regionWords(r: Region | null): string {
  if (!r) return "Mini goes by this computer’s language.";
  const h = homeOf(r), code = currencyIn(r.country);
  return `Dates like ${new Intl.DateTimeFormat(h.dates, { dateStyle: "medium" }).format(new Date(2026, 2, 5))}, numbers like ${new Intl.NumberFormat(h.numbers).format(1234567.5)}.${code ? ` New lists begin in ${currencyOf(code).name}.` : ""}`;
}

export function WhereYouAre({ save, busy }: { save: (key: string, value: unknown) => Promise<unknown>; busy: boolean }) {
  const now = region.value, options = useMemo(names, []), [changed, setChanged] = useState(false);
  const put = async (next: Region) => { if ((await save(REGION_KEY, next)) === undefined) return; chooseRegion(next); setChanged(true); };
  const own = now && homeOf({ country: now.country });
  const twelve = own && new Intl.DateTimeFormat(own.dates, { hour: "numeric" }).resolvedOptions().hour12;
  const { clock, week, country } = now ?? { country: "" };
  // The first country brings the two rows that go with it, and a change brings the line about open apps.
  const card = useRef<HTMLDivElement>(null);
  useRowMotion(card, [...(own ? ["clock", "week"] : []), ...(changed ? ["reload"] : [])]);
  return (
    <SettingGroup title="Where you are" boxRef={card}>
      <Setting id="region" title="Country" sub={regionWords(now)} help="Amounts, dates and events you already have stay as they are."
        control={<Select ariaLabel="Country" width={220} value={country} disabled={busy} onChange={(v) => void put({ ...now, country: v })} options={now ? options : [{ value: "", label: "Choose a country" }, ...options]} />} />
      {own && <Setting id="region-clock" flipKey="clock" title="Clock"
        control={<Select ariaLabel="Clock" width={220} value={clock ? String(clock) : ""} disabled={busy}
          onChange={(v) => { const { clock: _, ...rest } = now!; void put(v ? { ...rest, clock: v === "12" ? 12 : 24 } : rest); }}
          options={[{ value: "", label: `Usual there (${twelve ? 12 : 24}-hour)` }, { value: "12", label: "12-hour" }, { value: "24", label: "24-hour" }]} />} />}
      {own && <Setting id="region-week" flipKey="week" title="Week starts on"
        control={<Select ariaLabel="Week starts on" width={220} value={week ? String(week) : ""} disabled={busy}
          onChange={(v) => { const { week: _, ...rest } = now!; void put(v ? { ...rest, week: Number(v) as FirstDay } : rest); }}
          options={[{ value: "", label: `Usual there (${DAY[own.first] ?? "Monday"})` }, ...[1, 6, 7].map((d) => ({ value: String(d), label: DAY[d] ?? "" }))]} />} />}
      {changed && <Setting flipKey="reload" title="Open apps still show the old way" sub="They follow once Mini has loaded again."
        control={<Button onClick={() => location.reload()}>Reload Mini</Button>} />}
    </SettingGroup>
  );
}
