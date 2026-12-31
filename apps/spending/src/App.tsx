// The app's one screen: the entry line, a month (its numbers and its entries), and search in place of the month. App holds
// what is on screen; every change goes through the worker's actions, and what the worker answers is what is shown.
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineKey } from "@mini/sdk/linked";
import { asksFirstStep, askTheAgent, Banner, Button, Chip, EmptyPanel, Icon, IconButton, LinkButton, MenuItem, MenuSep, pickReceipt, Popover, Skeleton, ToastStack, useFirstField, useKeepFocus, RollingFigures } from "@mini/kit";
import { type ComponentChildren, Fragment, type RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type EntryOut, type MonthOut, nameOf } from "./answers";
import { ASIDE_TEXT, asideKeys, newlyAside } from "./aside";
import { MONTH_MAX } from "./book";
import { CategoriesDialog, CurrencyDialog, BudgetsView, EntryForm, ImportDialog, InsightsView, MoneyInDialog } from "./later";
import { CopiesDialog } from "./CopiesDialog";
import { currencyOf } from "@mini/types/currencies";
import { homeCurrency } from "@mini/types/region";
import { addMonths, dayOf, isMonth, monthName, monthOf, monthTitle } from "./days";
import { EntryLine } from "./EntryLine";
import { EntryList } from "./EntryList";
import { entriesWord } from "./importPlan";
import { BillsToCome } from "./BillsToCome";
import { MonthSide } from "./MonthSide";
import { useSettled } from "./motion";
import { openInTables } from "./openInTables";
import { type Place, placeIn, Places } from "./Places";
import { SearchView } from "./SearchView";
import { SoFarDialog } from "./SoFarDialog";
import { type Desk, messageOf, minorOf, saveFile, type SetupOut, signedOf, spending, type Undo } from "./shared";
import { starters } from "./money";
import { moneyIn, spokenMoney } from "@mini/sdk/view-money";

/** How long a message with a way back stays. */
const TOAST_MS = 8000;
/** A way back that takes longer than this says that it is at work. */
const SLOW_MS = 1000;
/** How long the entry just added stays marked. */
const MARK_MS = 4000;
/** With more months than this, one is chosen from a list and not only stepped to. */
const A_FEW = 2;
/** Several stored values change together: they are read once. */
const SETTLE_MS = 120;

interface Told { id: number; text: string; bad?: boolean; undo?: Undo | Undo[]; show?: { label: string; run: () => void } }
type Panel = "so-far" | "categories" | "currency" | "import" | "copies" | "money-in";

/** Today, also past midnight while the app stays open and after the computer slept. */
function useToday(): string {
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const look = (): void => {
      const now = new Date();
      setToday(dayOf(now));
      clearTimeout(timer);
      timer = setTimeout(look, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 500);
    };
    look();
    const off = mini.on("visibility", (visible) => { if (visible) look(); });
    return () => { clearTimeout(timer); off(); };
  }, []);
  return today;
}

/** What stands under the entry line. A button that goes or turns off (a month with none before it, "This month") hands the keyboard to the
 *  nearest one left. A part of its own, so that `box` is there from its first render. */
function Under({ box, children }: { box: RefObject<HTMLDivElement>; children: ComponentChildren }) {
  useKeepFocus(box);
  return <div ref={box}>{children}</div>;
}

const IN_THE_WAY = "Finish or close what is open in Spending first.";

/** The months in which something was spent or came in, newest first. */
const writtenIn = (setup: SetupOut | null): string[] => [...new Set([...(setup?.months ?? []), ...(setup?.moneyIn?.months ?? [])])].sort().reverse();

/** Before anything is written down: the keyboard goes to the entry line. */
function First({ page, asked }: { page: RefObject<HTMLElement>; asked: number }) { useFirstField(page, asked); return null; }

export function App() {
  const today = useToday();
  const [chosen, setChosen] = useState<string | null>(null);
  const [setup, setSetup] = useState<SetupOut | null>(null);
  const [data, setData] = useState<MonthOut | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null), retried = useRef(false);
  // Try again goes with the error it stood beside: the keyboard goes on to the line.
  useEffect(() => { if (!error && retried.current) { retried.current = false; if (document.activeElement === document.body) line.current?.focus(); } }, [error]);
  const [text, setText] = useState("");
  const [filter, setFilterTo] = useState<string | null>(null), [stepped, setStepped] = useState(false);
  const setFilter = (name: string | null): void => { setFilterTo(name); setStepped(false); };
  const [newest, setNewest] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  /** How often entries were asked to be chosen from the menu (EntryList). */
  const [pick, setPick] = useState(0);
  const [place, setPlace] = useState<Place>("month"), [askWhole, setAskWhole] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  /** The month whose money in is shown, and one payment of it to open. */
  const [cameIn, setCameIn] = useState<{ month: string; id?: string }>({ month: "" });
  const [brought, setBrought] = useState<BroughtFile[] | undefined>();
  const [editing, setEditing] = useState<EntryOut | null>(null);
  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    if (!setup) return false;
    if (editing || (panel && panel !== "import")) return IN_THE_WAY;
    setBrought(files);
    setPanel("import");
  });
  const [asked, setAsked] = useState<string | null>(null), [copies, setCopies] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /** The list of months under the month's name. */
  const [months, setMonths] = useState<{ x: number; y: number } | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  const [said, setSaid] = useState("");
  /** How often Mini asked for the first step (`startWith: "first"`). */
  const [first, setFirst] = useState(0), page = useRef<HTMLElement>(null);
  const messages = useRef(0);
  const line = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLSpanElement>(null);

  const thisMonth = monthOf(today);
  const month = chosen ?? thisMonth;
  const wanted = useRef(month);
  wanted.current = month;
  const turn = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    const mine = ++turn.current;
    const read = () => Promise.all([spending.call("spending.setup.v1", {}), spending.call("spending.month.v1", { month: wanted.current, limit: MONTH_MAX })]);
    try {
      let [s, m] = await read();
      const guess = homeCurrency();
      if (!s.currency.decided && s.currency.code !== guess) {
        await spending.call("spending.currency.set.v1", { currency: guess });
        [s, m] = await read();
      }
      if (mine !== turn.current) return;
      setSetup(s);
      setData(m);
      setVersion((v) => v + 1);
      setError(null);
    } catch (e) {
      if (mine === turn.current) setError(messageOf(e));
    }
  }, []);

  useEffect(() => { void refresh(); }, [month, today, refresh]);
  /** What could not be read was put aside: that is said once, and as long as there are copies the menu leads to them. */
  async function lookAside(): Promise<void> {
    const cap: Parameters<typeof asideKeys>[0] = (...a) => mini.cap(...a), keys = await asideKeys(cap);
    setCopies(keys.length > 0);
    if (await newlyAside(cap, keys)) tell(ASIDE_TEXT, undefined, seeCopies);
  }
  useEffect(() => { if (version) lookAside().catch(() => { /* asked again with the next change */ }); }, [version]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const soon = (): void => { clearTimeout(timer); timer = setTimeout(() => void refresh(), SETTLE_MS); };
    const offs = [mini.on("storage.changed", soon), mini.on("visibility", (visible) => { if (visible) soon(); }), mini.on("context", soon)];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [refresh]);

  // Opened from the launcher or the widget: a month, one of its categories, or one of its entries.
  useEffect(() => mini.onViewParams((p) => {
    if (asksFirstStep(p)) setFirst((n) => n + 1);
    if (isMonth(p.month)) setChosen(p.month === monthOf(dayOf(new Date())) ? null : p.month);
    if (typeof p.category === "string") setFilter(p.category);
    if (typeof p.entry === "string") setAsked(p.entry);
    if ((p.moneyIn === true || typeof p.moneyIn === "string") && (atMoneyIn.current ? typed.current : windowOpen())) setTold({ id: ++messages.current, text: IN_THE_WAY, bad: true });
    else if (p.moneyIn === true || typeof p.moneyIn === "string") { setCameIn({ month: isMonth(p.month) ? p.month : monthOf(dayOf(new Date())), ...(typeof p.moneyIn === "string" ? { id: p.moneyIn } : {}) }); setPanel("money-in"); }
    const to = placeIn(p.place) ?? (typeof p.category === "string" || typeof p.entry === "string" ? "month" : null);
    if (to) setPlace(to);
    if (p.month !== undefined || to) setSearching(false);
  }), []);
  useEffect(() => {
    const entry = data?.entries.find((e) => e.id === asked);
    if (entry) { setEditing(entry); setAsked(null); }
  }, [data, asked]);
  // One that is linked to something in another app. It can be of any month, so they are looked through, the latest first.
  const [linked, setLinked] = useState<string | null>(null), typed = useRef(false), onForm = useRef(false), atMoneyIn = useRef(false);
  onForm.current = !!editing;
  atMoneyIn.current = panel === "money-in" && !editing;
  useEffect(() => mini.shared?.onOpen(setLinked), []);
  useEffect(() => {
    if (linked === null || !setup) return;
    setLinked(null);
    const problem = (text: string): void => setTold({ id: ++messages.current, text, bad: true });
    const inTheWay = (): boolean => { const on = onForm.current ? typed.current : windowOpen(); if (on) problem(IN_THE_WAY); return on; };
    if (inTheWay()) return;
    void (async () => {
      for (const m of setup.months) {
        const entry = (await spending.call("spending.month.v1", { month: m, limit: MONTH_MAX })).entries.find((e) => mineKey(e.id) === linked);
        // The person may have begun something while the months were read.
        if (entry) { if (!inTheWay()) setEditing(entry); return; }
      }
      problem("That entry is not there any more.");
    })().catch((e) => problem(messageOf(e)));
  }, [linked, setup]);
  useEffect(() => { mini.shared?.linkable?.(editing ? { key: mineKey(editing.id), title: nameOf(editing) } : null); }, [editing?.id]);

  useEffect(() => {
    if (!newest) return;
    const t = setTimeout(() => setNewest(null), MARK_MS);
    return () => clearTimeout(t);
  }, [newest]);

  const money = useMemo(() => setup && moneyIn({ code: setup.currency.code, scale: setup.currency.keptDecimals }), [setup?.currency.code, setup?.currency.keptDecimals]);
  const total = data && money ? money.say(minorOf(data.total, money)) : null;
  useEffect(() => { mini.ui.setTitle("Spending", total && data?.count ? `${total} in ${monthName(data.month, today)}` : undefined); }, [total, data?.count, data?.month, today]);

  // The same words can be said again after the next panel.
  useEffect(() => { if (panel) setSaid(""); }, [panel]);

  const blank = setup?.months.length === 0 && !setup.moneyIn;
  // A category stays chosen from month to month, so its months can be compared. One with nothing in it is only said so where a step led there.
  const only = filter !== null && (data?.byCategory.some((c) => c.name === filter && c.count > 0) || (stepped && setup?.categories.some((c) => c.name === filter))) ? filter : null;
  const whole = useRef<HTMLDivElement>(null), monthBox = useRef<HTMLDivElement>(null), entriesBox = useRef<HTMLDivElement>(null);
  useSettled({ mode: !setup || !data ? "" : searching ? "search" : blank ? "first" : place, month: data ? `${data.month} ${data.count > 0}` : "", filter: only ?? "" }, whole, monthBox, entriesBox);

  if (!setup || !data || !money) {
    return (
      <main class="page mini-root" aria-busy={!error}><div class="column">
        <h1 class="sr-only">Spending</h1>
        {error ? <EmptyPanel fill kind="error" title="Your spending could not be read" body={error} action={{ label: "Try again", onClick: () => void refresh() }} /> : <div class="waiting"><Skeleton height={34} radius={8} /><Skeleton width="40%" height={24} /><Skeleton width="82%" /><Skeleton width="68%" /></div>}
      </div></main>
    );
  }

  const tell: Desk["tell"] = (message, undo, show) => setTold({ id: ++messages.current, text: message, undo, show });
  const seeCopies = { label: "See copies", run: () => { setTold(null); setPanel("copies"); } };
  const fail: Desk["fail"] = (e) => setTold({ id: ++messages.current, text: messageOf(e), bad: true });
  const goTo = (m: string): void => { setChosen(m === thisMonth ? null : m); setNewest(null); };
  const showMonth = (m: string): void => { goTo(m); setFilter(null); setPlace("month"); };
  const showCategory = (name: string): void => { setFilterTo(name); setStepped(true); setPlace("month"); };
  const step = (m: string): void => { goTo(m); setStepped(true); };
  const showMoneyIn = (m: string, id?: string): void => { setCameIn({ month: m, ...(id ? { id } : {}) }); setPanel("money-in"); };
  const amountOf = (e: EntryOut): string => money.say(minorOf(e.amount, money));
  const desk: Desk = {
    setup, money, today, tell, say: setSaid, fail, refresh, edit: setEditing, moneyIn: showMoneyIn,
    remove: (e) => {
      spending.call("spending.delete.v1", { id: e.id }).then((r) => { tell(`Deleted ${amountOf(e)}${e.what ? ` for ${e.what}` : ` in ${e.category}`}.`, r.undo); return refresh(); }, fail);
    },
    again: (e) => {
      spending.call("spending.add.v1", { amount: e.amount, what: e.what, ...(setup.categories.some((c) => c.hidden && c.name === e.category) ? {} : { category: e.category }), moneyBack: e.moneyBack, ...(e.note ? { note: e.note } : {}) }).then((r) => {
        tell(`Added ${amountOf(e)} for ${nameOf(e)} again, today.${r.budget ? ` ${r.budget}` : ""}`, r.undo, month === thisMonth ? undefined : { label: "Show this month", run: () => showMonth(thisMonth) });
        setNewest(r.entry.id);
        return refresh();
      }, fail);
    },
  };

  async function takeBack(undo: Undo | Undo[]): Promise<void> {
    setTold(null);
    const left = [undo].flat(), slow = setTimeout(() => tell("Undoing…"), SLOW_MS);
    try {
      for (let u = left[left.length - 1]; u; u = left[left.length - 1]) { await mini.call(u.action, u.input); left.pop(); }
      tell("Undone.");
    } catch (e) {
      // What was deleted is kept until all of it is back, so the same Undo goes on where it stopped.
      const more = left[left.length - 1]?.action === "spending.restore.v1" && (e as { code?: string } | null)?.code !== "not_found";
      setTold({ id: ++messages.current, text: messageOf(e), bad: true, ...(more ? { undo: left } : {}) });
    } finally { clearTimeout(slow); }
    await refresh();
  }
  /** Everything in one file. When that is more than the worker can hold at once, it is put together here from its months, the oldest first. */
  async function everything(months: readonly string[]): Promise<{ name: string; csv: string; rows: number }> {
    try { return await spending.call("spending.export.v1", {}); } catch (e) { if ((e as { code?: string } | null)?.code !== "conflict") throw e; }
    let csv = "", rows = 0;
    for (const month of [...months].reverse()) {
      const f = await spending.call("spending.export.v1", { month });
      csv += csv ? f.csv.slice(f.csv.indexOf("\n") + 1) : f.csv;
      rows += f.rows;
    }
    return { name: "spending.csv", csv, rows };
  }
  async function download(only?: string): Promise<void> {
    try {
      const f = only ? await spending.call("spending.export.v1", { month: only }) : await everything(writtenIn(setup));
      if (saveFile(f.name, f.csv)) tell(`Saved ${entriesWord(f.rows)} as ${f.name}.`); else fail(new Error("The file could not be saved from this window."));
    } catch (e) { fail(e); }
  }
  const closeSearch = (): void => { setSearching(false); setTimeout(() => searchButton.current?.querySelector("button")?.focus(), 0); };
  /** The Agent reads the photo and shows one card to check; nothing is written here until the person saves it there. */
  const fromReceipt = (): void => pickReceipt((ask) => mini.intents.send(ask), (m) => fail(new Error(m)));
  const after = (run: () => void) => (): void => { setMenu(null); run(); };

  const written = writtenIn(setup), oldest = written[written.length - 1] ?? thisMonth, last = written[0] && written[0] > thisMonth ? written[0] : thisMonth,
    // Budgets can be looked at for the month to come.
    latest = place === "budgets" && last === thisMonth ? addMonths(thisMonth, 1) : last;
  /** The months to go to: those with entries, and the one it is. */
  const every = [...new Set([thisMonth, month, ...written])].sort().reverse();
  const entries = only ? data.entries.filter((e) => e.category === only) : data.entries;
  const onlyMinor = entries.reduce((n, e) => n + signedOf(e, money), 0), onlySum = only ? money.say(onlyMinor) : "", onlySaid = spokenMoney(money, onlyMinor);

  const more = <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4 }); }} />;
  return (
    <main ref={page} class="page mini-root"><div class="column">
      <h1 class="sr-only">Spending</h1>
      {blank && !searching && <First page={page} asked={first} />}
      <EntryLine desk={desk} text={text} setText={setText} inputRef={line} shown={month} entries={data.month === month ? data.entries : []} showMonth={showMonth} onAdded={setNewest} />
      {error && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => { retried.current = true; void refresh(); }}>Try again</Button>}>{error}</Banner>}
      <p class="sr-only" role="status">{only && !searching && place === "month" ? `${only}: ${entriesWord(entries.length)}, ${onlySaid}` : said}</p>
      {!blank && !searching && <Places place={place} setPlace={setPlace} />}
      <Under box={whole}>
      {searching ? <SearchView desk={desk} version={version} shown={data.entries} onClose={closeSearch} /> : blank ? (
        <EmptyPanel level={2} icon="note" title="Write down what you spend" body="Type an amount and what it was for, then press Enter."
          actions={starters(setup.currency.code).map((s) => <Chip key={s} onClick={() => { setText(s); line.current?.focus(); }}>{s}</Chip>)}>
          <div class="first-ways">
            <p class="muted">{`Or see where ${monthName(thisMonth, today)} went, all at once.`}</p>
            <div><Button haspopup="dialog" onClick={() => setPanel("so-far")}>Add the month so far</Button><Button icon="upload" haspopup="dialog" onClick={() => setPanel("import")}>Import a file</Button></div>
            <p class="first-note muted">Have a receipt? <LinkButton size="inline" onClick={fromReceipt}>Add it from a photo or PDF</LinkButton></p>
            <p class="first-note muted">{`Amounts are in ${setup.currency.name}. `}<LinkButton size="inline" onClick={() => setPanel("currency")}>Change currency</LinkButton></p>
            {copies && <p class="first-note muted">Mini kept a copy of what it could not read. <LinkButton size="inline" onClick={() => setPanel("copies")}>See copies</LinkButton></p>}
          </div>
        </EmptyPanel>
      ) : place === "insights" ? <InsightsView desk={desk} version={version} showMonth={showMonth} /> : (
        <>
          <div class="month-bar">
            <IconButton icon="left" label="Previous month" disabled={month <= oldest} onClick={() => step(addMonths(month, -1))} />
            <h2 aria-live="polite">{every.length > A_FEW ? <button type="button" class="month-pick" title="Go to another month" aria-haspopup="menu" aria-expanded={!!months} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMonths({ x: r.left, y: r.bottom + 4 }); }}>{monthTitle(month)}<Icon name="down" size={14} /></button> : monthTitle(month)}</h2>
            <IconButton icon="right" label="Next month" disabled={month >= latest} onClick={() => step(addMonths(month, 1))} />
            {month !== thisMonth && <Button size="sm" kind="ghost" onClick={() => step(thisMonth)}>This month</Button>}
            <span class="grow" />
            <span ref={searchButton}><IconButton icon="search" label="Search all months" onClick={() => setSearching(true)} /></span>
            {more}
          </div>
          {place === "budgets" ? <div ref={monthBox}><BudgetsView desk={desk} month={month} version={version} askWhole={askWhole} onAsked={() => setAskWhole(false)} showEntries={showCategory} /></div> : <div ref={monthBox} class="month">
            {(data.count > 0 || data.moneyIn || (data.limit !== null && month === thisMonth)) && <MonthSide desk={desk} data={data} filter={only} setFilter={setFilter}>{month === thisMonth && <BillsToCome desk={desk} />}</MonthSide>}
            <div ref={entriesBox} class="list">
              {only && <p class="filter-line"><Chip pressed onRemove={() => setFilter(null)} removeLabel="Show all categories">{only}</Chip> <span class="muted num"><RollingFigures key={`${data.month} ${only}`} text={`${entriesWord(entries.length)}, ${onlySum}`} /></span></p>}
              {data.count > 0
                ? only && !entries.length ? <EmptyPanel size="compact" icon="note" title={`Nothing under ${only} in ${monthName(data.month, today)}`} /> : <EntryList key={`${data.month} ${only ?? ""}`} desk={desk} entries={entries} newest={newest} plainCategory={only !== null} pick={pick} />
                : <EmptyPanel size="compact" icon="note" title={`Nothing written down in ${monthName(month, today)}`} body={month === thisMonth ? "Type an amount and what it was for in the line at the top." : undefined} />}
            </div>
          </div>}
        </>
      )}
      </Under>

      {months && (
        <Popover label="Months" x={months.x} y={months.y} width={200} onClose={() => setMonths(null)}>
          {every.map((m, i) => <Fragment key={m}>{i > 0 && every[i - 1]?.slice(0, 4) !== m.slice(0, 4) && <MenuSep />}<MenuItem check={m === month} onClick={() => { setMonths(null); step(m); }}>{monthTitle(m)}</MenuItem></Fragment>)}
        </Popover>
      )}
      {menu && (
        <Popover label="More" x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)}>
          {place === "month" && <MenuItem icon="chart" onClick={after(() => { if (month < thisMonth) goTo(thisMonth); setPlace("budgets"); setAskWhole(true); })}>Monthly budget</MenuItem>}
          <MenuItem icon="tag" onClick={after(() => setPanel("categories"))}>Categories</MenuItem>
          <MenuItem icon="globe" sub={currencyOf(setup.currency.code).code} onClick={after(() => setPanel("currency"))}>Currency</MenuItem>
          <MenuItem icon="plus" onClick={after(() => showMoneyIn(month))}>Money in</MenuItem>
          <MenuSep />
          {place === "month" && entries.length > 0 && <MenuItem icon="check" onClick={after(() => setPick(pick + 1))}>Select entries</MenuItem>}
          {data.count > 0 && <MenuItem icon="agent" onClick={after(() => void askTheAgent((ask) => mini.intents.send(ask), "left-to-spend", (m) => fail(new Error(m))))}>Ask the Agent what is left</MenuItem>}
          <MenuItem icon="image" onClick={after(fromReceipt)}>Add from a receipt</MenuItem>
          <MenuItem icon="upload" onClick={after(() => setPanel("import"))}>Import a file</MenuItem>
          {(data.count > 0 || data.moneyIn) && <MenuItem icon="download" onClick={after(() => void download(month))}>{`Export ${monthName(month, today)}`}</MenuItem>}
          <MenuItem icon="download" onClick={after(() => void download())}>Export everything</MenuItem>
          {place === "month" && entries.length > 0 && <MenuItem icon="grid" onClick={after(() => void openInTables(desk, `${monthTitle(data.month)}${only ? `, ${only}` : ""}`, entries, data.byCategory.find((c) => c.name === only)?.count ?? data.count, !!data.moneyIn))}>Open in Tables</MenuItem>}
          {copies && <MenuItem icon="history" onClick={after(() => setPanel("copies"))}>Kept copies</MenuItem>}
        </Popover>
      )}
      {panel === "so-far" && <SoFarDialog desk={desk} onClose={() => setPanel(null)} />}
      {panel === "categories" && <CategoriesDialog desk={desk} onClose={() => setPanel(null)} />}
      {panel === "currency" && <CurrencyDialog desk={desk} onClose={() => setPanel(null)} />}
      {panel === "copies" && <CopiesDialog desk={desk} onClose={() => setPanel(null)} />}
      {panel === "money-in" && <MoneyInDialog key={`${cameIn.month} ${cameIn.id ?? ""}`} desk={desk} month={cameIn.month} open={cameIn.id} version={version} onTyped={(on) => { typed.current = on; }} onClose={() => setPanel(null)} />}
      {panel === "import" && <ImportDialog desk={desk} brought={brought} onClose={() => { setPanel(null); setBrought(undefined); }} />}
      {editing && <EntryForm key={editing.id} desk={desk} entry={editing} onTyped={(on) => { typed.current = on; }} onClose={() => setEditing(null)} />}
      <ToastStack label="Messages" center pauseOnHover pauseWhenHidden onDismiss={() => setTold(null)} items={told ? [{
        id: told.id, text: told.text, duration: TOAST_MS, ...(told.bad ? { kind: "warn" as const, icon: "warn" } : {}),
        actions: [...(told.show ? [{ label: told.show.label, run: told.show.run }] : []), ...(told.undo ? [{ label: "Undo", run: () => takeBack(told.undo as Undo | Undo[]) }] : [])],
      }] : []} />
    </div></main>
  );
}

