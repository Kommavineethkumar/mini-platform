// Where a link goes, asked for in the format bar itself: a web address, or a note by its title. Enter puts it in, Escape
// goes back to the words with nothing changed.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { matchTitles } from "../insert/rules";
import { addressIn, targetIn, titleQuery } from "./address";
import type { Target } from "./model";

const ROWS = 5, LIST = "format-notes", WRONG = "format-wrong";

export function LinkField({ start, linked, titles, onPut, onClose }: {
  /** What the field holds as it opens. */
  start: string;
  /** The words are a link already: it can be changed or taken off. */
  linked: boolean;
  titles: readonly string[];
  /** Put the link in, or take it off. Answers why not, when it cannot. */
  onPut: (target: Target | null) => string | null;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState(start);
  // null follows the first suggestion; an explicitly chosen title follows that row.
  // Empty string is no selection after that title disappeared.
  const [picked, setPicked] = useState<string | null>(null);
  const [wrong, setWrong] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); field.current?.select(); }, []);
  const query = titleQuery(typed), rows = query ? matchTitles(query, titles, ROWS) : [];
  const at = picked === null ? Math.min(addressIn(typed) ? -1 : 0, rows.length - 1) : rows.indexOf(picked);
  useLayoutEffect(() => { if (picked && at < 0) setPicked(""); }, [picked, at]);

  const put = (row = rows[at]) => {
    const target = row ? { note: row } : targetIn(typed, titles);
    if (!target && !typed.trim()) { if (linked) onPut(null); else onClose(); return; }
    setWrong(target ? onPut(target) ?? "" : "Type an address like example.com, or the title of a note.");
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") onClose();
    else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) { if (!e.repeat) put(); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) setPicked(rows[(at + (e.key === "ArrowDown" ? 1 : rows.length - (at < 0 ? 0 : 1))) % rows.length] ?? "");
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div class="format-link">
      <div class="format-ask">
        <span class="format-glass" aria-hidden="true"><Icon name="link" size={14} /></span>
        <input ref={field} class="inp" type="text" role="combobox" aria-label="Link to" placeholder="Web address or note title" autocomplete="off" autocapitalize="off" spellcheck={false} value={typed}
          aria-expanded={rows.length > 0} aria-controls={rows.length ? LIST : undefined} aria-autocomplete="list" aria-activedescendant={at >= 0 ? `${LIST}-${at}` : undefined} aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? WRONG : undefined}
          onInput={(e) => { setTyped(e.currentTarget.value); setPicked(null); setWrong(""); }} onKeyDown={onKey} />
        {linked && <Button size="sm" kind="ghost" title="Take the link off and keep the words" onClick={() => onPut(null)}>Remove</Button>}
        <Button size="sm" kind="primary" disabled={!typed.trim()} onClick={() => put()}>{linked ? "Change" : "Add link"}</Button>
      </div>
      {wrong && <p class="format-wrong" id={WRONG} role="alert">{wrong}</p>}
      {rows.length > 0 && (
        <div class="format-notes insert-menu" id={LIST} role="listbox" aria-label="Notes to link to">
          {rows.map((title, i) => (
            // biome-ignore lint/a11y/useFocusableInteractive: the keyboard stays in the field, which names the row it is on (aria-activedescendant)
            // biome-ignore lint/a11y/useKeyWithClickEvents: the field's Enter picks the row it is on
            <div key={title} id={`${LIST}-${i}`} class="mi" role="option" aria-selected={i === at} onMouseMove={() => { if (i !== at) setPicked(title); }} onClick={() => put(title)}>
              <span class="mi-ic" aria-hidden="true"><Icon name="note" size={14} /></span><span class="t" title={title}>{title}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
