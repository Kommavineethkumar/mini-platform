// The app's one screen: the header, three ways to look at the bills, and one bill beside them or over them. App holds what is on
// screen; every change goes through the worker's actions, and what the worker answers is what is shown.
import { mini } from "@mini/sdk";
import { Button, Chip, ChipGroup, EmptyPanel, ErrorNote, IconButton, LinkButton, MenuItem, MenuSep, markActed, Popover, Sheet, Skeleton, type StackToast, Tabs, ToastStack } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AmountsProvider, sayAmount } from "./amounts";
import { BillForm, type FormValues } from "./BillForm";
import { BillList, type Held } from "./BillList";
import { BillPage, type MenuAt } from "./BillPage";
import { copyText } from "./copyText";
import { CostsView } from "./CostsView";
import { CurrencyDialog } from "./CurrencyDialog";
import { MonthsView } from "./MonthsView";
import { Figures, useBeside, useShown } from "./motion";
import { asText, averageText, type BillOut, billsWord, capital, type Decision, type PastPayment, type Say, toComeText } from "./outlook";
import { type PaymentChange, PaymentDialog } from "./PaymentDialog";
import { clock, RemindDialog, useReminder } from "./RemindDialog";
import { type Starter, STARTERS } from "./starters";
import { bills, explain, useBills, useWide } from "./useBills";
import { useSpending } from "./useSpending";
import { moneyIn } from "./viewMoney";
import type { Undo } from "./worker";

const TITLE = "Bills";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;

type Tab = "list" | "months" | "costs";
type Open = { kind: "add"; starter?: Starter } | { kind: "edit"; bill: BillOut } | { kind: "payment"; bill: BillOut; payment: PastPayment; paying?: boolean } | { kind: "currency" } | { kind: "remind" };
/** `of`: the bill it is about. `holds`: that bill keeps its place in the list while the message shows. */
type Message = StackToast & { of?: string; holds?: boolean };

const billIn = (params: unknown): string | null => { const id = (params as { bill?: unknown } | null | undefined)?.bill; return typeof id === "string" ? id : null; };
const focusRow = (id: string) => document.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`)?.focus();

export function App() {
  const { list, version, error, reload } = useBills();
  const wide = useWide();
  const [reminder, setReminder] = useReminder();
  const spending = useSpending(list?.currency.code);
  const [tab, setTab] = useState<Tab>("list");
  const [openId, setOpenId] = useState<string | null>(() => billIn(mini.view?.params));
  const [dialog, setDialog] = useState<Open | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [held, setHeld] = useState<Held>(new Map());
  const [toasts, setToasts] = useState<Message[]>([]);
  const toastId = useRef(0);

  useEffect(() => mini.on("params", (p) => { const id = billIn(p); if (id) setOpenId(id); }), []);
  // Counts only: the title may show on a shared screen.
  useEffect(() => {
    if (!list) return;
    const waiting = list.bills.filter((b) => b.group === "to-pay").length, soon = list.bills.filter((b) => b.group === "soon").length;
    mini.ui.setTitle(TITLE, waiting ? `${waiting} to pay` : soon ? `${billsWord(soon)} this week` : undefined);
  }, [list]);
  const code = list?.currency.code, kept = list?.currency.keptDecimals;
  const money = useMemo(() => moneyIn({ code: code ?? "USD", scale: kept ?? 2 }), [code, kept]);

  const inWords: Say = (n, about) => sayAmount(money, n, about);

  const hold = (id: string, bill?: BillOut) => setHeld((all) => { const next = new Map(all); if (bill) next.set(id, bill); else next.delete(id); return next; });
  function drop(id: StackToast["id"]) {
    const t = toasts.find((x) => x.id === id);
    // The row leaves now as the answer to its Paid, which only waited for the way back.
    if (t?.holds && t.of) { markActed(); hold(t.of); }
    setToasts((all) => all.filter((x) => x.id !== id));
  }
  /** Says what was done, with a way back. A bill has one such message: only its last change can be undone. */
  function say(text: string, about: { sub?: string; undo?: Undo; of?: string; holds?: boolean; also?: { label: string; run: () => Promise<void> } } = {}) {
    const { sub, undo, of, holds, also } = about, id = ++toastId.current;
    const back = undo && (async () => {
      let left: string | undefined;
      try { left = (await mini.call<{ spending?: string } | undefined>(undo.action, undo.input))?.spending; } catch (e) { failed(e); }
      setToasts((all) => all.filter((t) => t.id !== id));
      if (left) say("Undone", { sub: left });
      await reload();
      // Let go once the list is as it was, or the row would go to its next date and come back.
      if (of) hold(of);
    });
    const actions = [...(also ? [also] : []), ...(back ? [{ label: "Undo", run: back }] : [])];
    if (of && !holds) hold(of);
    setToasts((all) => [...all.filter((t) => !of || t.of !== of), { id, text, duration: TOAST_MS, ...(sub ? { sub } : {}), ...(of ? { of } : {}), ...(holds ? { holds } : {}), ...(actions.length ? { actions } : {}) }]);
  }
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  /** Runs a change made outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed(e); } };

  const next = (b: BillOut) => (b.group === "over" ? undefined : b.waiting ? capital(b.when) : `Next payment ${b.when}`);
  /** Says that a payment is marked, and offers to write it into Spending while that is there. Undo takes both back. */
  function sayPaid(b: BillOut, r: { bill: BillOut; dates: string[]; undo: Undo; spending?: string }, holds?: boolean) {
    const text = `Marked as paid: ${b.name}`, about = { undo: r.undo, of: b.id, holds };
    const add = async () => {
      try { await bills.call("bills.spending.set.v1", { id: b.id, dates: r.dates }); say(text, { ...about, sub: "It is in Spending now." }); await reload(); } catch (e) { failed(e); }
    };
    say(text, { ...about, sub: r.spending ?? next(r.bill), ...(spending.there && spending.ready ? { also: { label: "Add to Spending", run: add } } : {}) });
  }
  function paid(b: BillOut) {
    if (held.has(b.id)) return;
    if (b.changesEachTime && b.next) { setDialog({ kind: "payment", bill: b, payment: { date: b.next, amount: b.amount, estimated: b.estimated, paid: false }, paying: true }); return; }
    hold(b.id, b);
    void attempt(async () => {
      try {
        const r = await bills.call("bills.paid.v1", { id: b.id });
        await reload();
        sayPaid(b, r, true);
      } catch (e) { hold(b.id); throw e; }
    });
  }
  const keep = (d: Decision) => attempt(async () => {
    const r = await bills.call("bills.keep.v1", { id: d.id });
    await reload();
    say(`You keep ${d.name}`, { sub: "Bills asks again before a later payment.", undo: r.undo, of: d.id });
  });
  const cancel = (id: string) => attempt(async () => {
    const r = await bills.call("bills.cancel.v1", { id });
    await reload();
    say(`Moved to Cancelled: ${r.bill.name}`, { sub: "The company is not told.", undo: r.undo, of: id });
  });
  const resume = (b: BillOut) => attempt(async () => {
    const r = await bills.call("bills.resume.v1", { id: b.id });
    await reload();
    say(`In use again: ${b.name}`, { sub: next(r.bill), undo: r.undo, of: b.id });
  });
  const remove = (b: BillOut) => attempt(async () => {
    const r = await bills.call("bills.delete.v1", { id: b.id });
    if (openId === b.id) setOpenId(null);
    await reload();
    say(`Deleted: ${b.name}`, { undo: r.undo, of: b.id });
  });
  const copy = () => attempt(async () => {
    if (!list) return;
    if (!(await copyText(asText(list, inWords)))) throw new Error("The list could not be copied from this window.");
    say("Copied as text");
  });

  // Each of these closes its dialog once the change is kept; a problem stays in the dialog, beside what was typed.
  async function saveBill(v: FormValues, bill?: BillOut) {
    if (bill && !Object.keys(v).length) { setDialog(null); return; }
    const r = await (bill ? bills.call("bills.update.v1", { id: bill.id, ...v }) : bills.call("bills.add.v1", v));
    setDialog(null);
    await reload();
    say(`${bill ? "Saved" : "Added"}: ${r.bill.name}`, { sub: next(r.bill), undo: r.undo, of: r.bill.id });
  }
  async function savePayment(b: BillOut, { inSpending, ...v }: PaymentChange, paying?: boolean) {
    const changes = v.amount !== undefined || v.paid !== undefined, r = changes ? await bills.call("bills.paid.v1", { id: b.id, ...v }) : null;
    const put = inSpending === undefined ? null : await bills.call("bills.spending.set.v1", { id: b.id, dates: [v.date], there: inSpending });
    setDialog(null);
    await reload();
    if (paying && r) sayPaid(b, r);
    else if (r) say(`Payment saved: ${b.name}`, { sub: put?.message ?? r.spending ?? next(r.bill), undo: r.undo, of: b.id });
    else if (put) say(put.message, { ...(put.undo ? { undo: put.undo } : {}), of: b.id });
  }
  async function saveCurrency(currency: string) {
    const was = list?.currency.code, r = await bills.call("bills.currency.set.v1", { currency });
    setDialog(null);
    await reload();
    say(`Amounts are now in ${r.currency.name}`, was ? { undo: { action: "bills.currency.set.v1", input: { currency: was }, title: "" } } : {});
  }

  // The bills with the switch on have their payments written once a day, and again after a change to one of them.
  const into = list && spending.there && spending.ready ? list.bills.filter((b) => b.intoSpending).map((b) => `${b.id} ${b.next}`).join() : "";
  useEffect(() => {
    if (!into) return;
    void attempt(async () => {
      for (let more = true; more;) { const r = await bills.call("bills.spending.write.v1", {}); more = r.more && r.written > 0; if (r.message) { say(r.message); await reload(); } }
    });
  }, [into, list?.today]);

  const all = list?.bills ?? [], open = all.find((b) => b.id === openId), running = all.some((b) => b.group !== "over");
  const close = () => { const id = openId; setOpenId(null); if (id) requestAnimationFrame(() => focusRow(id)); };
  const pick = (run: () => unknown) => () => { setMenu(null); setMore(null); void run(); };
  const add = (starter?: Starter) => setDialog({ kind: "add", ...(starter ? { starter } : {}) });
  const main = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), beside = useRef<HTMLDivElement>(null);
  // The page opens after the whole list, so a bill opened with the keyboard takes it along; Escape brings it back.
  const aside = useRef<HTMLElement>(null), along = useRef(false);
  useEffect(() => { if (along.current) aside.current?.focus(); along.current = false; }, [openId]);
  const way: Tab = running ? tab : "list";
  useShown(main, !list ? "" : all.length ? "bills" : "none");
  useShown(panel, !list ? "" : way);
  useBeside(main, beside, wide && open ? open.id : "");
  const page = open && list && <BillPage key={open.id} bill={open} today={list.today} version={version} spending={spending} onPaid={paid} onEdit={(bill) => setDialog({ kind: "edit", bill })} onResume={resume} onMenu={setMenu} onPayment={(bill, payment) => setDialog({ kind: "payment", bill, payment })} />;

  return (
    <AmountsProvider value={money}>
    <main class="mini-root bills" data-beside={wide && open ? "" : undefined} data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      {!list ? (error ? <EmptyPanel kind="error" title="Your bills could not be read" body={error} action={{ label: "Try again", onClick: () => void reload() }} /> : <div class="bi-main" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>)
        : <div ref={main} class="bi-main" onClickCapture={(e) => { along.current = e.detail === 0; }}>
          {error && <ErrorNote error={error} />}
          {all.length === 0 ? (
            <EmptyPanel fill level={2} icon="cal" title="See your bills before they are due" body="Add your subscriptions and regular bills to see what is next, what it all costs and when to cancel. Bills never pays anything itself."
              action={{ label: "Add bill", onClick: () => add(), haspopup: "dialog" }}>
              <div class="bi-first">
                <ChipGroup label="Start with one of these" class="bi-starters">{STARTERS.map((s) => <Chip key={s.name} icon="plus" haspopup="dialog" onClick={() => add(s)}>{s.name}</Chip>)}</ChipGroup>
                <p class="muted">{`Amounts are in ${list.currency.name}. `}<LinkButton size="inline" onClick={() => setDialog({ kind: "currency" })}>Change currency</LinkButton></p>
              </div>
            </EmptyPanel>
          ) : <>
            <header class="bi-head">
              <div class="bi-sum">
                <p class="bi-to-come">{running ? <Figures text={toComeText(list, inWords)} /> : "No bills are running now"}</p>
                {running && <p class="muted"><Figures text={averageText(list, inWords)} /></p>}
              </div>
              <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => add()}>Add bill</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: r.right - 250, y: r.bottom + 4 }); }} />
            </header>
            {running && <Tabs label="Ways to look at your bills" value={tab} onChange={setTab} items={[{ value: "list", label: "Coming up" }, { value: "months", label: "By month" }, { value: "costs", label: "Costs" }]} />}
            <div ref={panel}>
            {way === "months" ? <MonthsView today={list.today} version={version} onOpen={setOpenId} />
              : way === "costs" ? <CostsView data={list} onOpen={setOpenId} />
              : <BillList data={list} held={held} openId={wide ? openId : null} onOpen={setOpenId} onPaid={paid} onKeep={(d) => void keep(d)} onCancel={(id) => void cancel(id)} />}
            </div>
          </>}
        </div>}
      {wide && open && (
        // Escape puts the bill away, as it does the sheet a narrow pane shows it in.
        <aside ref={aside} tabIndex={-1} class="bi-beside" aria-label={open.name} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) close(); }}>
          <div ref={beside} class="bi-beside-card"><header class="bi-beside-head"><h2>{open.name}</h2><IconButton icon="x" label="Close" onClick={close} /></header>
          {page}</div>
        </aside>
      )}
      {!wide && open && <Sheet title={open.name} width={420} scrim onClose={close}>{page}</Sheet>}
      {menu && <Popover x={menu.x} y={menu.y} width={210} label={`More for ${menu.bill.name}`} onClose={() => setMenu(null)}>
        {menu.bill.group !== "over" && <><MenuItem icon="x" onClick={pick(() => cancel(menu.bill.id))}>I cancelled it</MenuItem><MenuSep /></>}
        <MenuItem icon="trash" danger onClick={pick(() => remove(menu.bill))}>Delete</MenuItem>
      </Popover>}
      {more && list && <Popover x={more.x} y={more.y} width={250} label="More" onClose={() => setMore(null)}>
        {running && <MenuItem icon="copy" onClick={pick(copy)}>Copy as text</MenuItem>}
        <MenuItem icon="bell" sub={reminder.on ? clock(reminder.at) : undefined} onClick={pick(() => setDialog({ kind: "remind" }))}>Remind me in the morning</MenuItem>
        <MenuItem icon="globe" sub={list.currency.code} onClick={pick(() => setDialog({ kind: "currency" }))}>Currency</MenuItem>
      </Popover>}
      {dialog?.kind === "add" && <BillForm starter={dialog.starter} spending={spending} onSave={(v) => saveBill(v)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "edit" && <BillForm bill={dialog.bill} spending={spending} onSave={(v) => saveBill(v, dialog.bill)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "payment" && <PaymentDialog bill={dialog.bill} payment={dialog.payment} paying={dialog.paying} today={list?.today ?? ""} spending={spending} onSave={(v) => savePayment(dialog.bill, v, dialog.paying)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "currency" && list && <CurrencyDialog code={list.currency.code} hasBills={all.length > 0} onSave={saveCurrency} onClose={() => setDialog(null)} />}
      {dialog?.kind === "remind" && <RemindDialog was={reminder} onClose={() => setDialog(null)} onSave={async (r) => { await setReminder(r); setDialog(null); say(r.on ? `Reminder on, at ${clock(r.at)}` : "Reminder off"); }} />}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
    </AmountsProvider>
  );
}
