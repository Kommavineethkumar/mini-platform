// The next bills, from Bills, beside the month: live, because Bills shares them (developer/shared-data.md). The person is asked the
// first time they press "Show bills to come", and can stop it under "Shared between apps".
import { Button, Icon, LinkButton } from "@mini/kit";
import { mini, type SharedRow, sharedSet } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Desk } from "./shared";

export const BILLS = sharedSet({ app: "dev.mini.bills", set: "upcoming", fields: { name: "text", date: "date", amount: "number", currency: "text", estimated: "flag", waiting: "flag" } });
type Bill = SharedRow<typeof BILLS.fields>;
/** "none": Bills is not here. "ask": it is, and the person has not said yes. */
type At = "none" | "ask" | "asking" | "on";
const SHOWN = 4;

export function moneySaid(amount: number, currency: string): string {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(amount); } catch { return `${amount} ${currency}`.trim(); }
}
export function dayWords(date: string, today: string): string {
  const at = (d: string) => new Date(`${d}T12:00:00`), days = Math.round((at(date).getTime() - at(today).getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  const day = at(date).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return days < 0 ? `Was due ${day}` : day;
}

export function BillsToCome({ desk }: { desk: Desk }) {
  const [at, setAt] = useState<At>("none"), [rows, setRows] = useState<Bill[] | null>(null), [note, setNote] = useState(""), [all, setAll] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const watch = useCallback(() => {
    stop.current?.();
    setNote("");
    stop.current = mini.sharedData.watch(BILLS, (d) => { setRows(d.rows); setNote(""); setAt("on"); }, {
      onProblem: (says, why) => {
        if (why === "failed") { setNote(says); setAt((a) => (a === "asking" ? "ask" : a)); return; }
        // Not shared any more: what was read goes from the screen with it.
        setRows(null);
        setAt(why === "not_offered" ? "none" : "ask");
        setNote(why === "stopped" ? "You stopped sharing your bills with Spending." : why === "said_no" ? "Spending does not read your bills." : "");
      },
    });
  }, []);
  useEffect(() => {
    let live = true;
    // An older Mini has no shared data: then this part is not here.
    mini.sharedData?.list().then((sets) => {
      const bills = sets.find((s) => s.app === BILLS.app && s.set === BILLS.set);
      if (!live || !bills) return;
      setAt(bills.allowed ? "on" : "ask");
      if (bills.allowed) watch();
    }, () => {});
    return () => { live = false; stop.current?.(); };
  }, [watch]);

  if (at === "none") return null;
  if (at !== "on") {
    return (
      <div class="to-come" data-offer>
        <Button size="sm" kind="ghost" icon="cal" busy={at === "asking"} disabled={at === "asking"} onClick={() => { setAt("asking"); watch(); }}>Show bills to come</Button>
        {note && <p class="side-line muted" role="status">{note}</p>}
      </div>
    );
  }
  const shown = rows ? (all ? rows : rows.slice(0, SHOWN)) : [];
  return (
    <section class="to-come" aria-labelledby="to-come-h">
      <h3 id="to-come-h">Bills to come <span class="muted">from Bills</span></h3>
      {rows === null ? (note ? null : <p class="side-line muted" role="status">Reading your bills…</p>)
        : rows.length === 0 ? <p class="side-line muted">Nothing is due in the next 30 days.</p> : (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul role="list" aria-label="Bills to come">
            {shown.map((b, i) => (
              <li key={`${b.name} ${b.date} ${i}`} data-late={b.date !== null && b.date < desk.today || undefined}>
                <span class="to-come-name ell">{b.name}</span>
                <span class="num">{b.amount === null ? "" : `${b.estimated ? "about " : ""}${moneySaid(b.amount, b.currency ?? "")}`}</span>
                <span class="to-come-day">{b.date !== null && b.date < desk.today && <Icon name="bell" size={12} />}{b.date ? dayWords(b.date, desk.today) : ""}</span>
              </li>
            ))}
          </ul>
        )}
      {rows && rows.length > SHOWN && <LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Fewer bills" : `All ${rows.length} bills`}</LinkButton>}
      {note && <p class="side-line muted" role="status">{note}</p>}
    </section>
  );
}
