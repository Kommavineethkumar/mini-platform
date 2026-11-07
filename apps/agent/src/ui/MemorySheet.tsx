// Memory (PAR5): what the agent knows about this workspace. The notes are `memory.md` in the Agent's storage;
// the same text is shown to the model at the start of every run. Finished tasks are listed with how long they stay.
import { Button, Empty, ErrorNote, Field, Icon, IconButton, Sheet, Spinner, Tabs, TextArea, ago } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { KEPT_TASK_DAYS, MAX_MEMORY_CHARS, TASK_DAYS, type TaskRecord } from "../core/memory";
import { readSettings } from "../core/settings";
import type { Controller, UiState } from "./controller";

type Tab = "notes" | "file" | "tasks";

function daysLeft(t: TaskRecord, now = Date.now()): string {
  const d = Math.max(0, Math.ceil((t.expiresAt - now) / 86_400_000));
  return d <= 1 ? "Goes tomorrow" : `Kept ${d} more days`;
}

export function MemorySheet({ c, s }: { c: Controller; s: UiState }) {
  const m = s.memory;
  const [tab, setTab] = useState<Tab>("notes");
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  // The editor starts from what is saved each time the sheet opens or the saved text changes under it.
  useEffect(() => setDraft(m.text), [m.text, m.open]);
  if (!m.open) return null;
  const off = !readSettings(c.mini.settings).memory;
  const dirty = draft !== m.text;
  const addNote = async () => {
    if (!note.trim()) return;
    if (await c.addNote(note)) setNote("");
  };
  return (
    <Sheet title="Memory" sub="Notes the agent reads at the start of every chat in this workspace." width={460} onClose={() => c.closeMemory()} label="Agent memory">
      {off && <div class="muted" style={{ fontSize: 12.5 }}>Memory is off in the Agent's settings, so the agent does not see these notes and cannot change them.</div>}
      <Tabs<Tab>
        label="Memory"
        value={tab}
        onChange={setTab}
        items={[
          { value: "notes", label: `Notes${m.entries.length ? ` · ${m.entries.length}` : ""}` },
          { value: "file", label: "Edit file" },
          { value: "tasks", label: `Tasks${m.tasks.length ? ` · ${m.tasks.length}` : ""}` },
        ]}
      />
      {m.error && <ErrorNote error={m.error} />}
      {m.loading ? (
        <div style={{ display: "flex", justifyContent: "center", padding: 24 }}><Spinner size={16} /></div>
      ) : tab === "notes" ? (
        <>
          <Field label="Add a note" value={note} onInput={setNote} placeholder="I prefer short answers" onEnter={() => void addNote()} trailing={<Button size="sm" onClick={() => void addNote()} disabled={!note.trim()}>Add</Button>} hint="One short line. Passwords and keys are refused." />
          {m.entries.length === 0 ? (
            <Empty icon="note" title="Nothing remembered yet" sub="Tell the agent “remember that I prefer…”, or add a note above." />
          ) : (
            <ul class="mem-list" aria-label="Notes">
              {m.entries.map((e) => (
                <li key={`${e.line}:${e.text}`}>
                  <span class="mem-text">{e.text}</span>
                  <IconButton icon="trash" size={13} label={`Forget: ${e.text}`} onClick={() => void c.forgetNote(e)} />
                </li>
              ))}
            </ul>
          )}
        </>
      ) : tab === "file" ? (
        <>
          <TextArea label="memory.md" value={draft} onInput={setDraft} rows={14} mono />
          <div class="muted" style={{ fontSize: 12 }}>{draft.length.toLocaleString()} of {MAX_MEMORY_CHARS.toLocaleString()} characters. Lines that start with “- ” are notes; the rest is yours.</div>
          <div style={{ display: "flex", gap: 8 }}>
            <Button kind="primary" size="sm" disabled={!dirty} onClick={() => void c.saveMemory(draft)}>Save</Button>
            <Button size="sm" disabled={!dirty} onClick={() => setDraft(m.text)}>Revert</Button>
          </div>
        </>
      ) : m.tasks.length === 0 ? (
        <Empty icon="clock" title="No finished tasks" sub={`Tasks the agent finishes are kept for ${TASK_DAYS} days so it can recall them. Keep one to hold it ${KEPT_TASK_DAYS} days.`} />
      ) : (
        <ul class="mem-list" aria-label="Finished tasks">
          {m.tasks.map((t) => (
            <li key={t.id} class="task">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div class="mem-text">{t.prompt}</div>
                {t.outcome && <div class="mem-sub">{t.outcome.slice(0, 140)}</div>}
                <div class="mem-sub">{ago(t.at)} · {daysLeft(t)}</div>
              </div>
              <button type="button" class="pick" aria-pressed={t.kept} title={t.kept ? `Kept ${KEPT_TASK_DAYS} days` : `Keep for ${KEPT_TASK_DAYS} days instead of ${TASK_DAYS}`} onClick={() => void c.keepTask(t.id, !t.kept)}>
                <Icon name="pin" size={11} />{t.kept ? "Kept" : "Keep"}
              </button>
              <IconButton icon="trash" size={13} label={`Forget task: ${t.prompt}`} onClick={() => void c.forgetTask(t.id)} />
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
