// "Recently deleted": what was deleted from Vault or from Settings and can still be brought back. Mini keeps it locked like the rest
// (crates/mini-caps/src/vault/bin.rs) and answers with names and dates only. Taking away for good asks first; bringing back does not.
import { Banner, Button, EmptyPanel, Icon, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { refusalMessage } from "./approval";
import { changedAgo, changedAt } from "./age";
import { itemLine, kindIcon, kindLabel, kindTone, type Item } from "./core";
import { focusFell } from "./focus";
import "./kept.css";

const DAY = 86_400_000;
const SHOWN = 50;
export interface Deleted { item: Item; deletedAt: number; goesAt: number }

/** "today", "tomorrow", "in 27 days": when something goes for good. Never sooner than it does. */
export function goesIn(at: number, now = Date.now()): string {
  const days = Math.ceil((at - now) / DAY);
  return days <= 0 ? "today" : days === 1 ? "within a day" : `in ${days} days`;
}

/** What Mini answered to `deleted`, or null while the vault is locked. */
export function readDeleted(answer: { locked?: boolean; items?: unknown[] } | null | undefined): Deleted[] | null {
  if (!answer || answer.locked || !Array.isArray(answer.items)) return null;
  return (answer.items as Record<string, unknown>[]).flatMap(i => typeof i?.id === "string" && changedAt(i.deletedAt) && changedAt(i.goesAt)
    ? [{ item: { id: i.id, name: String(i.name ?? "Untitled"), kind: String(i.kind ?? "note"), site: i.site as string | undefined, username: i.username as string | undefined, hasTotp: i.hasTotp === true }, deletedAt: i.deletedAt as number, goesAt: i.goesAt as number }] : []);
}

export function Bin({ waitingOn, onRestored, onMoved, onClose, onSaid }: {
  waitingOn: <T>(work: Promise<T>) => Promise<T>;
  /** The item is back in the vault. */
  onRestored: (id: string) => Promise<void>;
  /** An item is not where this list had it: brought back or taken away somewhere else. */
  onMoved: () => Promise<void>;
  onClose: () => void;
  onSaid: (text: string) => void;
}) {
  const [items, setItems] = useState<Deleted[] | null>(null);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState<string | null>(null); // an id, or "all"
  const [busy, setBusy] = useState("");
  const [shown, setShown] = useState(SHOWN);
  const card = useRef<HTMLElement>(null), at = useRef(0);
  const alive = useRef(true);

  async function load() {
    try {
      const next = readDeleted(await waitingOn(Promise.resolve().then(() => mini.vault.deleted())));
      if (!alive.current) return;
      setItems(next); setProblem(next ? "" : "The vault is locked. Unlock it to see what was deleted.");
    } catch (error) { if (alive.current) setProblem(refusalMessage(error, "Mini could not show what was deleted. It may need an update.")); }
  }
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, []);

  // A press takes its row or its question away: focus goes to what is there now, never to the page.
  const shape = `${asking ?? ""}|${items?.length ?? ""}|${busy}`;
  useLayoutEffect(() => {
    if (busy || !focusFell()) return;
    const rows = card.current?.querySelectorAll<HTMLElement>(".bin-row") ?? [];
    (card.current?.querySelector<HTMLElement>(".bin-keep") ?? rows[Math.min(at.current, rows.length - 1)]?.querySelector<HTMLElement>(".btn") ?? card.current)?.focus({ preventScroll: true });
  }, [shape]);

  async function act(what: string, work: () => Promise<unknown>, said: string, failed: string, name = "") {
    if (busy) return;
    setBusy(what); setProblem("");
    try {
      await waitingOn(work());
      onSaid(said);
      if (alive.current) { setAsking(null); await load(); }
    } catch (error) {
      if (name && (error as { code?: unknown } | null)?.code === "not_found") {
        await onMoved();
        if (alive.current) { setAsking(null); await load(); }
        if (alive.current) setProblem(`${name} is not in Recently deleted any more. It was brought back or deleted for good somewhere else.`);
      } else if (alive.current) setProblem(refusalMessage(error, failed));
    } finally { if (alive.current) setBusy(""); }
  }
  const restore = (d: Deleted) => act(d.item.id, async () => { await mini.vault.restore(d.item.id); await onRestored(d.item.id); }, `${d.item.name} is back in your vault.`, `${d.item.name} could not be brought back. Check that the vault is unlocked and try again.`, d.item.name);
  const purge = (d: Deleted) => act(d.item.id, () => mini.vault.purge({ id: d.item.id }), `${d.item.name} is gone for good.`, `${d.item.name} is still here. Check that the vault is unlocked and try again.`, d.item.name);
  const purgeAll = () => act("all", () => mini.vault.purge({ all: true }), "Recently deleted is empty.", "Nothing was taken away. Check that the vault is unlocked and try again.");

  return <section ref={card} tabIndex={-1} class="create-card transfer-card bin-card" aria-labelledby="bin-title"
    onFocusIn={e => { const row = (e.target as HTMLElement).closest(".bin-row"); if (row) at.current = [...(card.current?.querySelectorAll(".bin-row") ?? [])].indexOf(row); }}
    onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { if (asking) setAsking(null); else onClose(); } }}>
    <div class="card-head">
      <h2 id="bin-title">Recently deleted {!!items?.length && <span class="count">{items.length}</span>}</h2>
      <IconButton icon="x" label="Close recently deleted" onClick={onClose} />
    </div>
    {problem && <Banner role="status" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{problem}</Banner>}
    {!items ? !problem && <p class="transfer-text" role="status">Looking…</p>
      : !items.length ? <EmptyPanel size="compact" icon="trash" title="Nothing here" body="What you delete waits here for 30 days, so you can bring it back." />
      : <>
        <p class="transfer-text">Bring back what you still need. Until it goes for good it stays locked in your vault, and nothing fills it in. A backup leaves it out.</p>
        <ul class="bin-list">{items.slice(0, shown).map(d => <li key={d.item.id} class="bin-row">
          <span class="item-icon mini-tone" data-tone={kindTone(d.item.kind)} aria-hidden="true"><Icon name={kindIcon(d.item.kind)} size={16} /></span>
          <div class="tidy-text"><strong>{d.item.name}</strong><span>{[d.item.kind === "login" ? itemLine(d.item) : kindLabel(d.item.kind), `deleted ${changedAgo(d.deletedAt)}`].filter(Boolean).join(" · ")}</span>
            <span class="bin-goes" data-soon={d.goesAt - Date.now() < 3 * DAY ? "" : undefined}>Goes for good {goesIn(d.goesAt)}</span></div>
          {asking === d.item.id ? <div class="tidy-actions bin-ask"><span>Take it away for good?</span>
            <Button size="sm" kind="danger" busy={busy === d.item.id} onClick={() => void purge(d)}>Delete for good</Button>
            <Button size="sm" kind="ghost" class="bin-keep" onClick={() => setAsking(null)}>Cancel</Button></div>
            : <div class="tidy-actions">
              <Button size="sm" icon="undo" busy={busy === d.item.id} label={`Bring back ${d.item.name}`} onClick={() => void restore(d)}>Bring back</Button>
              <Button size="sm" kind="ghost" label={`Delete ${d.item.name} for good`} onClick={() => setAsking(d.item.id)}>Delete for good</Button>
            </div>}
        </li>)}</ul>
        {items.length > shown && <Button size="sm" kind="ghost" onClick={() => setShown(n => n + SHOWN)}>{`Show ${Math.min(SHOWN, items.length - shown)} more`}</Button>}
        <div class="form-actions bin-foot">{asking === "all" ? <><span>Take {items.length === 1 ? "this item" : `all ${items.length} items`} away for good? They cannot be brought back.</span>
          <Button size="sm" kind="danger" busy={busy === "all"} onClick={() => void purgeAll()}>Empty it</Button>
          <Button size="sm" kind="ghost" class="bin-keep" onClick={() => setAsking(null)}>Cancel</Button></>
          : <Button size="sm" kind="ghost" icon="trash" class="danger-text" onClick={() => setAsking("all")}>Empty recently deleted</Button>}</div>
      </>}
  </section>;
}
