// Saving the steps under a name, and the list of what was saved: use one, give it another name, or delete it.
import { BusyButton, Button, Dialog, Field, IconButton, ListRow, SearchField, useKeepFocus, useListMotion } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { words } from "./api";
import type { Step } from "./core";
import { stepTitle } from "./core";
import { cleanName, nameProblem, searchSets, type StepSet, stepsLine } from "./sets";

/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 8;

export function NameDialog({ title, verb, start, steps, others, onSave, onClose }: { title: string; verb: string; start: string; steps: readonly Step[]; others: readonly StepSet[]; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(start), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async () => {
    if (busy) return;
    const clean = cleanName(name), wrong = nameProblem(clean, others);
    if (wrong) { setError(wrong); return; }
    setBusy(true); setError("");
    try { await onSave(clean); } catch (e) { setError(words(e)); setBusy(false); }
  };
  return (
    <Dialog title={title} width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{verb}</BusyButton></>}>
      <div class="form">
        <Field label="Name" value={name} onInput={(v) => { setName(v); setError(""); }} onEnter={() => void save()} autoFocus error={error || undefined} />
        <ol class="step-list">{steps.map((s, i) => <li key={i}>{stepTitle(s)}</li>)}</ol>
      </div>
    </Dialog>
  );
}

export function SetsDialog({ sets, onUse, onRename, onDelete, onClose }: { sets: readonly StepSet[]; onUse: (s: StepSet) => void; onRename: (s: StepSet) => void; onDelete: (s: StepSet) => void; onClose: () => void }) {
  const [query, setQuery] = useState(""), list = useRef<HTMLDivElement>(null), shown = searchSets(sets, query);
  useKeepFocus(list);
  useListMotion(list, shown.map((s) => s.id), { view: query });
  return (
    <Dialog title="Saved steps" width={480} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div class="form" ref={list}>
        {(sets.length >= SEARCH_FROM || query) && <SearchField label="Search your saved steps" placeholder="Search" value={query} onInput={setQuery} onEnter={() => { const first = shown[0]; if (query.trim() && first) onUse(first); }} />}
        {!shown.length && <p class="muted">{sets.length ? "Nothing fits." : "No saved steps yet. Put some steps together, then press Save these steps."}</p>}
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" class="mini-home-list sets">{shown.map((s) => (
          <li key={s.id} data-id={s.id} data-flip-key={s.id}>
            <ListRow size="lg" wrap title={s.name} sub={stepsLine(s.steps)} onClick={() => onUse(s)} actions={<>
              <IconButton icon="edit" label={`Rename ${s.name}`} onClick={() => onRename(s)} />
              <IconButton icon="trash" label={`Delete ${s.name}`} onClick={() => onDelete(s)} />
            </>} />
          </li>
        ))}</ul>
      </div>
    </Dialog>
  );
}
