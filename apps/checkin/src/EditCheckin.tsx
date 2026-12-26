// A posted check-in open for a change, in its own card: the three boxes and the health, Save changes and Cancel. What is typed is
// kept on this device until it is saved or cancelled, the same way as a new check-in (keptDraft.ts).
import { mini } from "@mini/sdk";
import { Button, ErrorNote, LinkButton, Select, TextArea } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain, healthLabel, type Context, type Health, type Update } from "./core";
import { sameText, type Words } from "./draftStep";
import { blank, UNREAD, useKeptDraft } from "./keptDraft";
import { goOnWithList } from "./listKeys";

const NONE: Words = { done: "", next: "", blockers: "" };
const BOXES = [["done", "Completed"], ["next", "Up next"], ["blockers", "Blockers"]] as const;

export function EditCheckin(props: { ctx: Context; update: Update; was: Words; onSave: (words: Words, health: Health) => Promise<void>; onClose: () => void }) {
  const { ctx, update, was, onSave, onClose } = props;
  const [words, setWords] = useState(was), [health, setHealth] = useState(update.health);
  const [saving, setSaving] = useState(false), [closing, setClosing] = useState(false), [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const changed = !sameText(words, was) || health !== update.health;
  const kept = useKeptDraft({
    ctx, owner: `edit:${update.id}`, kv: mini.kv, form: changed && !closing ? words : NONE, health,
    restore: d => { if (changed) return false; setWords({ done: d.done, next: d.next, blockers: d.blockers }); setHealth(d.health); return true; },
  });
  useEffect(() => { box.current?.querySelector("textarea")?.focus(); }, []);
  // After useKeptDraft, which clears what was kept when `closing` empties it: only then does the card go back.
  useEffect(() => { if (closing) onClose(); }, [closing]);
  const save = async () => {
    if (saving || blank(words)) return;
    if (!changed) { setClosing(true); return; }
    setSaving(true); setError(null);
    try { await onSave(words, health); setClosing(true); }
    catch (e) { setError(explain(e)); }
    finally { setSaving(false); }
  };
  return <section ref={box} class="stack entry-edit" aria-label="Change this check-in" onKeyDown={e => {
    if (goOnWithList(e)) return;
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
    e.preventDefault();
    void save();
  }}>
    {kept.from !== null && <p class="muted kept-draft" role="status">Changes you had not saved are back.</p>}
    {kept.unread && <p class="muted kept-draft" role="status">{UNREAD} <LinkButton onClick={() => void kept.unread?.().catch(() => {})}>Remove the old one</LinkButton></p>}
    {BOXES.map(([field, label]) => <TextArea key={field} label={label} rows={3} value={words[field]} disabled={saving} onInput={v => setWords(w => ({ ...w, [field]: v }))} />)}
    <ErrorNote error={error} />
    <div class="actions">
      <Select<Health> label="How is it going?" value={health} disabled={saving} onChange={setHealth} options={(["on_track", "at_risk", "off_track"] as Health[]).map(value => ({ value, label: healthLabel(value) }))} />
      <Button kind="primary" disabled={saving || blank(words)} onClick={() => void save()}>Save changes</Button>
      <Button disabled={saving} onClick={() => setClosing(true)}>Cancel</Button>
    </div>
  </section>;
}
