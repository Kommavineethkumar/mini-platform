// TagField: a field that holds several short words, each as a chip that can be taken away. Board and Portal each built one, and
// Dishes, People and Agent ask for words "with commas between" in a plain field instead.
//
//   Enter or a comma adds what is typed, and so does leaving the field; pasting "a, b, c" or lines adds each. Backspace in the empty
//   field takes the last away. A word that is there already (whatever its capitals) is not added twice, and the field says so.
//   `suggest` offers the words in use: arrow keys and Enter, or a press. Nothing is added while an input method is composing.
//   What was added or taken away is said to a screen reader, and focus stays in the field.
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { useFieldId } from "../components";
import { Chip } from "./chip";
import "./tagField.css";

export interface TagFieldProps {
  value: readonly string[];
  onChange: (tags: string[]) => void;
  label?: string;
  ariaLabel?: string;
  hint?: ComponentChildren;
  error?: string;
  placeholder?: string;
  suggest?: readonly string[];
  /** The most words it takes. Default 24. */
  max?: number;
  maxLength?: number;
  /** How a typed word is kept: lower case, no "#". Default: spaces at the ends go. An empty result is left out. */
  tidy?: (word: string) => string;
  disabled?: boolean;
  /** What is shown when it is disabled and holds nothing. */
  none?: string;
  id?: string;
  describedBy?: string;
  invalid?: boolean;
  mono?: boolean;
  class?: string;
}

const low = (s: string) => s.toLocaleLowerCase();
const same = (a: string, b: string) => low(a) === low(b);
const SHOWN = 6;

/** `value` with the words of `typed` (commas or lines between them) added, and the ones that were there already. */
export function withTags(value: readonly string[], typed: string, { max = 24, tidy = (w: string) => w }: { max?: number; tidy?: (word: string) => string } = {}): { tags: string[]; added: string[]; twice: string[]; full: boolean } {
  const tags = [...value], added: string[] = [], twice: string[] = [];
  let full = false;
  for (const part of typed.split(/[,\n\r\t]+/)) {
    const word = tidy(part.trim()).trim();
    if (!word) continue;
    const had = tags.find((t) => same(t, word));
    if (had) twice.push(had);
    else if (tags.length >= max) full = true;
    else { tags.push(word); added.push(word); }
  }
  return { tags, added, twice, full };
}

export function TagField(p: TagFieldProps) {
  const { value, max = 24 } = p;
  const own = useFieldId("tags"), id = p.id ?? own;
  const [text, setText] = useState(""), [open, setOpen] = useState(false), [at, setAt] = useState(-1);
  /** What the last change was; `loud` is shown as well: a word that is not taken must not seem lost. */
  const [said, setSaid] = useState<{ text: string; loud?: boolean }>({ text: "" });
  const input = useRef<HTMLInputElement>(null), composing = useRef(false);

  const offer = useMemo(() => {
    const q = low(text.trim());
    return (p.suggest ?? []).filter((s) => !value.some((v) => same(v, s)) && low(s).includes(q) && low(s) !== q)
      .sort((a, b) => Number(low(b).startsWith(q)) - Number(low(a).startsWith(q))).slice(0, SHOWN);
  }, [p.suggest, value, text]);
  const listed = open && !p.disabled && value.length < max && offer.length > 0, on = listed && at < offer.length ? at : -1;

  const add = (typed: string) => {
    const next = withTags(value, typed, { max, tidy: p.tidy });
    setText(""); setAt(-1);
    setSaid(next.full ? { text: `It holds ${max} at most.`, loud: true } : next.added.length ? { text: `Added ${next.added.join(", ")}.` } : next.twice.length ? { text: `${next.twice[0]} is there already.`, loud: true } : { text: "" });
    if (next.added.length) p.onChange(next.tags);
  };
  const drop = (tag: string) => { p.onChange(value.filter((t) => t !== tag)); setSaid({ text: `Removed ${tag}.` }); };
  const note = p.error ?? p.hint;
  const about = [note ? `${id}-d` : "", p.describedBy ?? ""].filter(Boolean).join(" ") || undefined;

  const onKey = (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => {
    if (composing.current || e.isComposing || e.keyCode === 229) return;
    const typed = e.currentTarget.value;
    if (e.key === "Enter") {
      e.preventDefault();
      if (on >= 0) add(offer[on]); else if (typed.trim()) add(typed);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && offer.length) {
      e.preventDefault(); setOpen(true);
      setAt(e.key === "ArrowDown" ? (on + 1) % offer.length : (on <= 0 ? offer.length : on) - 1);
    } else if (e.key === "Escape" && listed) { e.preventDefault(); e.stopPropagation(); setOpen(false); setAt(-1); }
    else if (e.key === "Backspace" && !typed && value.length) drop(value[value.length - 1]);
  };

  return (
    <div class={`mini-tagf${p.class ? ` ${p.class}` : ""}`}>
      {p.label && <label class="lbl" for={id}>{p.label}</label>}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a press beside the chips goes to the field, which the keyboard reaches by itself */}
      <div class="mini-tagf-box" data-invalid={p.error || p.invalid ? "" : undefined} data-disabled={p.disabled ? "" : undefined} data-mono={p.mono ? "" : undefined}
        onMouseDown={(e) => { if (e.target === e.currentTarget && !p.disabled) { e.preventDefault(); input.current?.focus(); } }}>
        {value.map((t) => <Chip key={t} onRemove={p.disabled ? undefined : () => { drop(t); input.current?.focus(); }}>{t}</Chip>)}
        {p.disabled ? !value.length && <span class="muted">{p.none ?? "None"}</span> : (
          <input ref={input} id={id} class="mini-tagf-in" value={text} maxLength={p.maxLength} placeholder={value.length ? "" : p.placeholder ?? "Add a tag"} autocomplete="off"
            aria-label={p.label ? undefined : p.ariaLabel} aria-invalid={p.error || p.invalid ? true : undefined} aria-describedby={about}
            {...(p.suggest ? { role: "combobox" as const, "aria-autocomplete": "list" as const, "aria-expanded": listed, "aria-controls": listed ? `${id}-l` : undefined, "aria-activedescendant": on >= 0 ? `${id}-${on}` : undefined } : {})}
            onFocus={() => setOpen(true)}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={(e) => { composing.current = false; setText(e.currentTarget.value); }}
            onPaste={(e) => {
              const pasted = e.clipboardData?.getData("text") ?? "";
              if (!/[,\n]/.test(pasted.trim())) return;
              e.preventDefault(); add(`${text}${pasted}`);
            }}
            onInput={(e) => {
              const typed = e.currentTarget.value;
              setOpen(true); setAt(-1); setSaid({ text: "" });
              if (!composing.current && !(e as InputEvent).isComposing && typed.includes(",")) add(typed); else setText(typed);
            }}
            onKeyDown={onKey}
            onBlur={(e) => { setOpen(false); setAt(-1); if (!composing.current && e.currentTarget.value.trim()) add(e.currentTarget.value); }} />
        )}
        {listed && (
          <div class="mini-tagf-list" id={`${id}-l`} role="listbox" aria-label="In use">
            {offer.map((s, i) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the field's, which keeps focus
              // biome-ignore lint/a11y/useFocusableInteractive: named by aria-activedescendant, never focused itself
              <div key={s} id={`${id}-${i}`} role="option" class="mini-tagf-opt" aria-selected={i === on} onMouseDown={(e) => e.preventDefault()} onClick={() => add(s)}>{s}</div>
            ))}
          </div>
        )}
      </div>
      <span class={said.loud ? "hint" : "sr-only"} role="status">{said.text}</span>
      {note && <div id={`${id}-d`} class={p.error ? "hint mini-field-error mini-tagf-error" : "hint"} role={p.error ? "alert" : undefined}>{note}</div>}
    </div>
  );
}
