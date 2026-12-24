// Adding a task in one line: the form at the foot of a column, and the small box over the board (Q). Both read a day, a person,
// labels and a priority from the end of the line (quickLine.ts), ask for the fields every new task here needs, and stay ready
// for the next task.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, useFieldId } from "@mini/kit";
import { isEmptyValue, missingRequired } from "./core";
import type { FieldDef, FieldValues, Person } from "./core";
import { FieldControl } from "./fields";
import { LineInput } from "./LineInput";
import { withoutPart } from "./quickLine";
import type { LineContext } from "./quickLine";
import { itemOf, useLine } from "./useLine";
import type { AddColumn, QuickItem } from "./useLine";

/** What is in an open quick add: nothing, a word still being composed, or a draft. */
export type ReadQuickAddDraft = () => { version: symbol; input: HTMLInputElement | null } | "composing" | undefined;

/** What shows under the title of a new task while it is typed (Labs). */
export type Already = (text: string, composing: boolean) => ComponentChildren;

interface FormProps {
  /** Fields every new task here needs. */
  defs: FieldDef[]; people: Person[]; agents: string[]; meId: string; context: LineContext; already?: Already | undefined;
}

function useQuickForm(p: FormProps & { start?: string; onSubmit: (item: QuickItem) => Promise<boolean>; onAdded?: () => void }) {
  const line = useLine(p.context, p.start);
  const input = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState<FieldValues>({});
  const newest = useRef<FieldValues>({});
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const version = useRef(Symbol());
  const fill = (v: FieldValues) => { newest.current = v; setValues(v); };
  const item = itemOf(line.read, values, line.context);
  const missing = missingRequired(p.defs, item.fields);
  const submit = async () => {
    const { read } = line.now(), now = itemOf(read, newest.current, line.context);
    if (submitting.current || line.composing.current || !now.title.trim() || missingRequired(p.defs, now.fields).length) return;
    submitting.current = true;
    setSending(true);
    try {
      if (await p.onSubmit(now)) {
        fill({}); line.clear();
        const el = input.current, focus = document.activeElement;
        if (el && (focus === document.body || el.closest("[data-quick]")?.contains(focus))) el.focus();
        p.onAdded?.();
      }
    } finally {
      submitting.current = false;
      setSending(false);
    }
  };
  /** A value chosen in the form wins over the same one in the line: its word leaves the line. */
  const choose = (id: string, v: FieldValues[string]) => {
    if (submitting.current) return;
    version.current = Symbol();
    const { text, read } = line.now(), part = id === line.context.priority?.id ? read.parts.find((x) => x.kind === "priority") : undefined;
    if (part) line.write(withoutPart(text, part));
    fill({ ...newest.current, [id]: v });
  };
  const draft: ReadQuickAddDraft = () => {
    if (line.composing.current) return "composing";
    if (line.now().text || Object.values(newest.current).some((v) => !isEmptyValue(v))) return { version: version.current, input: input.current };
    return undefined;
  };
  return { line, input, item, missing, sending, submitting, submit, choose, draft, touched: () => { version.current = Symbol(); }, ready: !!item.title.trim() && missing.length === 0 };
}
type Form = ReturnType<typeof useQuickForm>;

function Needed({ form, prefix, defs, people, agents, meId }: Omit<FormProps, "context" | "already"> & { form: Form; prefix: string }) {
  return <>{defs.map((d) => {
    const id = `qa-${prefix}-${d.id}`.replace(/\s+/g, "_");
    return (
      <div class="quick-f" key={d.id}>
        <label id={`${id}-l`} for={id} class="lbl">{d.name} <span class="req" aria-label="required">*</span></label>
        <FieldControl def={d} value={form.item.fields[d.id]} onChange={(v) => form.choose(d.id, v)} people={people} agents={agents} meId={meId} id={id} disabled={form.sending} />
      </div>
    );
  })}</>;
}
function AddButton({ form, size }: { form: Form; size?: "sm" }) {
  return <Button kind="primary" {...(size ? { size } : {})} onClick={() => void form.submit()} disabled={!form.ready || form.sending || form.line.isComposing}
    label={form.missing.length ? `Fill in ${form.missing.map((m) => m.name).join(", ")} first` : undefined}>Add task</Button>;
}

/** The form at the foot of a column, or over the table. */
export function QuickAdd({ column, onSubmit, onClose, draftProbe, ...p }: FormProps & {
  column: string; onSubmit: (item: QuickItem) => Promise<boolean>; onClose: () => void; draftProbe: { current: ReadQuickAddDraft | undefined };
}) {
  // The whole form comes into view, its buttons too, not just the line you type on.
  const box = useRef<HTMLDivElement>(null);
  const reveal = () => box.current?.scrollIntoView?.({ block: "nearest" });
  // the new card pushed the form down: bring it back for the next one
  const form = useQuickForm({ ...p, onSubmit, onAdded: () => { requestAnimationFrame(reveal); } });
  const probe = useRef(form.draft);
  probe.current = form.draft;
  useLayoutEffect(() => {
    const read: ReadQuickAddDraft = () => probe.current();
    draftProbe.current = read;
    return () => { if (draftProbe.current === read) draftProbe.current = undefined; };
  }, [draftProbe]);
  useEffect(() => { form.input.current?.focus({ preventScroll: true }); reveal(); }, []);
  // What was read takes a line of its own under the box: the buttons stay in sight.
  useEffect(reveal, [form.line.read.parts.length > 0]);
  const close = () => {
    if (form.submitting.current) return;
    const col = box.current?.closest(".col");
    const inside = box.current?.contains(document.activeElement);
    onClose();
    // the keyboard goes back to where the next one starts, not to the top of the page
    if (col && inside) requestAnimationFrame(() => {
      if (document.activeElement === document.body) col.querySelector<HTMLElement>(".col-add")?.focus({ preventScroll: true });
    });
  };
  return (
    <div ref={box} class="quick mini-settle-sm" data-quick data-flip-key={`foot:${column}`}>
      <LineInput line={form.line} input={form.input} label={`New task in ${column}`} placeholder="Task title" busy={form.sending} onChange={form.touched} onEnter={() => void form.submit()} onEscape={close} />
      {!form.sending && p.already?.(form.item.title, form.line.isComposing)}
      <Needed form={form} prefix={column} {...p} />
      <div class="quick-actions">
        <AddButton form={form} size="sm" />
        <Button size="sm" kind="ghost" disabled={form.sending} onClick={close}>Close</Button>
      </div>
    </div>
  );
}

/** An unfinished line and the column it was for, kept for the next time the box opens. */
export interface QuickDraft { text: string; column: string }
export const quickDraftKey = (project: string): string => `teamboard.quickline.${project || "workspace"}`;
export function parseQuickDraft(raw: unknown): QuickDraft | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof QuickDraft, unknown>>;
  return typeof o.text === "string" && o.text.trim() ? { text: o.text.slice(0, 200), column: typeof o.column === "string" ? o.column : "" } : null;
}

/** What the end of a line can say on this board, for someone who has not typed one yet. */
function help(c: LineContext): string {
  const kinds = ["a day", ...(c.people.length > 1 ? ["@name"] : []), "#label", ...(c.priority ? [`!${c.priority.options.at(-1)?.label.toLowerCase() ?? "high"}`] : [])];
  return `End the line with ${kinds.slice(0, -1).join(", ")} or ${kinds.at(-1)}.`;
}

/** Add a task from anywhere on the board (Q): the line, the column it goes to, and nothing else. */
export function QuickCatch({ columns, column: usual, draft, onKeep, onSubmit, onClose, ...p }: FormProps & {
  columns: AddColumn[]; column: string; draft: QuickDraft | null;
  /** The line as it is now, or null when there is none to keep. */
  onKeep: (draft: QuickDraft | null) => void;
  onSubmit: (column: string, item: QuickItem) => Promise<boolean>; onClose: () => void;
}) {
  const [column, setColumn] = useState(() => [draft?.column, usual].find((id) => columns.some((c) => c.id === id)) ?? columns[0]?.id ?? usual);
  const to = useRef(column);
  to.current = column;
  const [added, setAdded] = useState<{ title: string; to: string; n: number } | null>(null);
  const toId = useFieldId("qc");
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const form = useQuickForm({ ...p, start: draft?.text ?? "", onSubmit: async (item) => {
    const at = to.current, ok = await onSubmit(at, item);
    if (ok) { onKeep(null); if (!live.current) onClose(); else setAdded((a) => ({ title: item.title, to: columns.find((c) => c.id === at)?.name ?? "the board", n: (a?.n ?? 0) + 1 })); }
    return ok;
  } });
  const { text } = form.line;
  useEffect(() => { onKeep(text.trim() ? { text, column } : null); }, [text, column]);
  useEffect(() => { const el = form.input.current; el?.focus({ preventScroll: true }); el?.setSelectionRange(el.value.length, el.value.length); }, []);
  // An unfinished word belongs to the input method: its Escape is not this one's.
  const close = () => { if (!form.line.composing.current) onClose(); };
  return (
    <Dialog title="Add a task" class="qc-box" width={480} onClose={close} footer={<>
      <span class="qc-to"><label for={toId}>To</label>
        <select id={toId} class="inp sm" value={column} disabled={form.sending} onChange={(e) => { setColumn(e.currentTarget.value); form.input.current?.focus(); }}>
          {columns.map((c) => <option value={c.id}>{c.name}</option>)}
        </select>
      </span>
      <AddButton form={form} />
    </>}>
      <div class="qc" data-quick>
        <LineInput line={form.line} input={form.input} label="New task" placeholder="What needs doing?" busy={form.sending} onEnter={() => void form.submit()}
          help={added ? undefined : help(p.context)} />
        {!form.sending && p.already?.(form.item.title, form.line.isComposing)}
        <Needed form={form} prefix="catch" {...p} />
        {added && !text && <p class="qc-done mini-settle-sm" key={added.n}><Icon name="check" size={13} /><span class="ell">Added to {added.to}: {added.title}</span></p>}
      </div>
    </Dialog>
  );
}
