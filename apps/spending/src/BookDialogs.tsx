// Two settings behind "More": the categories, and the currency.
import { BusyButton, Button, Dialog, ErrorNote, Field, Select, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { NAME_MAX } from "./book";
import { CURRENCIES } from "@mini/types/currencies";
import { type Desk, messageOf, spending } from "./shared";

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ------------------------------------------------------------------ categories

export function CategoriesDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const { categories } = desk.setup;
  const [names, setNames] = useState<Record<string, string>>({});
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState<{ id: string; message: string } | null>(null), [said, setSaid] = useState("");
  /** The ones whose new name is on its way: Enter and leaving the field are one change. */
  const naming = useRef(new Set<string>());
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
    if (naming.current.has(id)) return;
    naming.current.add(id);
    const typed = names[id], name = typed?.trim();
    try {
      if (name && name !== was && !(await save(id, { category: was, name }, `${was} is now ${name}.`))) return;
      setNames((all) => { const { [id]: now, ...rest } = all; return now === typed ? rest : all; });
    } finally { naming.current.delete(id); }
  }
  async function add(): Promise<void> {
    if (!fresh.trim()) return;
    if (await save("new", { name: fresh }, `Added ${fresh.trim()}.`)) setFresh((now) => (now === fresh ? "" : now));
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
