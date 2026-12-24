// "Your own templates" (labs): its two side sheets. MakeSheet turns the open note into a template; ManageSheet lists the ones
// there are, to edit, rename or delete.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, IconButton, Sheet, Spinner } from "@mini/kit";
import { titleOf } from "../core";
import { BlankText } from "./BlankText";
import { MAX_NAME, blanksIn, freeName, isToday, nameTaken, type Template } from "./model";
import { Paper } from "./Paper";
import { nameOf, propose, templateText, type Source } from "./propose";

const TAKEN = "You have a template with this name. Choose another.";
export type Outcome = string | null;

const blanksOf = (text: string): string[] => blanksIn(text).map((b) => b.name).filter((n, i, all) => !isToday(n) && all.indexOf(n) === i);
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function MakeSheet({ note, others, templates, onSave, onClose }: {
  note: Source; others: readonly Source[]; templates: readonly Template[];
  /** Why it could not be saved, or null when it was. */
  onSave: (name: string, text: string) => Promise<Outcome>; onClose: () => void;
}) {
  const [plan, setPlan] = useState(() => propose(note, others));
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  // Until the person names it, the name follows the title as that is marked.
  const shown = name ?? freeName(nameOf(plan), templates), text = templateText(plan);
  const taken = !busy && nameTaken(shown, templates), names = blanksOf(text), today = blanksIn(text).some((b) => isToday(b.name));
  const save = async () => {
    if (busy || taken || !shown.trim()) return;
    setBusy(true); setError(null);
    const why = await onSave(shown.trim(), text);
    if (why) { setError(why); setBusy(false); }
  };
  return (
    <Sheet title="Make a template" sub={`From “${titleOf(note.text)}”, which stays as it is`} width={520} scrim onClose={onClose} footer={
      <>
        <span class="tpl-foot">{names.length ? `${count(names.length, "blank")} to fill in` : "No blanks yet"}{today ? ". Today's date is filled in for you." : ""}</span>
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={busy || taken || !shown.trim()} onClick={() => void save()}>Save template</Button>
      </>}>
      <div class="sr-only" role="status">{said}</div>
      {error && <ErrorNote error={error} />}
      <Field label="Name" value={shown} onInput={(v) => setName(v.slice(0, MAX_NAME))} error={taken ? TAKEN : undefined} onEnter={() => void save()} />
      <div>
        <p class="tpl-say">
          {plan.compared > 0 && <b>Compared with {count(plan.compared, "note")} like this one. </b>}
          {plan.compared > 0 ? "What they share stays, and what differs is a blank." : names.length || today ? "The marked words change each time." : "Nothing here plainly changes each time."}
          {" "}{names.length || today ? "Press a marked one to keep it as it is, or press other words to make them a blank." : "Press words to make them a blank."}
        </p>
        <Paper plan={plan} onChange={setPlan} announce={setSaid} />
      </div>
    </Sheet>
  );
}

export function ManageSheet({ templates, loading, error, retry, onSave, onDelete, onUndo, onClose }: {
  templates: readonly Template[]; loading: boolean; error: string | null; retry: () => void;
  onSave: (was: Template, name: string, text: string) => Promise<Outcome>;
  onDelete: (t: Template) => Promise<Outcome>; onUndo: (t: Template) => Promise<Outcome>; onClose: () => void;
}) {
  const [open, setOpen] = useState<Template | null>(null);
  const [gone, setGone] = useState<Template | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const byName = useMemo(() => [...templates].sort((a, b) => a.name.localeCompare(b.name)), [templates]);
  /** The keyboard goes on to what is there now. */
  const focus = (selector: string) => setTimeout(() => (list.current?.querySelector<HTMLElement>(selector) ?? list.current?.querySelector<HTMLElement>("button"))?.focus(), 0);
  if (open) return <EditSheet key={open.id} was={open} templates={templates} onSave={onSave} onBack={() => { const { id } = open; setOpen(null); focus(`[data-id="${CSS.escape(id)}"] button`); }} />;
  const run = async (work: () => Promise<Outcome>, then: () => void) => {
    if (busy) return;
    setBusy(true); setFailed(null);
    const why = await work();
    setBusy(false);
    if (why) setFailed(why); else then();
  };
  const rows = [...byName.map((t) => ({ t, deleted: false })), ...(gone && !byName.some((t) => t.id === gone.id) ? [{ t: gone, deleted: true }] : [])].sort((a, b) => a.t.name.localeCompare(b.t.name));
  return (
    <Sheet title="Your templates" sub="Kept on this device, apart from your notes" width={440} scrim onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {failed && <ErrorNote error={failed} />}
      {error ? <div class="tpl-none-yet"><ErrorNote error={error} /><Button size="sm" onClick={retry}>Try again</Button></div>
        : loading ? <div class="tpl-none-yet"><Spinner /> Reading your templates…</div>
        : !rows.length ? <p class="tpl-say">No templates yet. Open a note you write again and again, then choose Make a template… under More.</p>
        : (
          <ul class="tpl-list" ref={list}>
            {rows.map(({ t, deleted }) => (
              <li key={t.id} data-id={t.id}>
                {deleted ? (
                  <><span class="tpl-gone" role="status">Deleted “{t.name}”</span>
                    <Button size="sm" class="tpl-undo" disabled={busy} onClick={() => void run(() => onUndo(t), () => { setGone(null); focus(`[data-id="${CSS.escape(t.id)}"] button`); })}>Undo</Button></>
                ) : (
                  <><span class="tpl-name"><b title={t.name}>{t.name}</b><span title={blanksOf(t.text).join(", ")}>{blanksOf(t.text).length ? blanksOf(t.text).join(", ") : "No blanks"}</span></span>
                    <Button size="sm" label={`Edit ${t.name}`} onClick={() => { setFailed(null); setOpen(t); }}>Edit</Button>
                    <IconButton icon="trash" label={`Delete ${t.name}`} disabled={busy} onClick={() => void run(() => onDelete(t), () => { setGone(t); focus(".tpl-undo"); })} /></>
                )}
              </li>
            ))}
          </ul>
        )}
    </Sheet>
  );
}

function EditSheet({ was, templates, onSave, onBack }: { was: Template; templates: readonly Template[]; onSave: (was: Template, name: string, text: string) => Promise<Outcome>; onBack: () => void }) {
  const [name, setName] = useState(was.name);
  const [text, setText] = useState(was.text);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const taken = !busy && nameTaken(name, templates, was.id), changed = name.trim() !== was.name || text !== was.text;
  // A first Escape or Close with changes asks; it never throws them away.
  const leave = () => { if (changed && !leaving) setLeaving(true); else onBack(); };
  const save = async () => {
    if (busy || taken || !name.trim() || !text.trim()) return;
    if (!changed) { onBack(); return; }
    setBusy(true); setError(null);
    const why = await onSave(was, name.trim(), text);
    if (why) { setError(why); setBusy(false); setLeaving(false); } else onBack();
  };
  return (
    <Sheet title="Edit template" sub={was.name} width={520} scrim onClose={leave} footer={
      <>
        <span class="tpl-foot" role="status">{leaving ? "Your changes are not saved." : ""}</span>
        <Button onClick={leaving ? onBack : leave}>{leaving ? "Discard changes" : "Cancel"}</Button>
        <Button kind="primary" busy={busy} disabled={busy || taken || !name.trim() || !text.trim()} onClick={() => void save()}>Save changes</Button>
      </>}>
      {error && <ErrorNote error={error} />}
      <Field label="Name" value={name} onInput={(v) => { setName(v.slice(0, MAX_NAME)); setLeaving(false); }} error={taken ? TAKEN : name.trim() ? undefined : "Give it a name."} />
      <BlankText value={text} onInput={(v) => { setText(v); setLeaving(false); }} error={text.trim() ? undefined : "A template needs some text."} />
    </Sheet>
  );
}
