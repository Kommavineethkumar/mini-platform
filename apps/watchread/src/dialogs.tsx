// The smaller dialogs: changing what is written about a title, taking the list out, and titles that were deleted.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, ListRow, Skeleton, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Draft, draftOf, enterSaves, fieldsOf, TitleFieldsBox, type Usual } from "./AddTitles";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { copyText } from "@mini/kit/src/copyText";
import { explain, saveFile, watchread } from "./api";
import { listCsv } from "./listFile";
import { listText, type Row } from "./rows";
import { thoughtsText } from "./thoughts";
import type { Dates, Deleted, Details } from "./worker";

export function EditDialog({ row, usual, today, onSave, onClose }: { row: Row; usual: Usual; today: string; onSave: (fields: Details & Dates) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(row)), [began, setBegan] = useState(row.began ?? ""), [ended, setEnded] = useState(row.ended ?? "");
  const [busy, setBusy] = useState(false), [missing, setMissing] = useState(0), [error, setError] = useState("");
  const start = useRef({ draft, began, ended });
  const kept = useKeptForm(mini, `edit:${row.id}`, row.name, { draft, began, ended }, (v) => { setDraft((d) => ({ ...d, ...v.draft })); setBegan(v.began); setEnded(v.ended); });
  const change = (part: Partial<Draft>) => { setDraft((d) => ({ ...d, ...part })); setMissing(0); setError(""); };
  async function save() {
    if (busy) return;
    if (!draft.name.trim()) { setMissing((n) => n + 1); return; }
    setBusy(true); setError("");
    // Only what was changed here: the rest may have been changed elsewhere while this was open. The year goes with the day it comes out,
    // and the two dates go together, for each is checked by the other. Notes and lists are kept on the title's page.
    const { notes: _notes, lists: _lists, ...all } = fieldsOf(draft), was = fieldsOf(start.current.draft), newOut = all.out !== was.out;
    const fields: Details = Object.fromEntries(Object.entries(all).filter(([k, v]) => v !== was[k as keyof typeof was] || (k === "year" && newOut)));
    const dated = began !== start.current.began || ended !== start.current.ended;
    try { await onSave({ ...fields, ...(dated && row.state !== "waiting" ? { began } : {}), ...(dated && row.state === "finished" ? { ended } : {}) }); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Edit title" width={500} typed={[draft, began, ended]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save changes</BusyButton></>}>
      <form class="wr-form" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={enterSaves(() => void save())}>
        <TypedBack kept={kept} />
        <TitleFieldsBox draft={draft} usual={usual} missing={missing} autoFocus onChange={change} onEnter={() => void save()} />
        <Field label="Who made it" value={draft.by} onInput={(by) => change({ by })} placeholder="Author or director" onEnter={() => void save()} />
        {(row.state === "waiting" || row.out) && <DateField label={draft.out && draft.out <= today ? "Came out on" : "Comes out on"} value={draft.out} onInput={(out) => change({ out })} />}
        <DateField label="You have it until" value={draft.until} onInput={(until) => change({ until })} />
        {row.state !== "waiting" && <div class="wr-pair">
          <DateField label="Started on" value={began} max={today} onInput={setBegan} />
          {row.state === "finished" && <DateField label={row.stopped ? "Stopped on" : "Finished on"} value={ended} max={today} onInput={setEnded} />}
        </div>}
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}

export function ExportDialog({ rows, today, onSay, onClose }: { rows: readonly Row[]; today: string; onSay: (words: string) => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false), [error, setError] = useState("");
  const text = () => listText(rows, today);
  const save = (words: string) => { onClose(); onSay(words); };
  /** Everything that was kept from the titles, title by title. */
  const saveThoughts = async () => {
    try {
      const { thoughts } = await watchread.call("watchread.thoughts.list.v1", { limit: 1000 }), by = new Map<string, typeof thoughts>();
      if (!thoughts.length) { setError("There is nothing kept yet. Open a title you are in the middle of, and press “Keep one”."); return; }
      for (const t of thoughts) by.set(t.title, [t, ...(by.get(t.title) ?? [])]);
      save(saveFile(`Thoughts and lines ${today}.txt`, [...by.values()].map((all) => thoughtsText(all[0]?.name ?? "", all)).join("\n\n\n"), "text/plain"));
    } catch (e) { setError(explain(e)); }
  };
  const copy = async () => { const ok = await copyText(text()); setCopied(ok); setError(ok ? "" : "This window cannot copy. Save the list as a file instead."); };
  return (
    <Dialog title="Export your list" sub={rows.length === 1 ? "Your 1 title" : `All ${rows.length} titles`} width={440} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div class="wr-ways">
        <ListRow size="lg" wrap icon="download" title="Save as a spreadsheet file" sub="A CSV file with everything. Watch and read can bring it back in." onClick={() => save(saveFile(`Watch and read ${today}.csv`, listCsv(rows), "text/csv"))} />
        <ListRow size="lg" wrap icon="text" title="Save as a text file" sub="Easy to read and to send on. Without your notes." onClick={() => save(saveFile(`Watch and read ${today}.txt`, text(), "text/plain"))} />
        <ListRow size="lg" wrap icon="edit" title="Save your thoughts and lines" sub="A text file with all you kept from each title." onClick={() => void saveThoughts()} />
        <ListRow size="lg" wrap icon={copied ? "check" : "copy"} title={copied ? "Copied" : "Copy as text"} sub="The same text, to paste somewhere." onClick={() => void copy()} />
      </div>
      <p class="sr-only" role="status">{copied ? "List copied" : ""}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

export function DeletedDialog({ onRestore, onClose }: { onRestore: (id: string) => Promise<void>; onClose: () => void }) {
  const [gone, setGone] = useState<Deleted[] | null>(null), [error, setError] = useState(""), [said, setSaid] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  useListMotion(list, gone?.map((d) => d.id) ?? [], { selector: "li", ready: !!gone });
  useEffect(() => { watchread.call("watchread.deleted.v1", {}).then((r) => setGone(r.deleted), (e) => setError(explain(e))); }, []);
  // The last row takes the keyboard with it, so it goes to Close.
  useEffect(() => { if (gone?.length === 0 && document.activeElement === document.body) [...list.current?.closest('[role="dialog"]')?.querySelectorAll("button") ?? []].pop()?.focus(); }, [gone]);
  async function restore(id: string, name: string) {
    setError("");
    try { await onRestore(id); setGone((all) => all?.filter((d) => d.id !== id) ?? null); setSaid(`Back in your list: ${name}`); } catch (e) { setError(explain(e)); }
  }
  return (
    <Dialog title="Deleted titles" sub="Each is kept for 30 days." width={440} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div ref={list} class="wr-ways">
        {!gone && !error && <Skeleton height={34} />}
        {gone?.length === 0 && <p class="muted">Nothing left to bring back.</p>}
        {!!gone?.length && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul role="list">{gone.map((d) => <li key={d.id}><ListRow size="lg" wrap title={d.name} sub={d.when} actions={<Button size="sm" label={`Bring back ${d.name}`} onClick={() => void restore(d.id, d.name)}>Bring back</Button>} /></li>)}</ul>
        )}
      </div>
      <p class="sr-only" role="status">{said}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}
