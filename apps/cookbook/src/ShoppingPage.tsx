// The shopping list: a line to type on, then the things in their groups. A thing is ticked with one press on its name; the arrow
// beside it opens what it is for, and the ways to change it.
import { BusyButton, Button, Checkbox, Chip, Dialog, EmptyPanel, ErrorNote, Field, Icon, LinkButton, Select, useFieldId, useListMotion } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { toBuyText } from "./answers";
import { call, copyText, type Desk, words } from "./api";
import { type GroupId, GROUPS } from "./food";
import { focusSoon, More, Words } from "./parts";
import { capital, type ItemOut, THING_MAX } from "./shopping";
import { listNote } from "./note";
import { counted } from "./sentences";
import type { ListOut } from "./worker";

/** The list with one thing ticked or not, before the worker has answered. */
function withTick(list: ListOut, id: string, ticked: boolean): ListOut {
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

export function ShoppingPage({ list, desk, onList, hasPlan, onPlan }: { list: ListOut; desk: Desk; onList: (l: ListOut) => void; hasPlan: boolean; onPlan: () => void }) {
  const [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null), [dialog, setDialog] = useState<ItemOut | "basics" | null>(null), [said, setSaid] = useState("");
  const box = useRef<HTMLDivElement>(null), entry = useRef<HTMLInputElement>(null), next = useRef<string | null>(null);
  const items = list.groups.flatMap((g) => g.items);
  // One stop for Tab in the whole list: the arrow keys go from thing to thing.
  const [at, setAt] = useState<string | null>(null), stop = items.some((i) => i.id === at) ? at : items[0]?.id;
  useListMotion(box, items.map((i) => i.id), { layout: open ?? "" });
  const boxOf = (id: string | null): HTMLInputElement | null | undefined => (id ? box.current?.querySelector<HTMLInputElement>(`[data-item="${CSS.escape(id)}"] input`) : null);
  useLayoutEffect(() => { if (next.current) { boxOf(next.current)?.focus(); next.current = null; } });

  async function run(work: () => Promise<{ message: string; undo?: Parameters<Desk["tell"]>[1] }>): Promise<boolean> {
    try { const r = await work(); await desk.refresh(); desk.tell(r.message, r.undo); return true; } catch (e) { desk.fail(e); await desk.refresh(); return false; }
  }
  async function add(): Promise<void> {
    if (!text.trim()) { entry.current?.focus(); return; }
    if (await run(() => call("cookbook.shopping.add.v1", { text }))) setText("");
    entry.current?.focus();
  }
  async function tick(i: ItemOut, ticked: boolean): Promise<void> {
    // A ticked thing goes to the end of its group. The focus stays in place, on the one that is next to look for.
    const group = list.groups.find((g) => g.items.some((x) => x.id === i.id))?.items ?? [], here = group.findIndex((x) => x.id === i.id);
    const after = ticked ? group.slice(here + 1).find((x) => !x.ticked) ?? items.slice(items.findIndex((x) => x.id === i.id) + 1).find((x) => !x.ticked) : undefined;
    next.current = after?.id ?? i.id;
    setAt(next.current);
    setOpen(null);
    onList(withTick(list, i.id, ticked));
    try { const r = await call("cookbook.shopping.tick.v1", { id: i.id, ticked }); setSaid(r.message); } catch (e) { desk.fail(e); }
    await desk.refresh();
  }
  const remove = (i: ItemOut): Promise<boolean> => run(() => call("cookbook.shopping.remove.v1", { ids: [i.id] }));
  const clear = (what: { ticked: true } | { everything: true }): void => { void run(() => call("cookbook.shopping.remove.v1", what)).then(() => entry.current?.focus()); };
  const copy = async (): Promise<void> => { if (await copyText(list.text)) desk.tell(`Copied ${counted(list.left, "thing")}.`); else desk.fail(new Error("This window could not copy it.")); };

  function onKeyDown(e: KeyboardEvent): void {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-item]")?.dataset.item, here = items.findIndex((i) => i.id === id), item = items[here];
    if (!item || e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest(".item-more")) return;
    if (e.key === "Delete") { e.preventDefault(); next.current = (items[here + 1] ?? items[here - 1])?.id ?? null; void remove(item); return; }
    const to = items[e.key === "ArrowDown" ? here + 1 : e.key === "ArrowUp" ? here - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1];
    if (to) { e.preventDefault(); setAt(to.id); boxOf(to.id)?.focus(); }
  }

  return (
    <>
      <header class="head">
        <div class="head-text">
          <h1>{items.length ? toBuyText(list.left) : "Shopping list"}</h1>
          {list.ticked > 0 && <p class="muted">{`${list.ticked} ticked`}<LinkButton onClick={() => clear({ ticked: true })}>Clear ticked</LinkButton></p>}
        </div>
        {list.left > 0 && <Button icon="copy" onClick={() => void copy()}>Copy list</Button>}
        <More label="More" items={[{ label: "Always at home", icon: "book", onSelect: () => setDialog("basics") }, ...(desk.toNote && list.left > 0 ? [{ label: "Put the list in a note", icon: "note" as const, onSelect: () => desk.toNote?.(listNote(list, desk.today), "The list is in a note now.") }] : []), ...(items.length ? [{ label: "Empty the list", icon: "trash" as const, danger: true, onSelect: () => clear({ everything: true }) }] : [])]} />
      </header>
      <form class="add-line" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input ref={entry} class="inp" type="text" autocomplete="off" enterkeyhint="done" maxLength={400} aria-label="Add something to buy" placeholder="Add something, like 2 onions" value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <Button kind="primary" type="submit">Add</Button>
      </form>
      {!items.length && <EmptyPanel size="compact" icon="list" title="Nothing on the list" body={hasPlan ? "Type what you need, or add what your planned dishes need." : "Type what you need, or plan a few dishes and add what they need."} secondary={{ label: hasPlan ? "Go to this week" : "Plan some dishes", onClick: onPlan }} />}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the boxes inside; nothing here is pressed */}
      <div class="groups" ref={box} onKeyDown={onKeyDown}>
        {list.groups.map((g) => (
          <section key={g.id} aria-label={g.name}>
            <h2>{g.name}</h2>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="items" role="list">
              {g.items.map((i) => (
                <li key={i.id} data-item={i.id} data-flip-key={i.id} data-ticked={i.ticked || undefined}>
                  <div class="item" onFocusIn={() => setAt(i.id)}>
                    <Checkbox checked={i.ticked} onChange={(on) => void tick(i, on)} inputRef={(el) => { if (el) el.tabIndex = i.id === stop ? 0 : -1; }} label={<span class="item-text"><Words class="item-name">{i.name}</Words>{i.amount && <span class="item-amount num">{i.amount}</span>}</span>} />
                    <button type="button" class="ib mini-ib item-open" aria-expanded={open === i.id} aria-label={`What ${i.name} is for, and changes`} title="What it is for" tabIndex={i.id === stop ? 0 : -1} onClick={() => setOpen(open === i.id ? null : i.id)}><Icon name={open === i.id ? "up" : "down"} size={14} /></button>
                  </div>
                  {open === i.id && (
                    <div class="item-more">
                      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                      <ul role="list">{i.for.map((f, n) => <li key={`${n}`}><Words>{f}</Words></li>)}</ul>
                      <div class="do"><Button size="sm" onClick={() => setDialog(i)}>Change</Button><Button size="sm" onClick={() => void remove(i)}>Remove</Button></div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p class="sr-only" role="status">{said}</p>
      {dialog === "basics" ? <BasicsDialog desk={desk} onClose={() => setDialog(null)} /> : dialog && <ItemDialog item={dialog} desk={desk} onClose={() => { const { id } = dialog; setDialog(null); setOpen(null); focusSoon(() => boxOf(id)); }} />}
    </>
  );
}

function ItemDialog({ item, desk, onClose }: { item: ItemOut; desk: Desk; onClose: () => void }) {
  const [name, setName] = useState(item.name), [amount, setAmount] = useState(item.amount), [group, setGroup] = useState<GroupId>(item.group), [error, setError] = useState(""), [busy, setBusy] = useState(false), errorId = useFieldId("item");
  async function save(): Promise<void> {
    setBusy(true);
    try {
      const r = await call("cookbook.shopping.change.v1", { id: item.id, ...(name === item.name ? {} : { name }), ...(amount === item.amount ? {} : { amount }), ...(group === item.group ? {} : { group }) });
      onClose();
      await desk.refresh();
      if (r.undo) desk.tell(r.message, r.undo);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Change ${item.name}`} width={380} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} onClick={() => void save()}>Save</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Name" invalid={!!error && !name.trim()} describedBy={errorId} value={name} onInput={(v) => { setName(v.slice(0, THING_MAX)); setError(""); }} />
        <Field label="Amount" value={amount} placeholder="500 g" onInput={(v) => { setAmount(v.slice(0, 60)); setError(""); }} />
        <Select label="Group" value={group} options={GROUPS.map((g) => ({ value: g.id, label: g.name }))} onChange={setGroup} hint={group === item.group ? undefined : "Remembered for next time."} />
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
    <Dialog title="Always at home" sub="These are left out when dishes are added to shopping. You can still type one onto the list." width={420} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <form ref={form} class="fields" onSubmit={(e) => { e.preventDefault(); if (items && typed.length) void save([...items, ...typed], `Added: ${typed.join(", ")}`).then(() => setText("")); }}>
        <div class="add-line"><Field ariaLabel="Add something you always have" placeholder="Black pepper" value={text} onInput={setText} /><Button type="submit">Add</Button></div>
        {items && (items.length ? <div ref={chips} class="chips">{items.map((i) => <Chip key={i} onRemove={() => void save(items.filter((x) => x !== i), `Removed: ${i}`)} removeLabel={`Remove ${i}`}>{i}</Chip>)}</div> : <p class="muted">Nothing here, so everything a dish needs goes on the list.</p>)}
        <p class="sr-only" role="status">{said}</p>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
