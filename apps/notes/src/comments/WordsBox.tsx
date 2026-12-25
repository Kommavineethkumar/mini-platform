// The box a comment or a reply on the text is written in: "@" offers teammates in a small list worked from the keyboard,
// ⌘↵ (Ctrl+Enter elsewhere) sends, and Escape puts a new comment away.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, formatShortcut, useFieldId } from "@mini/kit";
import { mentionQuery, suggest, type Person } from "@mini/sdk/conversations";
import { MAX_TEXT, count, roomLeft, type Draft } from "./model";

export function WordsBox({ label, placeholder, verb, draft, people, busy, blocked, rows, quiet, empty, focus, beside, after, onDraft, onSend, onCancel }: {
  label: string; placeholder: string; verb: string; draft: Draft; people: readonly Person[]; busy: boolean; blocked: boolean; rows: number; /** Another button here is the main one. */ quiet?: boolean;
  /** It may be sent without words. */ empty?: boolean; /** It takes the keyboard when it comes, with the caret after the words. */ focus?: boolean; /** Another button, on the same row. */ beside?: ComponentChildren; /** And what stands after it, on the same row. */ after?: ComponentChildren;
  onDraft: (d: Draft) => void; onSend: () => void; onCancel?: () => void;
}) {
  const id = useFieldId("nc"), box = useRef<HTMLTextAreaElement>(null), composing = useRef(false), put = useRef<number | null>(null);
  const [caret, setCaret] = useState<number | null>(null), [active, setActive] = useState(0);
  /** Where the "@" is whose list was closed: it stays closed until another one is typed. */
  const [closed, setClosed] = useState<number | null>(null);
  const asked = caret === null ? null : mentionQuery(draft.text, caret), options = asked && asked.start !== closed ? suggest(people, asked.query) : [];
  const at = Math.min(active, options.length - 1), left = roomLeft(draft), ready = (empty || !!draft.text.trim()) && left >= 0 && !busy && !blocked;
  useLayoutEffect(() => {
    if (put.current === null) return;
    box.current?.setSelectionRange(put.current, put.current);
    put.current = null;
  });
  useEffect(() => { if (focus) { box.current?.focus(); box.current?.setSelectionRange(draft.text.length, draft.text.length); } }, []);
  const look = (el: HTMLTextAreaElement) => {
    const now = composing.current || el.selectionStart !== el.selectionEnd ? null : el.selectionStart;
    if (now === caret) return;
    setCaret(now); setActive(0);
    if (now === null || mentionQuery(el.value, now)?.start !== closed) setClosed(null);
  };
  const pick = (p: Person) => {
    if (!asked || caret === null) return;
    const text = `${draft.text.slice(0, asked.start)}@${p.name} ${draft.text.slice(caret).replace(/^ /, "")}`;
    put.current = asked.start + p.name.length + 2;
    onDraft({ text, picked: [...draft.picked.filter((x) => x.address !== p.address), p] });
    setCaret(put.current);
    box.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const chosen = options[at];
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { if (ready && !e.repeat) onSend(); }
    else if (chosen && (e.key === "ArrowDown" || e.key === "ArrowUp")) setActive((at + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    else if (chosen && (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey))) pick(chosen);
    else if (chosen && e.key === "Escape") setClosed(asked?.start ?? null);
    else if (e.key === "Escape" && onCancel) onCancel();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  return (
    <div class="nc-write">
      <div class="nc-field">
        <textarea ref={box} class="inp" rows={rows} aria-label={label} placeholder={placeholder} value={draft.text} maxLength={MAX_TEXT} spellcheck
          aria-autocomplete="list" aria-controls={options.length ? id : undefined} aria-activedescendant={options.length ? `${id}-${at}` : undefined}
          onInput={(e) => { onDraft({ ...draft, text: e.currentTarget.value }); look(e.currentTarget); }}
          onCompositionStart={() => { composing.current = true; setCaret(null); }} onCompositionEnd={(e) => { composing.current = false; look(e.currentTarget); }}
          onKeyDown={onKeyDown} onKeyUp={(e) => look(e.currentTarget)} onClick={(e) => look(e.currentTarget)} onBlur={() => setCaret(null)} />
        {options.length > 0 && <div id={id} class="nc-people" role="listbox" aria-label="Teammates to mention">
          {options.map((p, i) => (
            // The box keeps the keyboard (aria-activedescendant); a press must not take it away.
            <div key={p.address} id={`${id}-${i}`} class="nc-person" role="option" tabIndex={-1} aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>{p.name}</div>
          ))}
        </div>}
      </div>
      {left < 200 && <p class="nc-note" role="status">{left < 0 ? `${count(-left, "letter")} too many` : `${count(left, "letter")} left`}</p>}
      <div class="nc-acts">
        {beside}
        {onCancel && <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>}
        {/* It is off while it sends, and then has nothing to send: the keyboard goes to the box, as after the shortcut. */}
        <Button size="sm" {...(quiet ? {} : { kind: "primary" as const })} disabled={!ready} title={formatShortcut("Mod+Enter")} onClick={() => { box.current?.focus({ preventScroll: true }); onSend(); }}>{busy ? "Sending…" : verb}</Button>
        {after}
      </div>
    </div>
  );
}
