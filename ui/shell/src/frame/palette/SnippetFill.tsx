// A snippet's blanks (flow SRC-11): a snippet that asks for fields (`{name}`, `{project}`; or `{clipboard}` when the clipboard
// history holds nothing) opens this small form in place of the palette's list. One field per blank, a live preview of the text
// as it will land, then Return inserts it at the cursor (when the person was typing in Mini) or copies it. Escape or Back goes
// back to the list. `{date}`, `{time}` and `{datetime}` are filled from the device and shown in the preview.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, keyWord } from "@mini/kit";
import { expandSnippet, type Snippet } from "./content";

export interface SnippetFillProps {
  snippet: Snippet;
  /** The blanks to ask for, as written in the snippet. */
  fields: readonly string[];
  /** The newest clipboard history entry, or "" when there is none (then `{clipboard}` is one of the fields). */
  clipboard: string;
  /** Whether the text goes in at the cursor or onto the clipboard. */
  target: "insert" | "copy";
  onBack: () => void;
  onDone: (values: Record<string, string>) => void;
  /** The time the preview fills from (tests). */
  now?: () => Date;
}

const fieldLabel = (name: string) => (name.toLowerCase() === "clipboard" ? "Clipboard" : name);

export function SnippetFill({ snippet, fields, clipboard, target, onBack, onDone, now = () => new Date() }: SnippetFillProps) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f, ""])));
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const preview = useMemo(() => expandSnippet(snippet.text, now(), clipboard, values), [snippet.text, clipboard, values]);
  const go = target === "insert" ? "Insert" : "Copy";
  return (
    <form class="pal-fill" aria-label={`Fill in ${snippet.title}`} onSubmit={(e) => { e.preventDefault(); onDone(values); }}>
      <div class="pal-fill-head">
        <span class="pal-fill-title">{snippet.title}</span>
        <span class="muted">Fill in the blanks. {keyWord("Enter")} {target === "insert" ? "puts it at the cursor" : "copies it"}; Escape goes back.</span>
      </div>
      {fields.map((f, i) => (
        <label key={f} class="pal-fill-row">
          <span class="pal-fill-name">{fieldLabel(f)}</span>
          <input ref={i === 0 ? first : undefined} class="inp" aria-label={fieldLabel(f)} value={values[f] ?? ""} spellcheck={false} autocomplete="off"
            placeholder={f.toLowerCase() === "clipboard" ? "Clipboard history is empty: type the text" : undefined}
            onInput={(e) => { const v = e.currentTarget.value; setValues((was) => ({ ...was, [f]: v })); }} />
        </label>
      ))}
      <div class="pal-fill-preview" aria-live="polite">
        <div class="lbl">Preview</div>
        <div class="pal-fill-text">{preview}</div>
      </div>
      <div class="pal-fill-actions">
        <Button size="sm" onClick={onBack}>Back</Button>
        <Button size="sm" kind="primary" type="submit">{go}</Button>
      </div>
    </form>
  );
}
