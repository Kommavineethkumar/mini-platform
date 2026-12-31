// The app's one screen: the header, three ways to look at the bills, what the team pays for, and one of them beside or over the list. App holds what is on
// screen; every change goes through the worker's actions, and what the worker answers is what is shown.
import { saveCsv, saveIcs } from "@mini/bring/save";
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { mineId, mineKey } from "@mini/sdk/linked";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { crossing, tellFirstDone } from "@mini/sdk/firstDone";
import { asksFirstStep, Badge, Button, EmptyPanel, ErrorNote, IconButton, LinkButton, MenuItem, MenuSep, markActed, pickReceipt, Popover, Sheet, Skeleton, type StackToast, Tabs, ToastStack, RollingFigures, useKeepFocus } from "@mini/kit";
import { LeftForm } from "@mini/kit/src/keptForm";
import { useBesidePlace } from "@mini/kit/src/besidePlace";
import { useWide } from "@mini/kit/src/useWide";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AmountsProvider, sayAmount } from "./amounts";
import { asksFirst } from "./asking";
import { BillForm, BillPage, CalendarView, ImportBills, PaydayDialog, TeamDialog, TeamPage } from "./later";
import type { FormValues } from "./BillForm";
import { BillLine } from "./BillLine";
import { BillList, type Held } from "./BillList";
import type { MenuAt } from "./BillPage";
import { copyText } from "@mini/kit/src/copyText";
import type { BillInput } from "./core";
import { dayTitle } from "./calendar";
import { DayPanel } from "./CalendarDay";
import { focusDay } from "./CalendarView";
import { CostsView } from "./CostsView";
import { CurrencyDialog } from "./CurrencyDialog";
import { MonthsView } from "./MonthsView";
import { localDay } from "./days";
import { sameKeeper } from "./keeper";
import { useBeside, useShown } from "./motion";
import { openInTables } from "./openInTables";
import { asText, averageText, type BillOut, billsWord, type Decision, nextText, type PastPayment, type PriceChange, type Say, toComeText } from "./outlook";
import type { PaymentOut } from "./payments";
import { type PaymentChange, PaymentDialog } from "./PaymentDialog";
import { PaydayPart } from "./PaydayPart";
import type { PaydayInput } from "./payday";
import { PAGE_INTENT, type PageBill, readPageBill } from "./fromPage";
import { clock } from "./remind";
import { RemindDialog, useReminder } from "./RemindDialog";
import { StepBackDialog } from "./StepBackDialog";
import { sayPrice, sayYear } from "./Price";
import { LimitDialog } from "./LimitDialog";
import { type Limit, maySetLimit } from "./limit";
import { teamCsv, teamText } from "./teamFile";
import { TeamHead, TeamList } from "./TeamList";
import { countedFrom, isLong, needsMe, type Row, subKey, type Told, yearly } from "./teamSubs";
import { asksMe, type WishRow } from "./wishes";
import { WishPage } from "./WishPage";
import { bills, explain, useBills } from "./useBills";
import { useCalendar, useRoomy } from "./useCalendar";
import { usePrices } from "./usePrices";
import { useSpending } from "./useSpending";
import { type Back, useTeamSubs } from "./useTeamSubs";
import { moneyIn } from "@mini/sdk/view-money";
import type { Undo } from "./worker";

const TITLE = "Bills";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
/** From this many bills on, what comes next is worth a place in sight. */
const A_FEW = 3;

type Tab = "list" | "calendar" | "months" | "costs" | "team";
type Open = { kind: "add"; page?: PageBill; /** The day its next payment is on. */ day?: string } | { kind: "edit"; bill: BillOut } | { kind: "payment"; bill: BillOut; payment: PastPayment; paying?: boolean } | { kind: "currency" } | { kind: "import"; brought?: BroughtFile[] } | { kind: "remind" } | { kind: "payday" } | { kind: "limit" } | { kind: "tell"; bill?: BillOut } | { kind: "retell"; row: Row } | { kind: "stepBack"; rows: Row[] } | { kind: "wish"; row: WishRow; start?: boolean };
/** `of`: the bill it is about. `holds`: that bill keeps its place in the list while the message shows. */
type Message = StackToast & { of?: string; holds?: boolean };

/** A subscription of the team's, from the launcher or the widget. */
const sharedOf = (params: unknown): string | null => { const key = (params as { shared?: unknown } | null | undefined)?.shared; return typeof key === "string" && key ? key : null; };
const billIn = (params: unknown): string | null => { const id = (params as { bill?: unknown } | null | undefined)?.bill; return typeof id === "string" ? id : null; };
/** A bill can stand on several days of the calendar: the row the keyboard is back on already is the one it was opened from. */
const focusRow = (id: string) => { const row = `li[data-id="${CSS.escape(id)}"]`; if (!document.activeElement?.closest(row)) document.querySelector<HTMLElement>(`${row} button`)?.focus(); };

export function App() {
  const { list, payday, version, error, reload } = useBills();
  const wide = useWide();
  const [reminder, setReminder] = useReminder();
  const spending = useSpending(list?.currency.code), watches = usePrices(list, reload);
  const [tab, setTab] = useState<Tab>("list");
  const [openId, setOpenId] = useState<string | null>(() => billIn(mini.view?.params));
  const [dialog, setDialog] = useState<Open | null>(null);
  // A file chosen in Mini's "Bring something in" opens the import with it; something half written stays.
  useBrought((take) => onBroughtFiles(mini, take), (brought) => (windowOpen() ? "Finish or close what is open in Bills first." : setDialog({ kind: "import", brought })));
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [held, setHeld] = useState<Held>(new Map());
  const [toasts, setToasts] = useState<Message[]>([]);
  const toastId = useRef(0);
  const [workspace, setWorkspace] = useState(() => mini.context?.workspace), [openSubKey, setSubOpen] = useState<string | null>(null);
  /** A teammate's link, or one chosen in the launcher, that waits for the list. */
  const [sent, setSent] = useState<string | null>(() => sharedOf(mini.view?.params));
  /** One of the person's own bills, from what it is linked to in another app: it waits for the list too. */
  const [wanted, setWanted] = useState<string | null>(null);
  /** Mini asked for the first step (`startWith: "first"`), and how often. `lined`: the first bills are being typed as lines. */
  const [first, setFirst] = useState(() => (asksFirstStep(mini.view?.params) ? 1 : 0)), [lined, setLined] = useState(false);
  /** A bill the Browser read on a page: it waits for the list, whose currency it is typed in. */
  const [read, setRead] = useState<PageBill | null>(() => readPageBill(mini.view?.params, localDay(Date.now())));
  const today = list?.today ?? localDay(Date.now());
  const subs = useTeamSubs(workspace, today, () => failed(new Error("A change you made as the connection dropped could not be saved. The list shows what the team has.")));
  const { team, me } = subs, onTeam = !!team && tab === "team", openSub = onTeam && openSubKey ? subs.rowOf(openSubKey) : undefined;
  const wishAt = (key: string) => subs.wishes.find((w) => w.key === key), openWish = onTeam && openSubKey ? wishAt(openSubKey) : undefined, shownSub = openSub ? { key: openSub.key, title: openSub.sub.name } : openWish && { key: openWish.key, title: openWish.wish.name };
  const forMe = subs.rows.filter((r) => needsMe(r, me) || (subs.can && asksFirst(r, me, today))).length + subs.wishes.filter((w) => asksMe(w, me)).length;

  useEffect(() => mini.on("params", (p) => { const id = billIn(p), key = sharedOf(p); if (id) { setTab((t) => (t === "team" ? "list" : t)); setOpenId(id); } if (key) setSent(key); if (asksFirstStep(p)) setFirst((n) => n + 1); if ((p as { intent?: unknown } | null)?.intent === PAGE_INTENT) setRead(readPageBill(p, localDay(Date.now()))); }), []);
  useEffect(() => mini.on("context", (c) => { setWorkspace(c.workspace); setTab("list"); setSubOpen(null); setLined(false); }), []);
  // The subscription on show is one the whole team can open, so Mini gives it a discussion and "Hand to a teammate". A person's own bill never is.
  useEffect(() => { mini.shared?.show(shownSub ?? null); }, [shownSub?.key, shownSub?.title]);
  useEffect(() => mini.shared?.onOpen((key) => { const id = mineId(key); if (id) setWanted(id); else setSent(key); }), []);
  useEffect(() => {
    if (!read || !list) return;
    setRead(null);
    if (dialog) { failed(new Error("Finish or close what is open in Bills first, then add the page again.")); return; }
    setOpenId(null);
    setTab((t) => (t === "team" ? "list" : t));
    setDialog({ kind: "add", page: read });
  }, [read, list]);
  useEffect(() => {
    if (!wanted || !list) return;
    setWanted(null);
    if (!list.bills.some((b) => b.id === wanted)) { failed(new Error("That bill is not there any more.")); return; }
    setTab((t) => (t === "team" ? "list" : t));
    setOpenId(wanted);
  }, [wanted, list]);
  useEffect(() => {
    if (!sent || !list || (team && subs.state === "opening")) return;
    setSent(null);
    if (!team) { failed(new Error("That subscription is on a team's list. Switch to that workspace, then open it again.")); return; }
    setTab("team");
    if (subs.state !== "ready") return; // the tab says why
    if (subs.rowOf(sent) || wishAt(sent)) setSubOpen(sent); else failed(new Error("That subscription is no longer on the team's list."));
  }, [sent, list, team, subs.state]);
  // Counts only: the title may show on a shared screen.
  useEffect(() => {
    if (!list) return;
    const waiting = list.bills.filter((b) => b.group === "to-pay").length, soon = list.bills.filter((b) => b.group === "soon").length;
    mini.ui.setTitle(TITLE, waiting ? `${waiting} to pay` : soon ? `${billsWord(soon)} this week` : undefined);
  }, [list]);
  // The third bill, added since Bills was opened: Mini may offer to show what comes out next on the Dashboard.
  const few = useRef(crossing()).current(workspace, !!list, (list?.bills.filter((b) => !b.cancelled).length ?? 0) >= A_FEW);
  useEffect(() => tellFirstDone(few ? { what: "bills.few" } : null), [few]);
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
  /** Says what was done, with a way back. A bill has one such message, and so do imports: only the last change can be undone. */
  function say(text: string, about: { sub?: string; undo?: Undo | null; of?: string; holds?: boolean; also?: { label: string; run: () => Promise<void> } } = {}) {
    const { sub, undo, of, holds, also } = about, id = ++toastId.current;
    const back = undo && (async () => {
      let said: string | undefined, left: string | undefined;
      try {
        const r = await mini.call<{ message?: string; spending?: string } | undefined>(undo.action, undo.input);
        // Taking an import back says what stayed, because the person had changed it.
        if (undo.action === "bills.import.undo.v1") said = r?.message; else left = r?.spending;
      } catch (e) { failed(e); }
      setToasts((all) => all.filter((t) => t.id !== id));
      if (left) say("Undone", { sub: left });
      await reload();
      if (said) say(said);
      // Let go once the list is as it was, or the row would go to its next date and come back.
      if (of) hold(of);
    });
    const actions = [...(also ? [also] : []), ...(back ? [{ label: "Undo", run: back }] : [])];
    if (of && !holds) hold(of);
    setToasts((all) => [...all.filter((t) => !of || t.of !== of), { id, text, duration: TOAST_MS, ...(sub ? { sub } : {}), ...(of ? { of } : {}), ...(holds ? { holds } : {}), ...(actions.length ? { actions } : {}) }]);
  }
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  /** Says what was done to the team's list; its way back holds until someone else changes the same subscription. */
  function told(text: string, back?: Back, more?: { sub?: string; show?: () => void }) {
    const id = ++toastId.current;
    const gone = () => setToasts((all) => all.filter((t) => t.id !== id));
    const undo = back && (async () => { gone(); try { await back(); } catch (e) { failed(e); } });
    const actions = [...(more?.show ? [{ label: "Open", run: async () => { gone(); more.show?.(); } }] : []), ...(undo ? [{ label: "Undo", run: undo }] : [])];
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, ...(more?.sub ? { sub: more.sub } : {}), ...(actions.length ? { actions } : {}) }]);
  }
  /** Runs a change made outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed(e); } };

  const next = (b: BillOut) => (b.group === "over" ? undefined : nextText(b));
  /** Says that a payment is marked, and offers to write it into Spending while that is there. Undo takes both back. */
  function sayPaid(b: BillOut, r: { bill: BillOut; dates: string[]; undo: Undo | null; spending?: string }, holds?: boolean) {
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
  /** One payment of the calendar: marked, or its mark taken away. Which one is said by its day, so the others stay as they are. */
  const markDay = (p: PaymentOut) => {
    const b = list?.bills.find((x) => x.id === p.id), marked = p.state === "paid";
    if (!b) return;
    if (!marked && b.changesEachTime) { setDialog({ kind: "payment", bill: b, payment: { date: p.date, amount: p.amount, estimated: p.estimated, paid: false }, paying: true }); return; }
    void attempt(async () => {
      const r = await bills.call("bills.paid.v1", { id: b.id, date: p.date, ...(marked ? { paid: false } : {}) });
      await reload();
      if (marked) say(`Marked as not paid: ${b.name}`, { sub: r.spending ?? next(r.bill), undo: r.undo, of: b.id }); else sayPaid(b, r);
    });
  };
  const keep = (d: Decision) => attempt(async () => {
    const r = await bills.call("bills.keep.v1", { id: d.id });
    await reload();
    say(`You keep ${d.name}`, { sub: "Bills asks again before a later payment.", undo: r.undo, of: d.id });
  });
  /** The team's list is its own: what is done to a bill here changes nothing there. */
  const still = (id: string) => (team && subs.rowOf(subKey(id)) ? ` ${team} still has it on its list.` : "");
  const cancel = (id: string) => attempt(async () => {
    const r = await bills.call("bills.cancel.v1", { id });
    await reload();
    say(`Moved to Cancelled: ${r.bill.name}`, { sub: `The company is not told.${still(id)}`, undo: r.undo, of: id });
  });
  const takePrice = (c: PriceChange) => attempt(async () => {
    const r = await bills.call("bills.price.use.v1", { id: c.id, amount: c.amount });
    await reload();
    say(`Saved the new price: ${c.name}`, { sub: next(r.bill), undo: r.undo, of: c.id });
  });
  const priceStays = (c: PriceChange) => attempt(async () => {
    const r = await bills.call("bills.price.stays.v1", { id: c.id, amount: c.amount });
    await reload();
    say(`Your price stays: ${c.name}`, { sub: "Bills tells you when its page changes again.", undo: r.undo, of: c.id });
  });
  const choosePrice = (b: BillOut, key?: string | null) => attempt(async () => {
    const r = await bills.call("bills.price.choose.v1", { id: b.id, ...(key === null ? { none: true } : key === undefined ? {} : { key }) });
    await reload();
    say(r.message, { undo: r.undo, of: b.id });
  });
  const unlinkPage = (b: BillOut) => attempt(async () => {
    const r = await bills.call("bills.update.v1", { id: b.id, fromPage: null });
    await reload();
    say(`Removed the page: ${b.name}`, { undo: r.undo, of: b.id });
  });
  const openPage = (url: string) => attempt(async () => {
    const r = await mini.intents.send({ intent: "open.url", data: { url, again: true } });
    if (!r.ok && r.error) throw new Error(r.error.message);
  });
  const payItMyself = (b: BillOut) => attempt(async () => {
    const r = await bills.call("bills.update.v1", { id: b.id, payMyself: true });
    await reload();
    say(`You pay it yourself: ${b.name}`, { sub: "It stays in sight until you press Paid.", undo: r.undo, of: b.id });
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
    const more = [still(b.id).trim(), r.spending].filter(Boolean).join(" ");
    say(`Deleted: ${b.name}`, { ...(more ? { sub: more } : {}), undo: r.undo, of: b.id });
  });
  const copy = () => attempt(async () => {
    if (!list) return;
    if (!(await copyText(asText(list, inWords)))) throw new Error("The list could not be copied from this window.");
    say("Copied as text");
  });

  const copyTeam = () => attempt(async () => {
    if (!(await copyText(teamText(team ?? "the team", subs.rows, today, sayPrice, sayYear, subs.limit?.limit)))) throw new Error("The list could not be copied from this window.");
    say("Copied as text");
  });
  const exportTeam = () => attempt(async () => {
    const name = `subscriptions-${today}.csv`;
    if (!saveCsv(name, teamCsv(subs.rows))) throw new Error("The file could not be saved from this window.");
    say(`Exported ${name}`);
  });
  const exportAs = (format: "csv" | "ics") => attempt(async () => {
    const f = await bills.call("bills.export.v1", { format });
    if (format === "ics" && !f.count) throw new Error("No bill has a payment to come, so there is nothing for a calendar.");
    if (!(format === "csv" ? saveCsv(f.name, f.text) : saveIcs(f.name, f.text))) throw new Error("The file could not be saved from this window.");
    say(`Exported ${f.name}`, format === "ics" ? { sub: "Open it with your calendar to add the payments." } : {});
  });

  const toTables = () => attempt(async () => {
    const done = list && await openInTables(list.bills, money, list.today);
    if (done) say(done.text, done.sub ? { sub: done.sub } : {});
  });

  // Each of these closes its dialog once the change is kept; a problem stays in the dialog, beside what was typed.
  async function saveBill(v: FormValues, bill?: BillOut) {
    if (bill && !Object.keys(v).length) { setDialog(null); return; }
    const r = await (bill ? bills.call("bills.update.v1", { id: bill.id, ...v }) : bills.call("bills.add.v1", v));
    setDialog(null);
    await reload();
    say(`${bill ? "Saved" : "Added"}: ${r.bill.name}`, { sub: next(r.bill), undo: r.undo, of: r.bill.id });
  }
  /** From the first line: a problem stays beside what was typed, and the line stays for the next one. */
  async function addLine(v: BillInput) { await saveBill(v); setLined(true); }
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
    const r = await bills.call("bills.currency.set.v1", { currency });
    setDialog(null);
    await reload();
    say(`Amounts are now in ${r.currency.name}`, r.undo ? { undo: r.undo } : {});
  }

  async function savePayday(next: PaydayInput | null) {
    const r = await bills.call("bills.payday.set.v1", next ?? { remove: true });
    setDialog(null);
    await reload();
    if (r.undo) say(next ? "Saved when you are paid" : "Removed when you are paid", { sub: next ? r.message : undefined, undo: r.undo, of: "payday" });
  }

  // The bills with the switch on have their payments written once a day, and again after a change to one of them.
  const into = list && spending.there && spending.ready ? list.bills.filter((b) => b.intoSpending).map((b) => `${b.id} ${b.next}`).join() : "";
  useEffect(() => {
    if (!into) return;
    void attempt(async () => {
      for (let more = true; more;) { const r = await bills.call("bills.spending.write.v1", {}); more = r.more && r.written > 0; if (r.message) { say(r.message); await reload(); } }
    });
  }, [into, list?.today]);

  const openTeams = (key: string) => { setOpenId(null); setTab("team"); setSubOpen(key); };
  const quick = (work: () => Promise<Back>, words: string, sub?: string) => void attempt(async () => told(words, await work(), { sub }));
  const nobody = "Bills cancels nothing itself.";
  const sought = (all: readonly Row[]) => `${team} sees that ${all.length === 1 ? `it needs someone: ${all[0]?.sub.name}` : `${all.length} subscriptions need someone`}`;
  const onSub = {
    onOpen: setSubOpen, onAdd: () => setDialog({ kind: "tell" }),
    onKeep: (r: Row) => quick(() => subs.keep(r), `${team} keeps ${r.sub.name}`, r.where === "decide" && isLong(r.sub) ? "Bills asks again before it renews after that." : undefined),
    onPlan: (r: Row) => quick(() => subs.planCancel(r), `To be cancelled: ${r.sub.name}`, nobody),
    onCancelled: (r: Row) => quick(() => subs.cancelled(r), `Moved to Cancelled: ${r.sub.name}`, "The company is not told."),
    onWould: (w: WishRow) => void attempt(() => subs.use(w, true)),
    onUse: (r: { key: string }, uses: boolean | undefined) => void attempt(() => subs.use(r, uses)),
    onLookAfter: (r: Row) => quick(() => subs.lookAfter(r), `You look after ${r.sub.name}`),
  };
  const onSubPage = {
    onResume: (r: Row) => quick(() => subs.resume(r), `In use again: ${r.sub.name}`),
    onAsk: (r: Row, on: boolean) => quick(() => subs.question(r, on), `${on ? "Asked everyone" : "No longer asked"}: ${r.sub.name}`, on ? "Those who said so lately are not asked again." : undefined),
    // With others of the same person's, they are asked for together.
    onOffer: (r: Row) => { const rows = sameKeeper(subs.rows, r, me); if (rows.length > 1) setDialog({ kind: "stepBack", rows }); else quick(() => subs.offer(rows), sought(rows)); },
    onEndOffer: (r: Row) => quick(() => subs.endOffer(r), `No longer asked: ${r.sub.name}`),
    onEdit: (r: Row) => setDialog({ kind: "retell", row: r }),
    onStop: (r: Row) => quick(async () => { const back = await subs.stop(r); setSubOpen(null); return back; }, `Off ${team}'s list: ${r.sub.name}`),
  };
  const onWish = {
    onStart: (row: WishRow) => setDialog({ kind: "wish", row, start: true }), onRewish: (row: WishRow) => setDialog({ kind: "wish", row }),
    onRefuse: (w: WishRow) => quick(() => subs.refuse(w), `Not now: ${w.wish.name}`, `${w.wish.by.name} sees that you said so.`),
    onAgain: (w: WishRow) => quick(() => subs.wishAgain(w), `Asked again: ${w.wish.name}`),
    onWithdraw: (w: WishRow) => quick(async () => { const back = await subs.withdraw(w); setSubOpen(null); return back; }, `Off ${team}'s list: ${w.wish.name}`),
  };
  async function askFor(t: Told) {
    const { key, back } = await subs.wish(t);
    setDialog(null);
    told(`Asked for: ${t.name.trim()}`, back, { sub: `Everyone in ${team} sees it, and can say whether they would use it.`, show: () => openTeams(key) });
  }
  async function saveWish(t: Told, row: WishRow, start?: boolean) {
    const back = await (start ? subs.start(row, t) : subs.rewish(row, t));
    setDialog(null);
    told(start ? `${team} pays for ${t.name.trim()} now` : `Saved: ${t.name.trim()}`, back, start ? { sub: "You look after it until someone else does." } : undefined);
  }
  async function shareSub(t: Told, bill?: BillOut) {
    // Next on 28 February though it is paid on the 30th: the team goes back to the 30th too.
    const day = bill && !t.last && t.next === bill.next && t.every === bill.every && t.unit === bill.unit ? (await bills.call("bills.bill.v1", { id: bill.id })).usualDay : undefined;
    const { key, back } = await subs.share(day ? { ...t, start: countedFrom(t, day, today) } : t, bill?.id);
    setDialog(null);
    told(`${bill ? "Shared" : "Added"}: ${t.name.trim()}`, back, { sub: `Everyone in ${team} sees it.`, show: () => openTeams(key) });
  }
  async function setLimit(next: Pick<Limit, "amount" | "currency"> | null) {
    const back = await subs.setLimit(next);
    setDialog(null);
    told(next ? `Limit for a year: ${sayPrice(next.amount, next.currency)}` : "No limit for a year any more", back, next ? { sub: `Everyone in ${team} sees how much is left.` } : undefined);
  }
  async function changeSub(t: Told, row: Row) {
    const back = await subs.change(row, t);
    setDialog(null);
    told(`Saved: ${t.name.trim()}`, back);
  }
  const theirs = (b: BillOut) => (team ? subs.rowOf(subKey(b.id)) : undefined);

  const all = list?.bills ?? [], open = onTeam ? undefined : all.find((b) => b.id === openId), running = all.some((b) => b.group !== "over");
  // For "Linked items" alone: nobody else hears of the person's own bill.
  const linkable = open ? { key: mineKey(open.id), title: open.name } : shownSub;
  useEffect(() => { mini.shared?.linkable?.(linkable ?? null); }, [linkable?.key, linkable?.title]);
  const close = () => {
    if (dayBeside && cal.day) { const day = cal.day; cal.open(null); requestAnimationFrame(() => focusDay(day)); return; }
    const id = onTeam ? openSubKey : openId; if (onTeam) setSubOpen(null); else setOpenId(null); if (id) requestAnimationFrame(() => focusRow(id));
  };
  const pick = (run: () => unknown) => () => { setMenu(null); setMore(null); void run(); };
  const openMore = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: r.right - 250, y: r.bottom + 4 }); };
  const add = () => setDialog({ kind: "add" });
  // The line for the first bills is put away with its own button: the keyboard goes to the nearest thing left.
  const whole = useRef<HTMLElement>(null);
  useKeepFocus(whole);
  const main = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), beside = useRef<HTMLDivElement>(null);
  // The page opens after the whole list, so a bill opened with the keyboard takes it along; Escape brings it back.
  const aside = useRef<HTMLElement>(null), along = useRef(false);
  const way: Tab = onTeam ? "team" : running && tab !== "team" ? tab : "list";
  // A day of the calendar opens in the same place, where the grid keeps room for its names. A bill opened from it takes the place, and gives it back.
  const roomy = useRoomy(), cal = useCalendar(way === "calendar", today, version), dayBeside = way === "calendar" && roomy && !open && !!cal.day;
  useEffect(() => { if (along.current) aside.current?.focus(); along.current = false; }, [openId, dayBeside && cal.day]);
  useShown(main, !list ? "" : all.length || onTeam ? "bills" : "none");
  useShown(panel, !list ? "" : way);
  const besideId = open?.id ?? shownSub?.key ?? (dayBeside && cal.day ? cal.day : undefined);
  useBesidePlace(whole, ".bi-main", wide ? besideId : null);
  useBeside(main, beside, wide ? (besideId ?? "") : "");
  const page = open && list && <BillPage reminding={reminder.on} key={open.id} bill={open} today={list.today} version={version} spending={spending} onPaid={paid} onEdit={(bill) => setDialog({ kind: "edit", bill })} onResume={resume} onMine={(b) => void payItMyself(b)} onMenu={setMenu} onPayment={(bill, payment) => setDialog({ kind: "payment", bill, payment })}
    watches={watches} change={list.priceChanges.find((c) => c.id === open.id)} onUse={(c) => void takePrice(c)} onStays={(c) => void priceStays(c)} onCancel={(id) => void cancel(id)} onChoose={(b, key) => void choosePrice(b, key)} onOpenPage={(url) => void openPage(url)} onUnlink={(b) => void unlinkPage(b)} />;
  const own = openSub && all.find((b) => subKey(b.id) === openSub.key);
  const subPage = openSub && <TeamPage key={openSub.key} row={openSub} today={today} subs={subs} {...onSub} {...onSubPage} {...(own ? { onOwn: () => { setTab("list"); setOpenId(own.id); } } : {})} />;
  const wishPage = openWish && <WishPage key={openWish.key} row={openWish} today={today} subs={subs} {...onWish} onUse={onSub.onUse} />;
  const onCalendar = { onOpen: setOpenId, onMark: markDay, onAdd: (day: string) => setDialog({ kind: "add", day }), onPayday: () => setDialog({ kind: "payday" }) };
  const dayPage = dayBeside && <DayPanel cal={cal} bills={all} {...onCalendar} />;
  const shown = page || subPage || wishPage || dayPage, shownName = open?.name ?? shownSub?.title ?? (dayBeside && cal.day ? dayTitle(cal.day, today) : "");
  const teamTab = { value: "team" as const, label: <span class="bi-tab">{team}{forMe > 0 && <><Badge>{forMe}</Badge><span class="sr-only"> for you</span></>}</span> };
  const tabs = (team || running) && <Tabs label="Ways to look at your bills" value={way} onChange={setTab} items={[...(running ? [{ value: "list" as const, label: "Coming up" }, { value: "calendar" as const, label: "Calendar" }, { value: "months" as const, label: "By month" }, { value: "costs" as const, label: "Costs" }] : [{ value: "list" as const, label: "My bills" }]), ...(team ? [teamTab] : [])]} />;

  return (
    <AmountsProvider value={money}>
    <main ref={whole} class="mini-root bills" data-beside={wide && shown ? "" : undefined} data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      {!list ? (error ? <EmptyPanel fill kind="error" title="Your bills could not be read" body={error} action={{ label: "Try again", onClick: () => void reload() }} /> : <div class="bi-main" aria-hidden="true"><Skeleton width="40%" height={24} /><Skeleton height={48} radius={10} /><Skeleton height={48} radius={10} /></div>)
        : <div ref={main} class="bi-main" onClickCapture={(e) => { along.current = e.detail === 0; }}>
          {error && <ErrorNote error={error} />}
          <LeftForm key={mini.context.workspace} host={mini} what="a bill" busy={!!dialog} nameOf={(id) => all.find((b) => b.id === id)?.name}
            onGoOn={(id) => { const bill = all.find((b) => b.id === id); setDialog(bill ? { kind: "edit", bill } : { kind: "add" }); }} />
          {/* The tabs stay where they were pressed: on top while there are no bills of one's own, below the sum when there are. */}
          {onTeam ? <>{all.length === 0 && tabs}<TeamHead subs={subs} onAdd={onSub.onAdd} onMore={openMore} />{all.length > 0 && tabs}<div ref={panel}><TeamList subs={subs} today={today} openKey={wide ? openSubKey : null} {...onSub} /></div></> : all.length === 0 ? <>{tabs}
            <EmptyPanel fill level={2} icon="cal" title="See your bills before they are due" body="Type a bill the way you would say it. You see what is next and what it all costs in a year. Bills never pays anything itself.">
              <div class="bi-first">
                <BillLine today={list.today} asked={first} bills={all} onAdd={addLine} />
                <p class="muted">{`Amounts are in ${list.currency.name}. `}<LinkButton size="inline" onClick={() => setDialog({ kind: "currency" })}>Change currency</LinkButton></p>
                <p class="muted">{"Do you have a list already? "}<LinkButton size="inline" onClick={() => setDialog({ kind: "import" })}>Import it</LinkButton>{". Rather fill in a form? "}<LinkButton size="inline" haspopup="dialog" onClick={add}>Add bill</LinkButton></p>
              </div>
            </EmptyPanel>
          </> : <>
            <header class="bi-head">
              <div class="bi-sum">
                <p class="bi-to-come mini-home-figure">{running ? <RollingFigures text={toComeText(list, inWords)} /> : "No bills are running now"}</p>
                {running && <p class="muted"><RollingFigures text={averageText(list, inWords)} /></p>}
              </div>
              <span class="bi-head-acts">
                <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => add()}>Add bill</Button>
                <IconButton icon="more" label="More" haspopup="menu" onClick={openMore} />
              </span>
            </header>
            {/* It comes in the place of the empty screen's own line, so the keyboard goes on in it. */}
            {lined && <BillLine today={list.today} asked={1} bills={all} onAdd={addLine} onClose={() => setLined(false)} />}
            {tabs}
            <div ref={panel}>
            {way === "calendar" ? <CalendarView cal={cal} bills={all} beside={roomy} {...onCalendar} />
              : way === "months" ? <MonthsView today={list.today} version={version} onOpen={setOpenId} />
              : way === "costs" ? <CostsView data={list} onOpen={setOpenId} />
              : <>{payday && running && <PaydayPart data={payday} bills={all} onOpen={setOpenId} onMark={markDay} onChange={onCalendar.onPayday} />}<BillList data={list} held={held} openId={wide ? openId : null} onOpen={setOpenId} onPaid={paid} onKeep={(d) => void keep(d)} onCancel={(id) => void cancel(id)} onUse={(c) => void takePrice(c)} /></>}
            </div>
          </>}
        </div>}
      {wide && shown && (
        // Escape puts the bill away, as it does the sheet a narrow pane shows it in.
        <aside ref={aside} tabIndex={-1} class="bi-beside" aria-label={shownName} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) close(); }}>
          <div ref={beside} class="bi-beside-card mini-home-card"><header class="bi-beside-head"><h2>{shownName}</h2><IconButton icon="x" label="Close" onClick={close} /></header>
          {shown}</div>
        </aside>
      )}
      <p class="sr-only" role="status">{wide && shown ? `${shownName} is open beside the ${way === "calendar" ? "calendar" : "list"}` : ""}</p>
      {!wide && shown && <Sheet title={shownName} width={420} scrim onClose={close}>{shown}</Sheet>}
      {menu && <Popover x={menu.x} y={menu.y} width={team ? 250 : 210} label={`More for ${menu.bill.name}`} onClose={() => setMenu(null)}>
        {team && (theirs(menu.bill) ? <MenuItem icon="users" onClick={pick(() => openTeams(subKey(menu.bill.id)))}>{`Open it on ${team}'s list`}</MenuItem>
          : subs.can && menu.bill.group !== "over" && <MenuItem icon="share" onClick={pick(() => setDialog({ kind: "tell", bill: menu.bill }))}>{`Share with ${team}…`}</MenuItem>)}
        {menu.bill.group !== "over" && <><MenuItem icon="x" onClick={pick(() => cancel(menu.bill.id))}>I cancelled it</MenuItem><MenuSep /></>}
        <MenuItem icon="trash" danger onClick={pick(() => remove(menu.bill))}>Delete</MenuItem>
      </Popover>}
      {more && onTeam && <Popover x={more.x} y={more.y} width={250} label="More" onClose={() => setMore(null)}>
        {subs.rows.some((r) => r.where !== "over") && <MenuItem icon="copy" onClick={pick(copyTeam)}>Copy as text</MenuItem>}
        {subs.can && maySetLimit(me) && <MenuItem icon="flag" sub={subs.limit && sayPrice(subs.limit.limit.amount, subs.limit.limit.currency)} onClick={pick(() => setDialog({ kind: "limit" }))}>Limit for a year</MenuItem>}
        <MenuItem icon="bell" sub={reminder.on ? clock(reminder.at) : undefined} onClick={pick(() => setDialog({ kind: "remind" }))}>Remind me in the morning</MenuItem>
        {subs.rows.length > 0 && <><MenuSep /><MenuItem icon="download" onClick={pick(exportTeam)}>Export as CSV</MenuItem></>}
      </Popover>}
      {more && list && !onTeam && <Popover x={more.x} y={more.y} width={250} label="More" onClose={() => setMore(null)}>
        {running && <MenuItem icon="copy" onClick={pick(copy)}>Copy as text</MenuItem>}
        <MenuItem icon="bell" sub={reminder.on ? clock(reminder.at) : undefined} onClick={pick(() => setDialog({ kind: "remind" }))}>Remind me in the morning</MenuItem>
        {(running || payday) && <MenuItem icon="flag" sub={payday?.howOften} onClick={pick(onCalendar.onPayday)}>When you are paid</MenuItem>}
        <MenuItem icon="globe" sub={list.currency.code} onClick={pick(() => setDialog({ kind: "currency" }))}>Currency</MenuItem>
        <MenuSep />
        <MenuItem icon="image" onClick={pick(() => pickReceipt((ask) => mini.intents.send(ask), (m) => failed(new Error(m))))}>Add from a receipt</MenuItem>
        <MenuItem icon="upload" onClick={pick(() => setDialog({ kind: "import" }))}>Import bills</MenuItem>
        <MenuItem icon="download" onClick={pick(() => exportAs("csv"))}>Export as CSV</MenuItem>
        {running && <MenuItem icon="grid" onClick={pick(toTables)}>Open in Tables</MenuItem>}
        {running && <MenuItem icon="cal" onClick={pick(() => exportAs("ics"))}>Export to a calendar</MenuItem>}
      </Popover>}
      {dialog?.kind === "add" && <BillForm page={dialog.page} day={dialog.day} bills={all} onOpen={(b) => { setDialog(null); setOpenId(b.id); }} spending={spending} watches={watches} reminding={reminder.on} onRemind={() => setReminder({ ...reminder, on: true })} onSave={(v) => saveBill(v)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "edit" && <BillForm bill={dialog.bill} spending={spending} watches={watches} reminding={reminder.on} onRemind={() => setReminder({ ...reminder, on: true })} onSave={(v) => saveBill(v, dialog.bill)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "payment" && <PaymentDialog bill={dialog.bill} payment={dialog.payment} paying={dialog.paying} today={list?.today ?? ""} spending={spending} onSave={(v) => savePayment(dialog.bill, v, dialog.paying)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "currency" && list && <CurrencyDialog code={list.currency.code} hasBills={all.length > 0} onSave={saveCurrency} onClose={() => setDialog(null)} />}
      {dialog?.kind === "import" && <ImportBills brought={dialog.brought} onDone={async (message, undo) => { await reload(); say(message, { undo, of: "import" }); }} onFail={failed} onClose={() => setDialog(null)} />}
      {dialog?.kind === "remind" && <RemindDialog was={reminder} onClose={() => setDialog(null)} onSave={async (r) => { await setReminder(r); setDialog(null); say(r.on ? `Reminder on, at ${clock(r.at)}` : "Reminder off"); }} />}
      {dialog?.kind === "payday" && <PaydayDialog was={payday?.paid} today={today} onSave={savePayday} onRemove={() => savePayday(null)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "tell" && list && team && <TeamDialog team={team} bill={dialog.bill} currency={list.currency.code} today={today} onSave={(t, asks) => (asks ? askFor(t) : shareSub(t, dialog.bill))} onClose={() => setDialog(null)} />}
      {dialog?.kind === "wish" && list && team && <TeamDialog team={team} wish={dialog.row.wish} start={dialog.start} currency={list.currency.code} today={today} onSave={(t) => saveWish(t, dialog.row, dialog.start)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "limit" && list && team && <LimitDialog team={team} limit={subs.limit?.limit} sums={yearly(subs.rows)} currency={list.currency.code} onSave={setLimit} onClose={() => setDialog(null)} />}
      {dialog?.kind === "stepBack" && team && <StepBackDialog team={team} rows={dialog.rows} me={me} onSave={async (all) => { const back = await subs.offer(all); setDialog(null); told(sought(all), back); }} onClose={() => setDialog(null)} />}
      {dialog?.kind === "retell" && list && team && <TeamDialog team={team} row={dialog.row} currency={list.currency.code} today={today} onSave={(t) => changeSub(t, dialog.row)} onClose={() => setDialog(null)} />}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
    </AmountsProvider>
  );
}
