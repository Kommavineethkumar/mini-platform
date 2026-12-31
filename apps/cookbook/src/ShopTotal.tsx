// Under the shopping list, once something on it was bought: what did the shop come to? The total goes into Spending, for the person
// alone, also when the list is the team's. Offered only while Spending is there, and once for the things that were ticked.
import { mini } from "@mini/sdk";
import { BusyButton, Button, Dialog, ErrorNote, Field, LinkButton } from "@mini/kit";
import { currencyOf } from "@mini/types/currencies";
import { example, readMoney, toDecimal } from "@mini/sdk/money";
import { useEffect, useRef, useState } from "preact/hooks";
import { call, type Desk, words } from "./api";
import { cashOf, type Priced } from "./costs";
import { useSpendingHere } from "./neighbours";
import { focusSoon } from "./parts";
import { YOU_GOT } from "./shared";
import type { ItemOut } from "./shopping";
import { readTotals, SPENT, THINGS_MAX } from "./shopTotals";
import { here, kept } from "./unfinished";
import type { ListOut } from "./worker";

const ASK = "What did the shop come to?";
interface Asked { key: string; currency: string; items: ItemOut[] }

/** `sum`: what things cost, going by the list. `next`: where the keyboard goes once this line is gone. */
export function ShopTotal({ list, desk, sum, next }: { list: ListOut; desk: Desk; sum: (items: readonly Priced[]) => string; next: () => HTMLElement | null | undefined }) {
  const spending = useSpendingHere(), [done, setDone] = useState<ReadonlySet<string> | null>(null), [asked, setAsked] = useState<Asked | null>(null), asking = useRef(false);
  const [turn, setTurn] = useState(0), again = (): void => setTurn((n) => n + 1);
  // Read again with the list, and after a total was added or taken out: then its things are to be asked about once more.
  useEffect(() => { let on = true; void kept(SPENT, here()).then((v) => { if (on) setDone(new Set(readTotals(v).flatMap((t) => t.ids))); }); return () => { on = false; }; }, [list, turn]);
  // On a team's list what somebody else got is theirs to count.
  const bought = done ? list.groups.flatMap((g) => g.items).filter((i) => i.ticked && (!i.got || i.got === YOU_GOT) && !done.has(i.id)) : [];
  async function ask(): Promise<void> {
    if (asking.current) return;
    asking.current = true;
    try {
      const s = await call("cookbook.spending.state.v1", {});
      if (!s.ready || !s.currency) throw new Error(s.why);
      setAsked({ key: `shop_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`, currency: s.currency, items: bought });
    } catch (e) { desk.fail(e); } finally { asking.current = false; }
  }
  return (
    <>
      {spending && bought.length > 0 && <p class="shop-total"><LinkButton onClick={() => void ask()}>{ASK}</LinkButton></p>}
      {asked && <TotalDialog asked={asked} about={sum(asked.items)} desk={desk} onClose={() => setAsked(null)} onDone={() => { setAsked(null); again(); focusSoon(next); }} onBack={again} />}
    </>
  );
}

function TotalDialog({ asked: { key, currency, items }, about, desk, onClose, onDone, onBack }: { asked: Asked; about: string; desk: Desk; onClose: () => void; onDone: () => void; onBack: () => void }) {
  const [total, setTotal] = useState(""), [wrong, setWrong] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false), sent = useRef(false), cash = cashOf(currency);
  async function add(): Promise<void> {
    if (sent.current) return;
    const read = readMoney(total, cash);
    if ("help" in read) { setWrong(read.help); return; }
    sent.current = true;
    setBusy(true); setError("");
    try {
      const r = await call("cookbook.spending.set.v1", { key, amount: toDecimal(read.minor, cash), currency, items: items.map((i) => i.id).slice(0, THINGS_MAX) });
      onDone();
      desk.tell(r.message, async () => { if (r.undo) await mini.call(r.undo.action, r.undo.input); onBack(); });
    } catch (e) { setError(words(e)); setBusy(false); sent.current = false; }
  }
  return (
    <Dialog title={ASK} sub="It goes into Spending as groceries, with today’s date." width={380} typed={[total]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void add()}>Add to Spending</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <Field label={`Total (${currencyOf(currency).symbol})`} value={total} placeholder={example(cash)} error={wrong} hint={about ? `About ${about}, going by the costs on the list.` : undefined} onInput={(v) => { setTotal(v.slice(0, 20)); setWrong(""); setError(""); }} />
        <ErrorNote error={error} />
        <button type="submit" hidden>Add to Spending</button>
      </form>
    </Dialog>
  );
}
