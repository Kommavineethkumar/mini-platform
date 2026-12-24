// The panel beside the pages while a PDF is filled in: how far it is, the next empty box, the tools that put something on a page,
// every box by name, and saving the copy. In a narrow pane it is folded to a bar along the bottom, so the page shows.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Icon, LinkButton, ProgressLine, type IconName } from "@mini/kit";
import { onRowKey } from "../labs/PanelShell";
import { canFill, isEmpty, letters, progressLine, valueWords, type Field, type Item } from "./model";
import type { FillStore, Tool } from "./store";
import { useStore } from "./useStore";

/** Rows drawn at first, and with each press for more. */
const ROWS = 150;
const TOOLS: { id: Tool; label: string; help: string }[] = [
  { id: "words", label: "Words", help: "Press the page where the words should start." },
  { id: "tick", label: "Tick", help: "Press the page for each tick." },
  { id: "cross", label: "Cross", help: "Press the page for each cross." },
  { id: "date", label: "Date", help: "Press the page where today's date should go." },
];

export interface PanelProps {
  store: FillStore;
  narrow: boolean;
  /** The page's own number, as printed on it. */
  pageLabel(page: number): string;
  onField(f: Field): void;
  onItem(it: Item): void;
  /** `byKey`: put it down in the middle of the page, since there is no pointer to say where. */
  onTool(tool: Tool, byKey: boolean): void;
  onSave(): void;
  onClear(): void;
  onClose(): void;
}

export function FillPanel({ store, narrow, pageLabel, onField, onItem, onTool, onSave, onClear, onClose }: PanelProps) {
  const root = useRef<HTMLElement>(null), first = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const folded = narrow && !open;
  useStore(store, (s) => s.version);
  const fields = store.fields, p = store.progress(), items = store.items(), tool = store.tool;
  const next = store.nextEmpty(), real = fields.some(canFill);
  // Opened from the More menu, which hands focus back to its button: the first thing to do here takes it.
  useEffect(() => { first.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true }); }, []);
  useEffect(() => { if (narrow) setOpen(false); }, [narrow]);
  const pick = (fn: () => void) => { setOpen(false); fn(); };
  return (
    <aside ref={root} class="side labs fill-panel" tabIndex={-1} aria-label="Fill in this PDF" data-folded={folded ? "" : undefined} data-mini-region="fill" data-mini-region-label="Fill in panel"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (store.tool) store.arm(null); else if (narrow && open) setOpen(false); else onClose();
      }}>
      <div class="side-head fill-head">
        <h2 class="labs-title">Fill in</h2>
        {narrow && <span class="fill-count">{progressLine(p)}</span>}
        {narrow && (real || items.length > 0) && <Button size="sm" expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide list" : "List"}</Button>}
        <button type="button" class="tool plain" aria-label="Stop filling in" title="Stop filling in. What you typed is kept (Esc)" onClick={onClose}><Icon name="x" size={14} /></button>
      </div>
      <div ref={first} class="fill-top">
        {!narrow && progressLine(p) && <p class="fill-count">{progressLine(p)}</p>}
        {p.total > 0 && <ProgressLine value={p.filled / p.total} color="var(--accent)" label={`${p.filled} of ${p.total} filled`} />}
        <div class="fill-do">
          {p.total > 0 && <Button size="sm" class="fill-next" disabled={!next} onClick={() => { if (next) pick(() => onField(next)); }}>{next ? "Next empty" : "All filled"}</Button>}
          <div class="fill-put-tools" role="group" aria-label="Put on the page">
            {TOOLS.map((t) => (
              <Button key={t.id} size="sm" kind={tool === t.id ? "" : "ghost"} pressed={tool === t.id} label={t.id === "date" ? "Today's date" : t.label} title={t.help}
                onClick={(e) => pick(() => onTool(t.id, e.detail === 0))}><ToolIcon id={t.id} />{t.label}</Button>
            ))}
          </div>
        </div>
        {tool && <p class="fill-help">{TOOLS.find((t) => t.id === tool)?.help} Esc stops.</p>}
      </div>
      <Now store={store} narrow={folded} />
      {store.undo && <div class="fill-undo" role="status"><span>{store.undo.text}</span><LinkButton size="inline" onClick={() => store.undo?.run()}>Undo</LinkButton></div>}
      {store.unkept && <Banner tone="warn">What you typed could not be kept on this device. Save a filled copy before you close this PDF.</Banner>}
      {!folded && <div class="side-body labs-body">
        {store.otherVersion && <Banner tone="warn" role="note">This PDF has changed since you filled it in. Check your answers.</Banner>}
        {!real && <p class="labs-note fill-none">This PDF has no boxes to type in. Choose Words, a tick or the date, then press the page where it goes.</p>}
        <Rows store={store} fields={fields} items={items} pageLabel={pageLabel} onField={(f) => pick(() => onField(f))} onItem={(it) => pick(() => onItem(it))} />
      </div>}
      <div class="labs-foot fill-foot">
        <Button kind="primary" disabled={!store.holds() && !items.length} onClick={onSave}>Save a filled copy</Button>
        {!folded && <p class="labs-note">{store.holds() ? <>What you typed is kept on this device. <LinkButton size="inline" onClick={onClear}>Clear it</LinkButton></> : "What you type is kept on this device until you clear it."}</p>}
      </div>
    </aside>
  );
}

const ICONS: Partial<Record<Tool, IconName>> = { tick: "check", cross: "x", date: "cal" };
const ToolIcon = ({ id }: { id: Tool }) => (ICONS[id] ? <Icon name={ICONS[id] ?? ""} size={13} /> : <span class="fill-t" aria-hidden="true">T</span>);

/** The box the person is in: its name, and what the form says about it. */
function Now({ store, narrow }: { store: FillStore; narrow: boolean }) {
  const f = store.field(store.at);
  if (!f || !canFill(f)) return narrow && store.fields.some(canFill) ? <div class="fill-now"><p class="fill-now-name">Choose a box on the page</p><p class="labs-note">Zoom in to make it larger.</p></div> : null;
  const v = store.value(f), typed = typeof v === "string" ? v : "";
  const facts = [f.hint, f.max && f.kind === "text" ? `${f.comb ? letters(typed).length : typed.length} of ${f.max} characters` : ""].filter(Boolean);
  return (
    <div class="fill-now">
      <p class="fill-now-name">{f.label}{f.required && <span class="fact-tag" data-tag="Deadline">Needed</span>}</p>
      {/* A page in a narrow pane is small: what is typed there is shown here at a size to read. */}
      {narrow && f.kind !== "radio" && <p class="labs-note fill-echo" dir="auto" aria-hidden="true">{valueWords(f, v) || (f.kind === "check" ? "Not ticked" : facts[0] ?? "Empty")}</p>}
      {!narrow && facts.length > 0 && <p class="labs-note">{facts.join(". ")}</p>}
      {f.kind === "radio" && !isEmpty(v) && <LinkButton size="inline" onClick={() => store.setValue(f, "")}>Clear this answer</LinkButton>}
    </div>
  );
}

function Rows({ store, fields, items, pageLabel, onField, onItem }: { store: FillStore; fields: Field[]; items: Item[]; pageLabel(p: number): string; onField(f: Field): void; onItem(it: Item): void }) {
  const [shown, setShown] = useState(ROWS), current = useRef<HTMLUListElement>(null);
  const list = useMemo(() => fields.filter((f) => canFill(f) || f.kind === "sign"), [fields]);
  const at = store.at === null ? -1 : list.findIndex((f) => f.key === store.at), most = Math.max(shown, at + 20);
  useEffect(() => { current.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" }); }, [store.at]);
  const many = new Set(fields.flatMap((f) => f.widgets.map((w) => w.page))).size > 1;
  let page = 0;
  return (
    <div onKeyDown={onRowKey}>
      <ul ref={current} class="labs-list" aria-label="Boxes to fill in">
        {list.slice(0, most).flatMap((f) => {
          const on = f.widgets[0]?.page ?? 1, head = many && on !== page;
          page = on;
          const words = valueWords(f, store.value(f)), needed = f.required && !words && f.kind !== "sign";
          return [
            head && <li key={`p${f.key}`} class="fill-page-name">Page {pageLabel(on)}</li>,
            <li key={f.key}>
              <button type="button" class="labs-row fill-row" data-row="" data-done={words ? "" : undefined} aria-current={store.at === f.key ? "true" : undefined} onClick={() => onField(f)}>
                <span class="fill-row-name">{f.label}</span>
                {needed ? <span class="fact-tag" data-tag="Deadline">Needed</span> : <span class="fill-row-value" dir="auto">{f.kind === "sign" ? "For you to sign" : words || (f.kind === "check" ? "Not ticked" : "Empty")}</span>}
              </button>
            </li>,
          ];
        })}
      </ul>
      {list.length > most && <Button size="sm" onClick={() => setShown(most + ROWS)}>Show {Math.min(ROWS, list.length - most)} more</Button>}
      {store.homeless().length > 0 && <>
        <h3 class="fill-page-name">Kept from the earlier version</h3>
        <ul class="labs-list">{store.homeless().slice(0, ROWS).map((h) => <li key={h.name} class="fill-homeless"><b>{h.name}</b> <span dir="auto">{h.text}</span></li>)}</ul>
      </>}
      {items.length > 0 && <>
        <h3 class="fill-page-name">Put on the pages</h3>
        <ul class="labs-list" aria-label="Put on the pages">
          {items.slice(0, ROWS * 4).map((it) => (
            <li key={it.id}>
              <button type="button" class="labs-row fill-row" data-row="" aria-current={store.selected === it.id ? "true" : undefined} onClick={() => onItem(it)}>
                <span class="fill-row-name" dir="auto">{it.kind === "words" ? it.text.trim() || "Words" : it.kind === "tick" ? "Tick" : "Cross"}</span>
                <span class="fill-row-value">Page {pageLabel(it.page)}</span>
              </button>
            </li>
          ))}
        </ul>
      </>}
    </div>
  );
}
