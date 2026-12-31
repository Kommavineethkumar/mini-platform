import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { saveCsv } from "@mini/bring/save";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineKey } from "@mini/sdk/linked";
import { Button, EmptyPanel, ErrorNote, IconButton, KindTile, LinkButton, ListRow, MenuItem, MenuSep, Pill, Popover, RemindMeDialog, Select, Skeleton, RollingFigures, type StackToast, ToastStack, useKeepFocus, useListMotion, useMakesRoom } from "@mini/kit";
import { DeletedDialog, HistoryDialog, StepButtons, useSteps } from "@mini/past";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain, vehicles } from "./api";
import { amountText, type Book, distanceText, economyText, type FillRow, isUse, type Kind, type PaperRow, type WorkRow } from "./core";
import { guessCurrency } from "@mini/types/currencies";
import { CostsDialog, FillForm, PaperForm, VehicleForm, WorkForm, ImportVehicle } from "./later";
import { dateText } from "./days";
import { gone, nextOf, spentIn } from "./known";
import { fillLook, paperLook, workLook } from "./looks";
import { toKept } from "./money";
import { useChanged, useShown } from "./motion";
import { useBook } from "./useBook";
import { useSpending } from "./useSpending";
import { sayMoney } from "./viewMoney";
import type { Added, Undo } from "./worker";

const TITLE = "Car and bike";
const TOAST_MS = 8000;
const MORE_WIDTH = 220;
/** Rows a section shows before “Show all”. */
const FEW = 5;
const PAPER_STARTERS = ["Insurance", "Pollution check", "Road tax", "Next service"];

type Open = { kind: "remind" } | { kind: "deleted" } | { kind: "history"; item: string; title: string } | { kind: "import"; brought?: BroughtFile[] } | { kind: "costs" } | { kind: "vehicle"; edit?: boolean; as?: Kind } | { kind: "fill"; row?: FillRow } | { kind: "work"; row?: WorkRow } | { kind: "paper"; row?: PaperRow; start?: string; /** It was done on this day: the next one is counted from here. */ done?: string };
type Save = "vehicles.vehicle.v1" | "vehicles.fill.v1" | "vehicles.work.v1" | "vehicles.paper.v1";

const vehicleOf = (params: unknown): string => { const v = (params as { vehicle?: unknown } | null | undefined)?.vehicle; return typeof v === "string" ? v : ""; };
const myCurrency = (): string => { try { return guessCurrency(navigator.languages, new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency([], undefined); } };

/** `of`: whose rows these are. Another vehicle's take their place all at once (App settles them), one row more or less moves by itself. */
function Part<T extends { id: string }>({ of, title, add, onAdd, rows, draw, children }: { of: string; title: string; add?: string; onAdd?: () => void; rows: readonly T[]; draw: (row: T) => ComponentChildren; children: ComponentChildren }) {
  const [every, setEvery] = useState(false), shown = every ? rows : rows.slice(0, FEW), box = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  const another = useChanged(of), unfolding = useChanged(every);
  useListMotion(box, shown.map((r) => r.id), { still: another || unfolding });
  useMakesRoom(list, every ? "all" : "", `:scope > li:nth-child(n + ${FEW + 1})`);
  return (
    <section ref={box} class="vh-part">
      <div class="vh-part-head"><h2 class="mini-home-label">{title}</h2>{onAdd && <Button size="sm" kind="ghost" icon="plus" haspopup="dialog" label={add} onClick={onAdd}>Add</Button>}</div>
      {children}
      {rows.length > 0 && (
        <div class="vh-card mini-home-list">
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul ref={list} role="list">{shown.map((r) => <li key={r.id} data-id={r.id} data-flip-key={r.id}>{draw(r)}</li>)}</ul>
        </div>
      )}
      {rows.length > FEW && <Button size="sm" kind="ghost" class="vh-all" expanded={every} onClick={() => setEvery(!every)}>{every ? "Show fewer" : `Show all ${rows.length}`}</Button>}
    </section>
  );
}

export function App() {
  const [wanted, setWanted] = useState(() => vehicleOf(mini.view?.params));
  const { shown, error, reload } = useBook(wanted), { spending, put } = useSpending(shown);
  const [dialog, setDialog] = useState<Open | null>(null), [more, setMore] = useState<{ x: number; y: number } | null>(null), [toasts, setToasts] = useState<StackToast[]>([]);
  const toastId = useRef(0), page = useRef<HTMLElement>(null), whole = useRef<HTMLDivElement>(null), top = useRef<HTMLDListElement>(null);
  useKeepFocus(page);
  useEffect(() => mini.on("params", (p) => { const id = vehicleOf(p); if (id) setWanted(id); }), []);
  useEffect(() => { if (shown) mini.ui.setTitle(TITLE, shown.dueSoon ? `${shown.dueSoon} due or soon` : shown.cars.length === 1 ? shown.cars[0]?.name : shown.cars.length ? `${shown.cars.length} vehicles` : undefined); }, [shown]);

  const book: Book | null = shown?.book ?? null, today = shown?.today ?? "";
  const close = () => setDialog(null);
  const drop = (id: StackToast["id"]) => setToasts((all) => all.filter((t) => t.id !== id));
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  // One that is linked to something in another app, once the vehicles are here.
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => mini.shared?.onOpen(setLinked), []);
  useEffect(() => {
    if (linked === null || !shown) return;
    const car = shown.cars.find((c) => mineKey(c.id) === linked);
    setLinked(null);
    if (!car) failed(new Error("That vehicle is not there any more."));
    else if (dialog) failed(new Error("Finish or close what is open in Car and bike first."));
    else setWanted(car.id);
  }, [linked, shown]);
  useEffect(() => { mini.shared?.linkable?.(book ? { key: mineKey(book.vehicle.id), title: book.vehicle.name } : null); }, [book?.vehicle.id, book?.vehicle.name]);
  const steps = useSteps({ ns: "vehicles", place: mini.context.workspace, onDone: async (said) => { await reload(); setToasts((all) => [...all.filter((t) => !t.actions), { id: ++toastId.current, text: said, duration: TOAST_MS }]); }, onError: (e) => { failed(e); void reload(); } });
  /** From a message below the page: writes a cost into Spending, or takes it out, and offers the way back. */
  async function writeInSpending(entry: string, there: boolean): Promise<void> {
    try {
      const { message, undo } = await put(entry, there), id = ++toastId.current;
      setToasts((all) => [...all, { id, text: message, duration: TOAST_MS, ...(undo ? { actions: [{ label: "Undo", run: () => { drop(id); void writeInSpending(entry, !there); } }] } : {}) }]);
    } catch (e) { failed(e); }
  }
  function tell(words: string, { undo, vehicle, version, spending: says }: Added, more?: { label: string; run: () => void }) {
    const id = ++toastId.current, text = says ? `${words}. ${says}` : words;
    const back = async () => {
      drop(id);
      setWanted(vehicle);
      await steps.takeBack(version);
    };
    steps.did(version);
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, actions: [...(more ? [{ label: more.label, run: () => { drop(id); more.run(); } }] : []), ...(undo && version ? [{ label: "Undo", run: () => void back() }] : [])] }]);
  }
  /** An import is taken back by its own action, which says what stayed. */
  async function brought(text: string, vehicle: string | undefined, undo?: Undo): Promise<void> {
    if (vehicle) setWanted(vehicle);
    await reload(vehicle);
    const id = ++toastId.current;
    const back = async () => {
      drop(id);
      try { const r = await mini.call<{ message: string }>(undo?.action ?? "", undo?.input); await reload(); await brought(r.message, undefined); } catch (e) { failed(e); }
    };
    setToasts((all) => [...all, { id, text: text.replace(/\.$/, ""), duration: TOAST_MS, ...(undo ? { actions: [{ label: "Undo", run: () => void back() }] } : {}) }]);
  }
  async function takeOut(): Promise<void> {
    setMore(null);
    try {
      const f = await vehicles.call("vehicles.export.v1", { ...(book ? { vehicle: book.vehicle.id } : {}) });
      if (!saveCsv(f.name, f.csv)) throw new Error("The file could not be saved from this window.");
      setToasts((all) => [...all, { id: ++toastId.current, text: `Saved ${f.rows} ${f.rows === 1 ? "entry" : "entries"} as ${f.name}`, duration: TOAST_MS }]);
    } catch (e) { failed(e); }
  }
  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    if (!shown) return false;
    if (dialog?.kind !== "import" && (dialog || windowOpen())) return "Finish what is open in Car and bike first.";
    setDialog({ kind: "import", brought: files });
    return undefined;
  });
  const save = (action: Save, words: string | ((what: unknown) => string)) => async (input: Record<string, unknown>) => {
    const done = await vehicles.call(action, action === "vehicles.vehicle.v1" || input.id ? input : { ...input, vehicle: book?.vehicle.id });
    close();
    if (action === "vehicles.vehicle.v1") setWanted(done.vehicle);
    await reload(done.vehicle);
    // What was just done often has a next time: it is one press away, on the row that is there or on a new one.
    const next = action === "vehicles.work.v1" && !input.id && book ? nextOf(String(input.what), book.papers) : null, day = typeof input.day === "string" ? input.day : today;
    const spend = !input.id && input.cost && spending?.ready ? { label: "Write in Spending", run: () => void writeInSpending(done.id, true) } : undefined;
    tell(typeof words === "string" ? words : words(input.what), done, next ? { label: "Set the next one", run: () => setDialog({ kind: "paper", ...next, done: day }) } : spend);
  };
  const remove = (id: string, words: string) => async () => {
    const done = await vehicles.call("vehicles.delete.v1", { id });
    close();
    await reload();
    tell(words, done);
    requestAnimationFrame(() => { if (document.activeElement === document.body) page.current?.querySelector<HTMLElement>(".btn.primary")?.focus(); });
  };

  const v = book?.vehicle ?? null;
  const say = (cost: number) => sayMoney(toKept(cost), v?.currency ?? "");
  const history = (item: string, title: string) => () => setDialog({ kind: "history", item, title });
  const common = book && { book, today, onClose: close }, beside = spending ? { spending: { spending, put } } : {};
  const isThere = (id: string): boolean => !!spending?.ids.includes(id);
  const dialogs = dialog && (
    dialog.kind === "remind" ? (book ? <RemindMeDialog what={{ text: `Look at ${book.vehicle.name}`, about: { app: mini.app.id, params: { vehicle: book.vehicle.id }, ...(mini.context.workspace ? { workspace: mini.context.workspace } : {}) } }}
      invoke={mini.invoke} onClose={close} onSet={(said) => setToasts((all) => [...all, { id: ++toastId.current, text: said, duration: TOAST_MS }])} /> : null)
    : dialog.kind === "deleted" ? <DeletedDialog ns="vehicles" what="vehicles and entries" onClose={close} onChanged={(r) => { steps.did(r.undo.input.undo); return reload(); }} />
    : dialog.kind === "history" ? <HistoryDialog ns="vehicles" item={dialog.item} title={dialog.title} onClose={close} onChanged={(r) => { steps.did(r.undo.input.undo); return reload(); }} />
    : dialog.kind === "import" ? <ImportVehicle cars={shown?.cars ?? []} shown={book?.vehicle.id} today={today} brought={dialog.brought} onDone={brought} onFail={failed} onClose={close} />
    : dialog.kind === "vehicle" ? <VehicleForm {...(dialog.edit && book ? { row: book.vehicle, onDelete: remove(book.vehicle.id, `Deleted: ${book.vehicle.name}, with everything written down about it`) } : {})} {...(dialog.as ? { kind: dialog.as } : {})} currency={v?.currency ?? myCurrency()} onSave={save("vehicles.vehicle.v1", dialog.edit ? "Vehicle changed" : "Vehicle added")} onClose={close} />
    : !common ? null
    : dialog.kind === "costs" ? <CostsDialog {...common} onFill={(row) => setDialog({ kind: "fill", row })} onWork={(row) => setDialog({ kind: "work", row })} />
    : dialog.kind === "fill" ? <FillForm {...common} {...beside} {...(dialog.row ? { row: dialog.row, onHistory: history(dialog.row.id, `Fill-up, ${dateText(dialog.row.day, today)}`), onDelete: remove(dialog.row.id, "Fill-up deleted") } : {})} onSave={save("vehicles.fill.v1", dialog.row ? "Fill-up changed" : "Fill-up added")} />
    : dialog.kind === "work" ? <WorkForm {...common} {...beside} {...(dialog.row ? { row: dialog.row, onHistory: history(dialog.row.id, dialog.row.what), onDelete: remove(dialog.row.id, `Deleted: ${dialog.row.what}`) } : {})} onSave={save("vehicles.work.v1", (what) => `${dialog.row ? "Changed" : "Added"}: ${what ?? dialog.row?.what}`)} />
    : <PaperForm {...common} {...(dialog.row ? { row: dialog.row, onHistory: history(dialog.row.id, dialog.row.what), onDelete: remove(dialog.row.id, `Deleted: ${dialog.row.what}`) } : {})} {...(dialog.start ? { start: dialog.start } : {})} {...(dialog.done ? { done: dialog.done } : {})} onSave={save("vehicles.paper.v1", (what) => `${dialog.row ? "Changed" : "Added"}: ${what ?? dialog.row?.what}`)} />
  );

  // In the first days of January it is the year that just ended that a person asks about.
  const thisYear = today.slice(0, 4), spentNow = v && book ? spentIn(book, thisYear) : null, year = spentNow ? thisYear : String(Number(thisYear) - 1), spent = spentNow ?? (book ? spentIn(book, year) : null);
  const figures: { name: string; value: string; sub?: string }[] = v && book ? [
    ...(book.economy === undefined ? [] : [{ name: isUse(v) ? (v.fuel === "kwh" ? "Power used" : "Fuel used") : v.fuel === "kwh" ? "On one kWh" : "How far it goes", value: economyText(book.economy, v) }]),
    ...(book.costPerDistance === undefined ? [] : [{ name: v.fuel === "kwh" ? "Charging cost" : "Fuel cost", value: `${say(book.costPerDistance)} per ${v.distance === "km" ? "km" : "mile"}` }]),
    ...(book.odometer === undefined ? [] : [{ name: "Odometer", value: distanceText(book.odometer, v) }]),
    ...(spent ? [{ name: `Spent in ${year}`, value: sayMoney(spent.all, v.currency), sub: [spent.fuel && spent.work ? `${sayMoney(spent.fuel, v.currency)} on ${v.fuel === "kwh" ? "charging" : "fuel"}` : "", spent.without ? `${spent.without} ${spent.without === 1 ? "has" : "have"} no cost` : ""].filter(Boolean).join(", ") }] : []),
  ] : [];
  // Another vehicle settles as one, and so does the first; a figure that can be worked out from now on settles in beside the others.
  useShown(whole, shown ? v?.id ?? "none" : "");
  useListMotion(top, figures.map((f) => f.name), { still: useChanged(v?.id) });

  return (
    <main ref={page} class="mini-root vehicles" data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      <div class="vh-main">
        {!shown ? (error ? <ErrorNote error={error} /> : <div class="vh-wait" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>)
          : !book || !v ? (
            <EmptyPanel fill level={2} icon="map" title="What do you drive or ride?" body="Write down each fill-up and see how far a litre really goes. Keep the last day of the insurance and the next service here too.">
              <div class="vh-first"><Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "vehicle" })}>Add your car</Button>
              <div class="vh-inline vh-middle"><Button size="sm" haspopup="dialog" onClick={() => setDialog({ kind: "vehicle", as: "scooter" })}>A scooter</Button><Button size="sm" haspopup="dialog" onClick={() => setDialog({ kind: "vehicle", as: "bike" })}>A bike</Button></div>
              <p class="muted">Coming from another app? <LinkButton size="inline" onClick={() => setDialog({ kind: "import" })}>Import your fill-ups</LinkButton></p></div>
              {shown.gone && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => setDialog({ kind: "deleted" })}>Recently deleted</Button>}
            </EmptyPanel>
          ) : <>
            {error && <ErrorNote error={error} />}
            <header class="vh-head">
              {shown.cars.length > 1 ? <div class="vh-which"><Select ariaLabel="Vehicle" width={220} value={v.id} onChange={setWanted} options={shown.cars.map((c) => ({ value: c.id, label: c.name }))} /></div> : <p class="vh-name mini-home-figure">{v.name}</p>}
              <StepButtons steps={steps} />
              <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "fill" })}>Add fill-up</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: Math.max(8, r.right - MORE_WIDTH), y: r.bottom + 4 }); }} />
            </header>
            {shown.elsewhere.length > 0 && <p class="vh-others"><span class="muted">Also due or soon</span>{shown.elsewhere.map((o) => <LinkButton key={o.id} onClick={() => setWanted(o.id)}>{`${o.name}: ${o.coming.length === 1 ? `${o.coming[0]?.what}, ${(o.coming[0]?.text ?? "").split(" · ")[0]}` : `${o.coming.length} things`}`}</LinkButton>)}</p>}
            <div ref={whole} class="vh-book">
              {figures.length > 0 && <dl ref={top} class="vh-figures">{figures.map((f) => <div key={f.name} data-flip-key={f.name}><dt>{f.name}</dt><dd class="num"><RollingFigures text={f.value} /></dd>{f.sub && <dd class="vh-sub num">{f.sub}</dd>}</div>)}</dl>}
              {book.fills.length + book.works.length > 0 && <Button size="sm" icon="chart" class="vh-costs" haspopup="dialog" onClick={() => setDialog({ kind: "costs" })}>Costs and mileage</Button>}
              <Part of={v.id} title="Runs out next" add="Add what runs out" onAdd={() => setDialog({ kind: "paper" })} rows={book.papers} draw={(r) => (
                <ListRow size="lg" wrap lead={<KindTile {...paperLook(r.what)} />} title={r.what} sub={r.text} onClick={() => setDialog({ kind: "paper", row: r })} meta={r.state === "later" ? undefined : <Pill kind={r.state === "over" ? "danger" : "warn"}>{r.state === "over" ? "Overdue" : "Soon"}</Pill>} />
              )}>
                {book.papers.length === 0 && <div class="vh-none"><p class="muted">Add the last day of one of these, and it shows here.</p><div class="vh-inline">{PAPER_STARTERS.map((s) => <Button key={s} size="sm" haspopup="dialog" onClick={() => setDialog({ kind: "paper", start: s })}>{s}</Button>)}</div></div>}
              </Part>
              <Part of={v.id} title={v.fuel === "kwh" ? "Charges" : "Fill-ups"} rows={book.fills} draw={(r) => (
                <ListRow size="lg" wrap lead={<KindTile {...fillLook(v.fuel)} />} onClick={() => setDialog({ kind: "fill", row: r })} title={[amountText(r.amount, v), ...(r.cost === undefined ? [] : [say(r.cost)])].join(" · ")} sub={`${dateText(r.day, today)} · ${distanceText(r.odometer, v)}${r.full ? "" : " · not full"}${isThere(r.id) ? " · in Spending" : ""}`}
                  meta={r.economy === undefined ? undefined : <span class="num">{economyText(r.economy, v)}</span>} />
              )}>
                {book.economy === undefined && <p class="muted">{book.fills.length === 0 ? "Next time you fill up, write down what the odometer shows." : `${isUse(v) ? "What it uses" : "How far it goes"} shows after two full ${v.fuel === "kwh" ? "charges" : "tanks"}, with nothing left out between them.`}</p>}
              </Part>
              <Part of={v.id} title="Work done" add="Add work done" onAdd={() => setDialog({ kind: "work" })} rows={book.works} draw={(r) => (
                <ListRow size="lg" wrap lead={<KindTile {...workLook(r.what)} />} onClick={() => setDialog({ kind: "work", row: r })} title={r.what} sub={[dateText(r.day, today), ...(r.odometer === undefined ? [] : [distanceText(r.odometer, v), ...((book.odometer ?? 0) > r.odometer ? [`${distanceText(gone(book.odometer ?? 0, r.odometer), v)} since`] : [])]), ...(r.note ? [r.note] : []), ...(isThere(r.id) ? ["in Spending"] : [])].join(" · ")} meta={r.cost === undefined ? undefined : <span class="num">{say(r.cost)}</span>} />
              )}>
                {book.works.length === 0 && <p class="muted">A service, new tyres, a battery: when it was, and what it cost.</p>}
              </Part>
            </div>
          </>}
      </div>
      {more && <Popover x={more.x} y={more.y} width={MORE_WIDTH} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="edit" onClick={() => { setMore(null); setDialog({ kind: "vehicle", edit: true }); }}>Change this vehicle</MenuItem>
        <MenuItem icon="plus" onClick={() => { setMore(null); setDialog({ kind: "vehicle" }); }}>Add another vehicle</MenuItem>
        {book && <MenuItem icon="bell" onClick={() => { setMore(null); setDialog({ kind: "remind" }); }}>Remind me about it…</MenuItem>}
        <MenuSep />
        {book && <MenuItem icon="history" onClick={() => { setMore(null); setDialog({ kind: "history", item: book.vehicle.id, title: book.vehicle.name }); }}>History of this vehicle…</MenuItem>}
        <MenuItem icon="trash" onClick={() => { setMore(null); setDialog({ kind: "deleted" }); }}>Recently deleted…</MenuItem>
        <MenuSep />
        <MenuItem icon="upload" onClick={() => { setMore(null); setDialog({ kind: "import" }); }}>Import fill-ups</MenuItem>
        <MenuItem icon="download" onClick={() => void takeOut()}>Export as a table</MenuItem>
      </Popover>}
      {dialogs}
      <ToastStack items={toasts} onDismiss={drop} />
    </main>
  );
}
