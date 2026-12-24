// What the team pays in each coming month, folded away under its list: the line says which month is the expensive one, and opening it
// shows them all. Nothing is converted, so a team that pays in more than one currency looks at one at a time.
import { Disclosure, Segmented } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { ahead, currenciesOf } from "./ahead";
import { AmountsProvider } from "./amounts";
import { Rows } from "./BillList";
import { currencyOf } from "@mini/types/currencies";
import { dearestText, MonthBars } from "./MonthsView";
import { moneyOf } from "./Price";
import type { Row } from "./teamSubs";

export function AheadPart({ rows, today, onOpen }: { rows: readonly Row[]; today: string; onOpen: (key: string) => void }) {
  const all = useMemo(() => currenciesOf(rows), [rows]), [chosen, choose] = useState(""), currency = all.includes(chosen) ? chosen : (all[0] ?? "");
  const months = useMemo(() => ahead(rows, currency, today), [rows, currency, today]), money = moneyOf(currency), words = dearestText(months, today, money);
  const list = useRef<HTMLDivElement>(null), [open, setOpen] = useState(false);
  // One that is to be cancelled is still on the list above, so its missing payments are explained.
  const leaving = rows.some((r) => r.where === "cancel" && r.sub.currency === currency);
  return (
    <Disclosure class="bi-over" open={open} onToggle={setOpen} title="The next 12 months" sub={all.length > 1 ? `In ${currencyOf(currency).name}, ${words.replace(/^No /, "no ")}` : words}>
      {open && <>
        {all.length > 1 && <div class="bi-which"><Segmented kind="choice" label="Currency" value={currency} onChange={choose} items={all.map((value) => ({ value, label: value }))} /></div>}
        <AmountsProvider value={money}><Rows box={list}><MonthBars key={currency} months={months} today={today} note="still to come" onOpen={onOpen} /></Rows></AmountsProvider>
        {leaving && <p class="hint">What is to be cancelled counts until the day it would renew.</p>}
      </>}
    </Disclosure>
  );
}
