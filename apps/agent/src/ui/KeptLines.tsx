// What a chat keeps of the messages it has summarized, line by line, in the inspector's Context tab. The person can put a
// line right, take one out or add one; what they write stays through later summaries (core/compact.ts `editKept`).
import { Button, IconButton } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { BY_PERSON, keptLines } from "../core/compact";
import type { Conversation } from "../core/types";
import type { Controller } from "./controller";
import { shownMasked } from "./numbersShown";

/** Lines in sight before "Show all". */
const FIRST = 6;
/** The person's own line without the words that tell the model so. */
const bare = (line: string) => (line.endsWith(BY_PERSON) ? line.slice(0, -BY_PERSON.length) : line);

export function KeptLines({ c, conv, locked }: { c: Controller; conv: Conversation; locked: boolean }) {
  const lines = keptLines(conv.history);
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState<{ line: number; was: string }>();
  const [removed, setRemoved] = useState("");
  const [added, setAdded] = useState("");
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  /** What takes the focus after the row that had it is gone. */
  const next = useRef<string>();
  useLayoutEffect(() => {
    if (!next.current) return;
    const at = root.current?.querySelector<HTMLElement>(next.current);
    if (at) { at.focus(); next.current = undefined; }
  });
  if (!lines) return null;
  const change = async (o: { line?: number; was?: string; text?: string }): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try { await c.changeKeptLine(conv.id, o); return true; } catch (e) { c.set({ error: e instanceof Error ? e.message : String(e) }); return false; } finally { setBusy(false); }
  };
  const save = async (text: string) => {
    if (!edit) return;
    const now = text.trim();
    if (now && now !== bare(edit.was) && !await change({ ...edit, text: now })) return;
    next.current = `[data-line="${edit.line}"] button`;
    setEdit(undefined);
  };
  const shown = all ? lines : lines.slice(0, FIRST);
  return (
    <div ref={root} class="mem-block">
      <div class="cap">Kept from earlier messages</div>
      <div class="muted" style={{ fontSize: "var(--fs-meta)", margin: "var(--sp-1) 0 var(--sp-2)" }}>The agent reads these notes in place of the messages it summarised. Correct what is wrong; your own words stay.</div>
      <ul class="ag-pin-list ag-kept-list" aria-label="Kept from earlier messages">
        {shown.map((line, i) => (
          <li key={`${i}:${line}`} data-line={i}>
            {edit?.line === i ? (
              <form style={{ display: "flex", alignItems: "flex-end", gap: "var(--sp-15)", flex: 1 }} onSubmit={(e) => { e.preventDefault(); void save(String(new FormData(e.currentTarget).get("line") ?? "")); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.currentTarget.requestSubmit(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); next.current = `[data-line="${i}"] button`; setEdit(undefined); } }}>
                <textarea class="inp" name="line" aria-label="Change this note" maxLength={500} rows={Math.min(5, Math.ceil(bare(line).length / 36) || 1)} defaultValue={bare(line)} disabled={locked} style={{ flex: 1, minWidth: 0, resize: "none" }} />
                <Button size="sm" type="submit" disabled={locked || busy}>Save</Button>
              </form>
            ) : (
              <>
                <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{shownMasked(bare(line))}{line.endsWith(BY_PERSON) && <span class="muted"> · yours</span>}</span>
                <IconButton icon="edit" size={12} label={`Change: ${shownMasked(bare(line)).slice(0, 60)}`} disabled={locked || busy} onClick={() => { next.current = 'textarea[name="line"]'; setEdit({ line: i, was: line }); }} />
                <IconButton icon="x" size={12} label={`Remove: ${shownMasked(bare(line)).slice(0, 60)}`} disabled={locked || busy} onClick={() => void change({ line: i, was: line }).then((ok) => { if (ok) { next.current = ".ag-kept-undo"; setRemoved(bare(line)); } })} />
              </>
            )}
          </li>
        ))}
      </ul>
      {removed && (
        <div class="muted" role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-meta)", marginTop: "var(--sp-1)" }}>
          Note removed.
          <Button size="sm" kind="ghost" class="ag-kept-undo" disabled={locked || busy} onClick={() => void change({ text: removed }).then((ok) => { if (ok) { next.current = 'input[name="new"]'; setRemoved(""); } })}>Put it back</Button>
        </div>
      )}
      {lines.length > FIRST && !all && <Button size="sm" kind="ghost" onClick={() => { next.current = `[data-line="${FIRST}"] button`; setAll(true); }}>Show all {lines.length}</Button>}
      <form style={{ display: "flex", gap: "var(--sp-15)", marginTop: "var(--sp-15)" }} onSubmit={(e) => { e.preventDefault(); const text = added.trim(); if (text) void change({ text }).then((ok) => { if (ok) { setAdded(""); setAll(true); } }); }}>
        <input class="inp" name="new" aria-label="Add a note to keep" placeholder="Something it should keep in mind" maxLength={500} value={added} disabled={locked} onInput={(e) => setAdded(e.currentTarget.value)} style={{ flex: 1, minWidth: 0 }} />
        <Button size="sm" type="submit" disabled={locked || busy || !added.trim()}>Add</Button>
      </form>
    </div>
  );
}
