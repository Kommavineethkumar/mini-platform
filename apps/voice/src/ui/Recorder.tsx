// Records a shortcut: press the keys you want. Needs a real key besides the modifiers, shows what the platform will say about it, and
// stores the physical key (`KeyM`), so it does not move with the keyboard layout. Flow VOI-08 (settings.html#flow=VOI-08): a new
// chord is not kept on the key press; it shows how macOS, Windows and Linux say it, and Save keeps it, with a line saying how to
// try it. Cancel (or Esc) leaves the old one.
import { useEffect, useState } from "preact/hooks";
import { Button, Kbd } from "@mini/kit";
import { DEFAULT_SHORTCUT, detectPlatform, judge, platformLabels, recordKey, savedShortcutLine, serialize, shortcutLabel } from "@mini/sdk/shortcut";

type Note = { kind: "warn" | "err" | "ok"; text: string };

/** `onChange` may return whether the save was kept; the saved line waits for it and stays away when it was not. */
export function ShortcutRecorder({ value, onChange }: { value: string; onChange: (accelerator: string) => void | Promise<boolean | void> }) {
  const platform = detectPlatform();
  const [rec, setRec] = useState(false);
  /** A chord that was pressed and passed, waiting for Save. */
  const [draft, setDraft] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    if (!rec) return;
    const down = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) { setRec(false); setNote(null); return; }
      const p = recordKey(e);
      if (!p) return; // only modifiers so far: wait for the key
      const v = judge(p, platform);
      if (!v.ok) { setNote({ kind: "err", text: v.reason }); return; }
      setNote(v.warn ? { kind: "warn", text: v.warn } : null);
      setRec(false);
      setDraft(serialize(p));
    };
    const stop = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", stop, true);
    return () => { window.removeEventListener("keydown", down, true); window.removeEventListener("keyup", stop, true); };
  }, [rec, platform]);

  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!draft || busy) return;
    const keys = draft;
    setBusy(true);
    try {
      const kept = keys === value ? true : await onChange(keys);
      if (kept === false) return; // the settings view says why; the chord stays offered
      setDraft(null);
      setNote({ kind: "ok", text: savedShortcutLine(keys, platform) });
    } finally { setBusy(false); }
  };
  const cancel = () => { setDraft(null); setNote(null); };
  const reads = draft ? platformLabels(draft) : null;

  return (
    <div class="recorder" onKeyDown={draft ? (e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } } : undefined}>
      <div class="rec-row">
        <Kbd>{shortcutLabel(draft ?? value, platform)}</Kbd>
        {draft ? (
          <>
            <Button size="sm" kind="primary" disabled={busy} onClick={() => void save()}>Save</Button>
            <Button size="sm" kind="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
          </>
        ) : (
          <>
            <Button size="sm" onClick={() => { setNote(null); setRec((r) => !r); }}>{rec ? "Cancel" : "Change"}</Button>
            {value !== DEFAULT_SHORTCUT && !rec && <Button size="sm" kind="ghost" onClick={() => { setNote(null); onChange(DEFAULT_SHORTCUT); }}>Reset</Button>}
          </>
        )}
      </div>
      {rec && <div class="rec-hint" role="status" aria-live="polite">Press the keys you want to use, then the key itself. Esc cancels.</div>}
      {reads && (
        <div class="rec-platforms" role="group" aria-label="How each platform says it">
          <div class="rec-hint">How each platform says it. Save keeps these keys; your old shortcut stays until then.</div>
          <dl>{reads.map((r) => <div key={r.platform}><dt>{r.name}</dt><dd><Kbd>{r.label}</Kbd></dd></div>)}</dl>
        </div>
      )}
      {note && <div class={`rec-note ${note.kind}`} role={note.kind === "err" ? "alert" : "status"}>{note.text}</div>}
    </div>
  );
}
