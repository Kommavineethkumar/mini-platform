// The shopping list, one's own or the team's: a line to type on, then the things in their groups. A thing is ticked with one press
// on its name; the arrow beside it opens what it is for, and the ways to change it.
import { BusyButton, Button, Checkbox, Chip, Dialog, ErrorNote, Field, Icon, LinkButton, Select, useFieldId, useListMotion } from "@mini/kit";
import { currencyOf } from "@mini/types/currencies";
import { homeCurrency } from "@mini/types/region";
import { example, readMoney, toDecimal } from "@mini/sdk/money";
import { moneyIn } from "@mini/sdk/view-money";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { toBuyText } from "./answers";
import { BasicsDialog } from "./BasicsDialog";
import { call, copyText, type Desk, type Done, type ShopList, words } from "./api";
import { byPlace, cashOf, FROM_MAX, sumText, totalText } from "./costs";
import { type GroupId, GROUPS } from "./food";
import { focusSoon, More, type MoreItem, Words } from "./parts";
import { type ItemOut, listText, THING_MAX } from "./shopping";
import { listNote } from "./note";
import { youGet } from "./shared";
import { ShopTotal } from "./ShopTotal";
import { counted } from "./sentences";
import { here, keep, kept, OPEN } from "./unfinished";
import type { ListOut } from "./worker";

/** As much as the worker reads at once (worker.ts), and how many pasted lines are in sight before the box scrolls. */
const TYPED_MAX = 4000, LINES_SHOWN = 8;
/** Kept for the next time: whether the list is read by where things are bought. */
const BY_PLACE = `${OPEN}byplace`;
/** How many places are offered under the box. */
const PLACES_SHOWN = 4;
const say = (minor: number, code: string): string => moneyIn(cashOf(code)).say(minor);
interface Shown { id: string; name: string; from?: string; items: ItemOut[] }

/** The list with one thing ticked or not, before the worker has answered. */
export function withTick(list: ListOut, id: string, ticked: boolean): ListOut {
  const by = ticked ? 1 : -1;
  return {
    ...list, left: list.left - by, ticked: list.ticked + by,
    groups: list.groups.map((g) => {
      const at = g.items.find((i) => i.id === id);
      if (!at) return g;
      const rest = g.items.filter((i) => i !== at), open = rest.filter((i) => !i.ticked), done = rest.filter((i) => i.ticked);
      return { ...g, items: ticked ? [...open, ...done, { ...at, ticked }] : [...open, { ...at, ticked }, ...done] };
    }),
  };
}

const takeText = (free: number, open: number): string => (free === open ? "I’ll get these" : free === 1 ? "I’ll get the other one" : `I’ll get the other ${free}`);

/** `empty`: what stands in place of a list with nothing on it. `more`: rows for the ⋯ menu that only this list has. */
export function ShoppingPage({ shop, desk, more, top, empty, basics }: { shop: ShopList; desk: Desk; more?: MoreItem[]; /** Between the heading and the line to type on. */ top?: ComponentChildren; empty: ComponentChildren; /** Whether this is the list the basics are left out of. */ basics?: boolean }) {
  const { list, mayWrite } = shop;
  const [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null), [dialog, setDialog] = useState<ItemOut | "basics" | null>(null), [said, setSaid] = useState("");
  const box = useRef<HTMLDivElement>(null), entry = useRef<HTMLInputElement & HTMLTextAreaElement>(null), next = useRef<string | null>(null);
  const [byShop, setByShop] = useState(false);
  useEffect(() => { let on = true; void kept(BY_PLACE, here()).then((v) => { if (on && v) setByShop(true); }); return () => { on = false; }; }, []);
  const placed = list.groups.some((g) => g.items.some((i) => i.from)), places = byShop && placed, groups: Shown[] = places ? byPlace(list.groups) : list.groups;
  const items = groups.flatMap((g) => g.items), total = totalText(items, say), yours = items.filter((i) => i.mine).length;
  // One stop for Tab in the whole list: the arrow keys go from thing to thing.
  const [at, setAt] = useState<string | null>(null), stop = items.some((i) => i.id === at) ? at : items[0]?.id;
  useListMotion(box, items.map((i) => i.id), { layout: open ?? "" });
  const boxOf = (id: string | null): HTMLInputElement | null | undefined => (id ? box.current?.querySelector<HTMLInputElement>(`[data-item="${CSS.escape(id)}"] ${mayWrite ? "input" : ".item-open"}`) : null);
  useLayoutEffect(() => { if (next.current) { boxOf(next.current)?.focus(); next.current = null; } });

  async function run(work: () => Promise<Done>): Promise<boolean> {
    try { const r = await work(); await desk.refresh(); desk.tell(r.message, r.undo); return true; } catch (e) { desk.fail(e); await desk.refresh(); return false; }
  }
  async function add(): Promise<void> {
    if (!mayWrite) return;
    if (!text.trim()) { entry.current?.focus(); return; }
    // What is typed while this one is on its way stays.
    if (await run(() => shop.add(text))) setText((now) => (now === text ? "" : now));
    entry.current?.focus();
  }
  /** A list copied from elsewhere keeps its lines, in a box that shows them: in the one-line box they would run together as one thing. */
  function paste(e: ClipboardEvent): void {
    const el = entry.current, lines = (e.clipboardData?.getData("text/plain") ?? "").split(/\r\n?|\n/).map((l) => l.trim()).filter(Boolean);
    if (!el || lines.length < 2) return;
    e.preventDefault();
    const start = el.selectionStart ?? text.length, all = `${text.slice(0, start)}${lines.join("\n")}${text.slice(el.selectionEnd ?? start)}`;
    if (all.length > TYPED_MAX) { desk.fail(new Error("That is too much to add at once. Paste a shorter list.")); return; }
    setText(all);
  }
  const several = text.includes("\n");
  // The other box takes the place of the one that had the keyboard.
  const wasSeveral = useRef(several);
  useLayoutEffect(() => { if (wasSeveral.current !== several) { const el = entry.current; el?.focus(); el?.setSelectionRange(text.length, text.length); } wasSeveral.current = several; }, [several]);
  async function tick(i: ItemOut, ticked: boolean): Promise<void> {
    // A ticked thing goes to the end of its group. The focus stays in place, on the one that is next to look for.
    const group = groups.find((g) => g.items.some((x) => x.id === i.id))?.items ?? [], here = group.findIndex((x) => x.id === i.id);
    const after = ticked ? group.slice(here + 1).find((x) => !x.ticked) ?? items.slice(items.findIndex((x) => x.id === i.id) + 1).find((x) => !x.ticked) : undefined;
    next.current = after?.id ?? i.id;
    setAt(next.current);
    setOpen(null);
    try { setSaid(await shop.tick(i.id, ticked)); } catch (e) { desk.fail(e); }
    await desk.refresh();
  }
  /** The focus goes to the thing beside it, or to the entry when it was the only one. */
  async function remove(i: ItemOut): Promise<void> {
    const here = items.findIndex((x) => x.id === i.id);
    next.current = (items[here + 1] ?? items[here - 1])?.id ?? null;
    if (await run(() => shop.remove({ ids: [i.id] })) && items.length === 1) entry.current?.focus();
  }
  const get = (what: readonly ItemOut[], on: boolean): void => { if (shop.get) { const { get: say } = shop; void run(() => say(what.map((i) => i.id), on)); } };
  /** For a whole group: what nobody said they get, or else what the person said, to leave it to others. One button, so that the focus stays. */
  const groupGet = (g: Shown) => {
    const open = g.items.filter((i) => !i.ticked), free = open.filter((i) => !i.gets), own = open.filter((i) => i.mine), what = free.length ? free : own;
    if (!shop.get || !mayWrite || open.length < 2 || !what.length) return null;
    return <LinkButton label={`${free.length ? takeText(free.length, open.length) : "Leave these to others"}: ${g.name}`} onClick={() => get(what, free.length > 0)}>{free.length ? takeText(free.length, open.length) : "Leave these to others"}</LinkButton>;
  };
  const clear = (what: { ticked: true } | { everything: true }): void => { void run(() => shop.remove(what)).then(() => entry.current?.focus()); };
  const copy = async (what: readonly Shown[] = groups): Promise<void> => { if (await copyText(listText(what))) desk.tell(`Copied ${counted(what.flatMap((g) => g.items).filter((i) => !i.ticked).length, "thing")}.`); else desk.fail(new Error("This window could not copy it.")); };

  function onKeyDown(e: KeyboardEvent): void {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-item]")?.dataset.item, here = items.findIndex((i) => i.id === id), item = items[here];
    if (!item || e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest(".item-more")) return;
    if (e.key === "Delete" && mayWrite) { e.preventDefault(); void remove(item); return; }
    const to = items[e.key === "ArrowDown" ? here + 1 : e.key === "ArrowUp" ? here - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1];
    if (to) { e.preventDefault(); setAt(to.id); boxOf(to.id)?.focus(); }
  }

  const menu: MoreItem[] = [
    ...(basics ? [{ label: "Always at home", icon: "book" as const, onSelect: () => setDialog("basics") }] : []), ...(more ?? []),
    ...(placed ? [{ label: "Group by where you buy it", icon: "tag" as const, check: byShop, onSelect: () => { setByShop(!byShop); void keep(BY_PLACE, byShop ? null : { on: true }, here()); } }] : []),
    ...(desk.toNote && list.left > 0 ? [{ label: "Put the list in a note", icon: "note" as const, onSelect: () => desk.toNote?.(listNote({ groups }, desk.today), "The list is in a note now.") }] : []),
    ...(basics && desk.everyWeek ? [{ label: "Put this in a note every week…", icon: "clock" as const, onSelect: desk.everyWeek }] : []),
    ...(items.length && mayWrite ? [{ label: "Empty the list", icon: "trash" as const, danger: true, onSelect: () => clear({ everything: true }) }] : []),
  ];

  return (
    <>
      <header class="head">
        <div class="head-text">
          <h1 class="mini-home-figure">{items.length ? toBuyText(list.left) : "Shopping list"}</h1>
          {/* There from the start: the first tick must not push the list down under the pointer. */}
          {(list.ticked > 0 || yours > 0 || (list.left > 0 && mayWrite)) && <p class="muted ticks-line">{[youGet(yours, list.left), list.ticked ? `${list.ticked} ticked` : ""].filter(Boolean).join(", ") || "Tick what you have."}{mayWrite && list.ticked > 0 && <>{basics && <LinkButton onClick={() => void run(() => call("cookbook.pantry.add.v1", { ticked: true })).then(() => entry.current?.focus())}>Put them away at home</LinkButton>}<LinkButton onClick={() => clear({ ticked: true })}>Clear ticked</LinkButton></>}</p>}
          {total && <p class="muted num">{total}</p>}
        </div>
        {(list.left > 0 || menu.length > 0) && <span class="top-acts">{list.left > 0 && <Button icon="copy" onClick={() => void copy()}>Copy list</Button>}
          {menu.length > 0 && <More label="More" items={menu} />}</span>}
      </header>
      {top}
      {/* What was being typed stays for someone who may only look from now on, to copy it. */}
      {!mayWrite && text.trim() && <p class="small" role="status">You can only look at this list now, so this cannot be added. Copy your words if you still need them.</p>}
      {(mayWrite || text.trim()) && <form class="add-line" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        {several ? <textarea ref={entry} class="inp" rows={Math.min(LINES_SHOWN, text.split("\n").length)} enterkeyhint="done" maxLength={TYPED_MAX} aria-label="Add something to buy" value={text} onInput={(e) => setText(e.currentTarget.value)} onPaste={paste}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !e.repeat) { e.preventDefault(); void add(); } }} />
        : <input ref={entry} class="inp" type="text" autocomplete="off" enterkeyhint="done" maxLength={400} aria-label="Add something to buy" placeholder="Add something, like 2 onions" value={text} onInput={(e) => setText(e.currentTarget.value)} onPaste={paste} />}
        <Button kind="primary" type="submit" disabled={!mayWrite}>Add</Button>
      </form>}
      {!items.length && empty}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the boxes inside; nothing here is pressed */}
      <div class="groups" ref={box} onKeyDown={onKeyDown}>
        {groups.map((g) => (
          <section key={g.id} aria-label={g.name}>
            <div class="group-head"><h2>{g.name}</h2>{places && <span class="group-sum num">{sumText(g.items, say)}</span>}{groupGet(g)}{g.from && g.items.some((i) => !i.ticked) && <LinkButton label={`Copy what to buy at ${g.name}`} onClick={() => void copy([g])}>Copy</LinkButton>}</div>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="items mini-home-list" role="list">
              {g.items.map((i) => (
                <li key={i.id} data-item={i.id} data-flip-key={i.id} data-ticked={i.ticked || undefined}>
                  <div class="item" onFocusIn={() => setAt(i.id)}>
                    <Checkbox checked={i.ticked} disabled={!mayWrite} onChange={(on) => void tick(i, on)} inputRef={(el) => { if (el) el.tabIndex = i.id === stop ? 0 : -1; }} label={<span class="item-text"><Words class="item-name">{i.name}</Words>{i.amount && <span class="item-amount num">{i.amount}</span>}{i.from && !places && <Words class="item-from">{i.from}</Words>}{(i.got ?? i.gets) && <Words class="item-got">{i.got ?? i.gets ?? ""}</Words>}{i.cost !== undefined && i.currency && <span class="item-cost num">{sumText([i], say)}</span>}</span>} />
                    <button type="button" class="ib mini-ib item-open" aria-expanded={open === i.id} aria-label={`What ${i.name} is for, and changes`} title="What it is for" tabIndex={i.id === stop ? 0 : -1} onClick={() => setOpen(open === i.id ? null : i.id)}><Icon name={open === i.id ? "up" : "down"} size={14} /></button>
                  </div>
                  {open === i.id && (
                    <div class="item-more">
                      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                      <ul role="list">{i.for.map((f, n) => <li key={`${n}`}><Words>{f}</Words></li>)}</ul>
                      {mayWrite && <div class="do">{shop.get && !i.ticked && <Button size="sm" onClick={() => get([i], !i.mine)}>{i.mine ? "Leave it to others" : i.gets ? "I’ll get it instead" : "I’ll get it"}</Button>}<Button size="sm" onClick={() => setDialog(i)}>Change</Button><Button size="sm" onClick={() => void remove(i)}>Remove</Button></div>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <ShopTotal list={list} desk={desk} sum={(of) => sumText(of, say)} next={() => entry.current ?? boxOf(stop ?? null)} />
      <p class="sr-only" role="status">{said}</p>
      {dialog === "basics" ? <BasicsDialog desk={desk} onClose={() => setDialog(null)} /> : dialog && <ItemDialog item={dialog} items={items} shop={shop} desk={desk} basics={basics} onClose={() => { const { id } = dialog; setDialog(null); setOpen(null); focusSoon(() => boxOf(id)); }} />}
    </>
  );
}

function ItemDialog({ item, items, shop, desk, basics, onClose }: { item: ItemOut; items: readonly ItemOut[]; shop: ShopList; desk: Desk; basics?: boolean; onClose: () => void }) {
  const [name, setName] = useState(item.name), [amount, setAmount] = useState(item.amount), [group, setGroup] = useState<GroupId>(item.group), [error, setError] = useState(""), [busy, setBusy] = useState(false), errorId = useFieldId("item");
  // Written in what this thing was paid in, or else in what the rest of the list is.
  const code = item.currency ?? items.find((i) => i.currency)?.currency ?? homeCurrency(), cash = cashOf(code), was = item.cost === undefined ? "" : String(item.cost);
  const [from, setFrom] = useState(item.from ?? ""), [cost, setCost] = useState(was), [wrong, setWrong] = useState("");
  const places = [...new Set(items.flatMap((i) => (i.from ? [i.from] : [])))].filter((p) => p !== item.from).slice(0, PLACES_SHOWN);
  async function save(): Promise<void> {
    const read = cost.trim() && cost !== was ? readMoney(cost, cash) : null;
    if (read && "help" in read) { setWrong(read.help); return; }
    setBusy(true);
    try {
      const r = await shop.change(item.id, { ...(name === item.name ? {} : { name }), ...(amount === item.amount ? {} : { amount }), ...(group === item.group ? {} : { group }), ...(from.trim() === (item.from ?? "") ? {} : { from }), ...(cost === was ? {} : { cost: read ? toDecimal(read.minor, cash) : null, currency: code }) });
      onClose();
      await desk.refresh();
      if (r.undo) desk.tell(r.message, r.undo);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Change ${item.name}`} width={380} typed={[name, amount, group, from, cost]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} onClick={() => void save()}>Save</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Name" invalid={!!error && !name.trim()} describedBy={errorId} value={name} onInput={(v) => { setName(v.slice(0, THING_MAX)); setError(""); }} />
        <Field label="Amount" value={amount} placeholder="500 g" onInput={(v) => { setAmount(v.slice(0, 60)); setError(""); }} />
        <Select label="Group" value={group} options={GROUPS.map((g) => ({ value: g.id, label: g.name }))} onChange={setGroup} hint={group === item.group || !basics ? undefined : "Remembered for next time."} />
        <Field label="Where you buy it" value={from} placeholder="A shop or supplier" onInput={(v) => { setFrom(v.slice(0, FROM_MAX)); setError(""); }} />
        {places.length > 0 && <div class="chips">{places.map((p) => <Chip key={p} onClick={() => setFrom(p)}>{p}</Chip>)}</div>}
        <Field label={`Cost (${currencyOf(code).symbol})`} value={cost} placeholder={example(cash)} error={wrong} hint={amount.trim() ? `For ${amount.trim()}. It follows when the amount changes.` : undefined} onInput={(v) => { setCost(v.slice(0, 20)); setWrong(""); setError(""); }} />
        <ErrorNote id={errorId} error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
