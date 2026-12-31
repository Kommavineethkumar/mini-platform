// "A follow-up from meeting notes" (labs, `labsFollowUp`): the way in from the note's More menu, and its side sheet with a
// message made from the note (model.ts). Nothing leaves the device but what the person copies, and the note is only read.
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Portal, Segmented, Sheet, TextArea, useUnsaved } from "@mini/kit";
import { useLabSwitch } from "../labSwitch";
import { focusMore } from "../ui/EditorMenus";
import type { Sel } from "../ui/types";
import { NO_ONE, PARTS, PART_LABEL, byPerson, carryOver, dateLine, isEmpty, messageText, plainLine, readFollowUp, writeMessage, type FollowLine, type FollowUp, type Format, type MessageLine } from "./model";
import "./followup.css";

const FORMATS: { value: Format; label: string }[] = [{ value: "plain", label: "Plain text" }, { value: "markdown", label: "Markdown" }];
const MARKED = ["Decision: open on Saturday 6 March", "- [ ] Maya: send the guest list by 12 January", "- [ ] Book the photographer @theo", "Who brings the extra chairs?"];

/** The message being written for one note, kept while that note stays open so closing the sheet loses no words. */
interface Work { found: FollowUp; date: string; off: ReadonlySet<string>; format: Format; made: MessageLine[]; text: string }

export function useFollowUp({ sel, draft, createdAt, readOnly, startFrom }: {
  sel: Sel; draft: string; createdAt: number | undefined; readOnly: boolean;
  startFrom: (text: string) => Promise<boolean>;
}): { start?: () => void; sheet: ComponentChildren } {
  const on = useLabSwitch("labsFollowUp");
  // Which note is shown, counted: a new note that gets its id on its first save is still the same one.
  const shown = useRef({ key: "", visit: 0 });
  const key = sel.kind === "note" ? sel.id : sel.kind;
  if (shown.current.key !== key) shown.current = { key, visit: shown.current.visit + (shown.current.key === "new" && sel.kind === "note" ? 0 : 1) };
  const { visit } = shown.current;
  const [open, setOpen] = useState<number | null>(null);
  const kept = useRef<{ visit: number; work: Work } | null>(null);
  const start = () => {
    const found = readFollowUp(draft), date = dateLine(draft) ?? new Date(createdAt ?? Date.now()).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
    const was = kept.current?.visit === visit ? kept.current.work : null;
    const off = was?.off ?? new Set<string>(), format = was?.format ?? "plain";
    const made = writeMessage(found, off, format, date);
    kept.current = { visit, work: { found, date, off, format, made, text: was ? carryOver(was.made, was.text, made) : messageText(made) } };
    setOpen(visit);
  };
  const work = kept.current;
  const close = () => { setOpen(null); setTimeout(focusMore, 0); };
  return {
    start: on && (sel.kind === "note" || sel.kind === "new") ? start : undefined,
    // Once open it stays until it is closed, also when the switch is turned off meanwhile: it may hold the person's words.
    sheet: open !== null && open === visit && work?.visit === visit && (
      <Portal><FollowUpSheet key={visit} work={work.work} keep={(w) => { if (kept.current?.visit === visit) kept.current.work = w; }} onClose={close}
        save={readOnly ? undefined : async (text) => { const made = await startFrom(text); if (made) setOpen(null); return made; }} /></Portal>
    ),
  };
}

function FollowUpSheet({ work: first, keep, onClose, save }: {
  work: Work; keep: (work: Work) => void; onClose: () => void;
  /** Make a new note of the message and open it; absent where the notes are view only. */
  save?: (text: string) => Promise<boolean>;
}) {
  const [work, setWork] = useState(first);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { found, off, format, made, text } = work;
  const change = (next: Partial<Work>) => { const w = { ...work, ...next }; keep(w); setWork(w); setSaid(null); };
  const again = (nextOff: ReadonlySet<string>, nextFormat: Format) => {
    const next = writeMessage(found, nextOff, nextFormat, work.date);
    change({ off: nextOff, format: nextFormat, made: next, text: carryOver(made, text, next) });
  };
  const edited = useMemo(() => text !== messageText(made), [text, made]);
  useUnsaved(edited);
  const sub = `From ${found.title}`;

  if (isEmpty(found)) {
    return (
      <Sheet title="Write a follow-up" sub={sub} width={480} scrim onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
        <p class="follow-say">This note has no decisions, open to-dos or questions yet, so there is nothing to gather.</p>
        <div>
          <p class="follow-cap">Mark lines in the note like this</p>
          <pre class="follow-marks">{MARKED.join("\n")}</pre>
        </div>
        <p class="follow-say muted">Lines under a heading such as Decisions or Open questions are gathered too.</p>
      </Sheet>
    );
  }

  const copy = async () => {
    try {
      try { await navigator.clipboard.writeText(text); }
      catch {
        const ta = box.current?.querySelector("textarea");
        ta?.select();
        if (!ta || !document.execCommand("copy")) throw new Error("copy blocked");
      }
      setSaid("Copied, ready to paste.");
    } catch { setSaid("Could not copy. Select the message and copy it with the keyboard."); }
  };
  const saveNote = async () => {
    if (!save || busy) return;
    setBusy(true);
    const ok = await save(text);
    if (ok) { void mini.ui.toast("Saved as a new note"); return; }
    setBusy(false);
    setSaid("The new note was not made, because the note you have open could not be saved first.");
  };
  const tick = (l: FollowLine) => (
    <Checkbox key={l.key} checked={!off.has(l.key)} label={plainLine(l.text)} onChange={(on) => { const next = new Set(off); if (on) next.delete(l.key); else next.add(l.key); again(next, format); }} />
  );
  return (
    <Sheet title="Write a follow-up" sub={sub} width={480} scrim onClose={onClose} footer={
      <>
        <span class="follow-said" role="status">{said ?? "Nothing is sent from here."}</span>
        {save && <Button disabled={!text.trim() || busy} busy={busy} onClick={() => void saveNote()}>Save as a note</Button>}
        <Button kind="primary" icon="copy" disabled={!text.trim()} onClick={() => void copy()}>Copy</Button>
      </>}>
      <div class="follow-message" ref={box}>
        <div class="follow-row">
          <span class="follow-cap">Message</span>
          {edited && <Button size="sm" kind="ghost" onClick={() => change({ text: messageText(made) })}>Undo my changes</Button>}
          <Segmented kind="choice" items={FORMATS} value={format} onChange={(f) => again(off, f)} label="Message format" />
        </div>
        <TextArea ariaLabel="Message" value={text} rows={13} resizable onInput={(v) => change({ text: v })} />
      </div>
      <div class="follow-lines">
        <p class="follow-hint">Untick a line to leave it out.</p>
        {PARTS.map((part) => {
          const lines = found.lines[part];
          if (!lines.length) return null;
          const groups = part === "doing" ? byPerson(lines) : [];
          return (
            <fieldset key={part} class="follow-part">
              <legend class="follow-cap">{PART_LABEL[part]}</legend>
              {groups.some((g) => g.person) ? groups.map((g) => (
                <fieldset key={g.person ?? ""} class="follow-who" aria-label={g.person ?? NO_ONE}>
                  <span class="follow-name" aria-hidden="true">{g.person ?? NO_ONE}</span>
                  <div class="follow-ticks">{g.lines.map(tick)}</div>
                </fieldset>
              )) : <div class="follow-ticks">{lines.map(tick)}</div>}
            </fieldset>
          );
        })}
      </div>
    </Sheet>
  );
}
