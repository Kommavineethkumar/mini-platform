// Records a shortcut: press the keys you want. Needs a real key besides the modifiers, shows what the platform will say about it, and
// stores the physical key (`KeyM`), so it does not move with the keyboard layout.
import { useEffect, useState } from "preact/hooks";
import { Button, Kbd } from "@mini/kit";
import { DEFAULT_SHORTCUT, detectPlatform, judge, recordKey, serialize, shortcutLabel } from "@mini/sdk/shortcut";

export function ShortcutRecorder({ value, onChange }: { value: string; onChange: (accelerator: string) => void }) {
  const platform = detectPlatform();
  const [rec, setRec] = useState(false);
  const [note, setNote] = useState<{ kind: "warn" | "err"; text: string } | null>(null);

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
      onChange(serialize(p));
    };
    const stop = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", stop, true);
    return () => { window.removeEventListener("keydown", down, true); window.removeEventListener("keyup", stop, true); };
  }, [rec, platform, onChange]);

  return (
    <div class="recorder">
      <div class="rec-row">
        <Kbd>{shortcutLabel(value, platform)}</Kbd>
        <Button size="sm" onClick={() => { setNote(null); setRec((r) => !r); }}>{rec ? "Cancel" : "Change"}</Button>
        {value !== DEFAULT_SHORTCUT && !rec && <Button size="sm" kind="ghost" onClick={() => { setNote(null); onChange(DEFAULT_SHORTCUT); }}>Reset</Button>}
      </div>
      {rec && <div class="rec-hint" role="status" aria-live="polite">Press the keys you want to use, then the key itself. Esc cancels.</div>}
      {note && <div class={`rec-note ${note.kind}`} role={note.kind === "err" ? "alert" : "status"}>{note.text}</div>}
    </div>
  );
}
