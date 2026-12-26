// The shopping list, one's own or the team's: a line to type on, then the things in their groups. A thing is ticked with one press
// on its name; the arrow beside it opens what it is for, and the ways to change it.
import { BusyButton, Button, Checkbox, Chip, Dialog, ErrorNote, Field, Icon, LinkButton, Select, useFieldId, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { SEND_TO, sendTextRequest, sendTo } from "@mini/sdk/sendTo";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { toBuyText } from "./answers";
import { call, copyText, type Desk, type Done, type ShopList, words } from "./api";
import { type GroupId, GROUPS } from "./food";
import { focusSoon, More, type MoreItem, Words } from "./parts";
import { capital, type ItemOut, THING_MAX } from "./shopping";
import { listNote } from "./note";
import { youGet } from "./shared";
import { counted } from "./sentences";
import type { ListOut } from "./worker";

/** As much as the worker reads at once (worker.ts), and how many pasted lines are in sight before the box scrolls. */
const TYPED_MAX = 4000, LINES_SHOWN = 8;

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
  const items = list.groups.flatMap((g) => g.items), yours = items.filter((i) => i.mine).length;
  // One stop for Tab in the whole list: the arrow keys go from thing to thing.
  const [at, setAt] = useState<string | null>(null), stop = items.some((i) => i.id === at) ? at : items[0]?.id;
  useListMotion(box, items.map((i) => i.id), { layout: open ?? "" });
  const boxOf = (id: string | null): HTMLInputElement | null | undefined => (id ? box.current?.querySelector<HTMLInputElement>(`[data-item="${CSS.escape(id)}"] ${mayWrite ? "input" : ".item-open"}`) : null);
  useLayoutEffect(() => { if (next.current) { boxOf(next.current)?.focus(); next.current = null; } });

  async function run(work: () => Promise<Done>): Promise<boolean> {
    try { const r = await work(); await desk.refresh(); desk.tell(r.message, r.undo); return true; } catch (e) { desk.fail(e); await desk.refresh(); return false; }
  }
  async function add(): Promise<void> {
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
    const group = list.groups.find((g) => g.items.some((x) => x.id === i.id))?.items ?? [], here = group.findIndex((x) => x.id === i.id);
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
  const groupGet = (g: ListOut["groups"][number]) => {
    const open = g.items.filter((i) => !i.ticked), free = open.filter((i) => !i.gets), own = open.filter((i) => i.mine), what = free.length ? free : own;
    if (!shop.get || !mayWrite || open.length < 2 || !what.length) return null;
    return <LinkButton label={`${free.length ? takeText(free.length, open.length) : "Leave these to others"}: ${g.name}`} onClick={() => get(what, free.length > 0)}>{free.length ? takeText(free.length, open.length) : "Leave these to others"}</LinkButton>;
  };
  const clear = (what: { ticked: true } | { everything: true }): void => { void run(() => shop.remove(what)).then(() => entry.current?.focus()); };
  const copy = async (): Promise<void> => { if (await copyText(list.text)) desk.tell(`Copied ${counted(list.left, "thing")}.`); else desk.fail(new Error("This window could not copy it.")); };

  function onKeyDown(e: KeyboardEvent): void {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-item]")?.dataset.item, here = items.findIndex((i) => i.id === id), item = items[here];
    if (!item || e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest(".item-more")) return;
    if (e.key === "Delete" && mayWrite) { e.preventDefault(); void remove(item); return; }
    const to = items[e.key === "ArrowDown" ? here + 1 : e.key === "ArrowUp" ? here - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1];
    if (to) { e.preventDefault(); setAt(to.id); boxOf(to.id)?.focus(); }
  }

  /** With a box before each thing, so that Notes and Board get a list to tick. */
  const send = (): void => { const req = sendTextRequest({ text: listNote(list, desk.today), title: "Shopping list", back: { view: "main", params: { tab: "shopping" } } }); if (req) void sendTo(mini, req); };
  const menu: MoreItem[] = [
    ...(list.left > 0 ? [{ label: SEND_TO, icon: "send" as const, onSelect: send }] : []),
    ...(basics ? [{ label: "Always at home", icon: "book" as const, onSelect: () => setDialog("basics") }] : []), ...(more ?? []),
    ...(desk.toNote && list.left > 0 ? [{ label: "Put the list in a note", icon: "note" as const, onSelect: () => desk.toNote?.(listNote(list, desk.today), "The list is in a note now.") }] : []),
    ...(basics && desk.everyWeek ? [{ label: "Put this in a note every week…", icon: "clock" as const, onSelect: desk.everyWeek }] : []),
    ...(items.length && mayWrite ? [{ label: "Empty the list", icon: "trash" as const, danger: true, onSelect: () => clear({ everything: true }) }] : []),
  ];

  return (
    <>
      <header class="head">
        <div class="head-text">
          <h1 class="mini-home-figure">{items.length ? toBuyText(list.left) : "Shopping list"}</h1>
          {/* There from the start: the first tick must not push the list down under the pointer. */}
          {(list.ticked > 0 || yours > 0 || (list.left > 0 && mayWrite)) && <p class="muted ticks-line">{[youGet(yours, list.left), list.ticked ? `${list.ticked} ticked` : ""].filter(Boolean).join(", ") || "Tick what you have."}{mayWrite && list.ticked > 0 && <LinkButton onClick={() => clear({ ticked: true })}>Clear ticked</LinkButton>}</p>}
        </div>
        {(list.left > 0 || menu.length > 0) && <span class="top-acts">{list.left > 0 && <Button icon="copy" onClick={() => void copy()}>Copy list</Button>}
          {menu.length > 0 && <More label="More" items={menu} />}</span>}
      </header>
      {top}
      {mayWrite && <form class="add-line" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        {several ? <textarea ref={entry} class="inp" rows={Math.min(LINES_SHOWN, text.split("\n").length)} enterkeyhint="done" maxLength={TYPED_MAX} aria-label="Add something to buy" value={text} onInput={(e) => setText(e.currentTarget.value)} onPaste={paste}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !e.repeat) { e.preventDefault(); void add(); } }} />
        : <input ref={entry} class="inp" type="text" autocomplete="off" enterkeyhint="done" maxLength={400} aria-label="Add something to buy" placeholder="Add something, like 2 onions" value={text} onInput={(e) => setText(e.currentTarget.value)} onPaste={paste} />}
        <Button kind="primary" type="submit">Add</Button>
      </form>}
      {!items.length && empty}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the boxes inside; nothing here is pressed */}
      <div class="groups" ref={box} onKeyDown={onKeyDown}>
        {list.groups.map((g) => (
          <section key={g.id} aria-label={g.name}>
            <div class="group-head"><h2>{g.name}</h2>{groupGet(g)}</div>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="items mini-home-list" role="list">
              {g.items.map((i) => (
                <li key={i.id} data-item={i.id} data-flip-key={i.id} data-ticked={i.ticked || undefined}>
                  <div class="item" onFocusIn={() => setAt(i.id)}>
                    <Checkbox checked={i.ticked} disabled={!mayWrite} onChange={(on) => void tick(i, on)} inputRef={(el) => { if (el) el.tabIndex = i.id === stop ? 0 : -1; }} label={<span class="item-text"><Words class="item-name">{i.name}</Words>{i.amount && <span class="item-amount num">{i.amount}</span>}{(i.got ?? i.gets) && <Words class="item-got">{i.got ?? i.gets ?? ""}</Words>}</span>} />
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
      <p class="sr-only" role="status">{said}</p>
      {dialog === "basics" ? <BasicsDialog desk={desk} onClose={() => setDialog(null)} /> : dialog && <ItemDialog item={dialog} shop={shop} desk={desk} basics={basics} onClose={() => { const { id } = dialog; setDialog(null); setOpen(null); focusSoon(() => boxOf(id)); }} />}
    </>
  );
}

function ItemDialog({ item, shop, desk, basics, onClose }: { item: ItemOut; shop: ShopList; desk: Desk; basics?: boolean; onClose: () => void }) {
  const [name, setName] = useState(item.name), [amount, setAmount] = useState(item.amount), [group, setGroup] = useState<GroupId>(item.group), [error, setError] = useState(""), [busy, setBusy] = useState(false), errorId = useFieldId("item");
  async function save(): Promise<void> {
    setBusy(true);
    try {
      const r = await shop.change(item.id, { ...(name === item.name ? {} : { name }), ...(amount === item.amount ? {} : { amount }), ...(group === item.group ? {} : { group }) });
      onClose();
      await desk.refresh();
      if (r.undo) desk.tell(r.message, r.undo);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Change ${item.name}`} width={380} typed={[name, amount, group]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} onClick={() => void save()}>Save</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Name" invalid={!!error && !name.trim()} describedBy={errorId} value={name} onInput={(v) => { setName(v.slice(0, THING_MAX)); setError(""); }} />
        <Field label="Amount" value={amount} placeholder="500 g" onInput={(v) => { setAmount(v.slice(0, 60)); setError(""); }} />
        <Select label="Group" value={group} options={GROUPS.map((g) => ({ value: g.id, label: g.name }))} onChange={setGroup} hint={group === item.group || !basics ? undefined : "Remembered for next time."} />
        <ErrorNote id={errorId} error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

/** What the person always has: each change is saved as it is made. */
function BasicsDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [items, setItems] = useState<string[] | null>(null), [text, setText] = useState(""), [error, setError] = useState("");
  /** For a screen reader only: the names below show it. */
  const [said, setSaid] = useState("");
  const form = useRef<HTMLFormElement>(null), chips = useRef<HTMLDivElement>(null);
  useListMotion(chips, items ?? [], { selector: ":scope > *", ready: !!items });
  useLayoutEffect(() => { call("cookbook.basics.get.v1", {}).then((r) => setItems(r.items), (e: unknown) => setError(words(e))); }, []);
  const focusField = (): void => focusSoon(() => form.current?.querySelector("input"));
  async function save(next: string[], done: string): Promise<void> {
    try { setItems((await call("cookbook.basics.set.v1", { items: next })).items); setError(""); setSaid(done); await desk.refresh(); } catch (e) { setError(words(e)); }
    focusField();
  }
  const typed = text.split(",").map((t) => capital(t.trim())).filter(Boolean);
  return (
    <Dialog title="Always at home" sub="These are left out when dishes are added to shopping. You can still type one onto the list." width={420} typed={typed} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <form ref={form} class="fields" onSubmit={(e) => { e.preventDefault(); if (items && typed.length) void save([...items, ...typed], `Added: ${typed.join(", ")}`).then(() => setText("")); }}>
        <div class="add-line"><Field ariaLabel="Add something you always have" placeholder="Black pepper" value={text} onInput={setText} /><Button type="submit">Add</Button></div>
        {items && (items.length ? <div ref={chips} class="chips">{items.map((i) => <Chip key={i} onRemove={() => void save(items.filter((x) => x !== i), `Removed: ${i}`)} removeLabel={`Remove ${i}`}>{i}</Chip>)}</div> : <p class="muted">Nothing here, so everything a dish needs goes on the list.</p>)}
        <p class="sr-only" role="status">{said}</p>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
