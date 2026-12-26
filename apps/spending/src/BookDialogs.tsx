// The three settings behind "More": the monthly limits, the categories, and the currency.
import { BusyButton, Button, Dialog, Disclosure, ErrorNote, Field, Select, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { NAME_MAX } from "./book";
import { CURRENCIES } from "@mini/types/currencies";
import { readMoney } from "./entryText";
import { decimalsToShow, toDecimal } from "./money";
import { type Desk, messageOf, minorOf, spending, type Undo } from "./shared";

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ------------------------------------------------------------------ limits

/** The key of the limit for everything, beside the categories' names. */
const ALL = "";

export function LimitsDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const { setup, money } = desk;
  const rows = [{ name: ALL, limit: setup.limit }, ...setup.categories.filter((c) => !c.hidden || c.limit !== null)];
  const write = (limit: number | null): string => { if (limit === null) return ""; const m = minorOf(limit, money); return toDecimal(m, money.cash).toFixed(decimalsToShow(m, money.cash, true)); };
  const [was] = useState(() => new Map(rows.map((r) => [r.name, write(r.limit)])));
  const [now, setNow] = useState(was);
  const [bad, setBad] = useState<{ name: string; help: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(): Promise<void> {
    const changes: { name: string; limit: number | null }[] = [];
    for (const [name, text] of now) {
      if (text === was.get(name)) continue;
      const read = text.trim() ? readMoney(text, money.cash) : null;
      if (read && "help" in read) { setBad({ name, help: read.help }); return; }
      changes.push({ name, limit: read && toDecimal(read.minor, money.cash) });
    }
    setBusy(true);
    try {
      const undo: Undo[] = [];
      for (const c of changes) undo.push((await spending.call("spending.limit.set.v1", { limit: c.limit, ...(c.name === ALL ? {} : { category: c.name }) })).undo);
      onClose();
      const [only] = changes;
      if (only) desk.tell(changes.length > 1 ? "Limits saved." : only.limit === null ? "Limit removed." : "Limit saved.", undo);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
    await desk.refresh();
  }

  const field = (name: string, label: string) => {
    const text = now.get(name) ?? "", read = text.trim() && text !== was.get(name) ? readMoney(text, money.cash) : null;
    return (
      <Field key={name} label={label} value={text} placeholder="No limit" error={bad?.name === name ? bad.help : undefined} hint={read && "minor" in read ? money.say(read.minor) : undefined}
        onInput={(v) => { setBad(null); setNow(new Map(now).set(name, v)); }} onEnter={() => void save()} />
    );
  };
  return (
    <Dialog title="Monthly limit" sub="Spending shows what is left. It never stops you from adding an entry." width={420} typed={[...now].filter(([, limit]) => limit)} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <div class="fields">
        <ErrorNote error={error} />
        {field(ALL, `For everything (${setup.currency.symbol})`)}
        <Disclosure title="Limits for categories" defaultOpen={setup.categories.some((c) => c.limit !== null)}>
          <div class="pairs">{rows.slice(1).map((r) => field(r.name, r.name))}</div>
        </Disclosure>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ categories

export function CategoriesDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const { categories } = desk.setup;
  const [names, setNames] = useState<Record<string, string>>({});
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState<{ id: string; message: string } | null>(null), [said, setSaid] = useState("");
  const adding = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  useListMotion(list, categories.map((c) => c.id));

  async function save(id: string, input: { category?: string; name?: string; hidden?: boolean }, done: string): Promise<boolean> {
    setError(null);
    try {
      await spending.call("spending.category.save.v1", input);
      await desk.refresh();
      setSaid(done);
      return true;
    } catch (e) {
      setError({ id, message: messageOf(e) });
      return false;
    }
  }
  /** A new name is saved with Enter or on leaving the field; an empty one puts the old name back. */
  async function rename(id: string, was: string): Promise<void> {
    const name = names[id]?.trim();
    if (name && name !== was && !(await save(id, { category: was, name }, `${was} is now ${name}.`))) return;
    setNames(({ [id]: _done, ...rest }) => rest);
  }
  async function add(): Promise<void> {
    if (!fresh.trim()) return;
    if (await save("new", { name: fresh }, `Added ${fresh.trim()}.`)) setFresh("");
    adding.current?.querySelector("input")?.focus();
  }

  return (
    <Dialog title="Categories" sub="A hidden category is not offered for new entries. Entries that have it keep it." width={420} typed={[fresh.trim()]} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <div ref={adding} class="cat-add">
        <Field label="New category" value={fresh} placeholder="Pets" onInput={(v) => { setError(null); setFresh(v.slice(0, NAME_MAX)); }} onEnter={() => void add()} invalid={error?.id === "new"} describedBy="cat-problem" />
        <Button onClick={() => void add()} disabled={!fresh.trim()}>Add category</Button>
        {error?.id === "new" && <p id="cat-problem" class="cat-problem" role="alert">{error.message}</p>}
      </div>
      <p class="sr-only" role="status">{said}</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={list} class="cats" role="list">
        {categories.map((c) => (
          <li key={c.id} data-flip-key={c.id} data-hidden={c.hidden || undefined} onFocusOut={(e) => { if ((e.target as HTMLElement).tagName === "INPUT") void rename(c.id, c.name); }}>
            <Field ariaLabel={`Name of ${c.name}`} value={names[c.id] ?? c.name} onInput={(v) => setNames({ ...names, [c.id]: v.slice(0, NAME_MAX) })} onEnter={() => void rename(c.id, c.name)} error={error?.id === c.id ? error.message : undefined} />
            {c.id !== "other" && <Button size="sm" kind="ghost" label={`${c.hidden ? "Show" : "Hide"} ${c.name}`} onClick={() => void save(c.id, { category: c.name, hidden: !c.hidden }, c.hidden ? `${c.name} is offered again.` : `${c.name} is hidden.`)}>{c.hidden ? "Show" : "Hide"}</Button>}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// ------------------------------------------------------------------ currency

export function CurrencyDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const { currency, months } = desk.setup;
  const [code, setCode] = useState(currency.code);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(): Promise<void> {
    if (code === currency.code) { onClose(); return; }
    setBusy(true);
    try {
      await spending.call("spending.currency.set.v1", { currency: code });
      onClose();
      desk.tell(`Amounts are now in ${CURRENCIES.find((c) => c.code === code)?.name ?? code}.`, { action: "spending.currency.set.v1", input: { currency: currency.code }, title: "" });
      await desk.refresh();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  return (
    <Dialog title="Currency" width={380} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} onClick={() => void save()}>Save</BusyButton></>}>
      <div class="fields">
        <ErrorNote error={error} />
        <Select label="All amounts are in" value={code} onChange={setCode} hint={months.length ? "The numbers stay as you wrote them. Nothing is converted." : undefined}
          options={[...CURRENCIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.code, label: `${capital(c.name)} (${c.symbol === c.code ? c.code : `${c.symbol}, ${c.code}`})` }))} />
      </div>
    </Dialog>
  );
}
