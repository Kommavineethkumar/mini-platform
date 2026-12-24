// Go to any note by its title (Connections page): type, pick with the arrows and Enter, or press one.
import { useMemo, useRef, useState } from "preact/hooks";
import { Icon, useFieldId } from "@mini/kit";
import { findTitles, type Library } from "./model";

export function NoteSearch({ lib, onPick }: { lib: Library; onPick: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const id = useFieldId("links-find");
  const found = useMemo(() => findTitles(lib, query), [lib, query]);
  const shown = open && !!query.trim();
  const pick = (i: number) => { const n = found[i]; if (!n) return; setQuery(""); setOpen(false); onPick(n.id); };
  const keys = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); setOpen(false); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && found.length) { e.preventDefault(); e.stopPropagation(); setOpen(true); setAt((at + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length); }
    else if (e.key === "Enter" && shown) { e.preventDefault(); pick(at); }
  };
  return (
    <div class="links-find" onFocusOut={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <Icon name="search" size={14} />
      <input ref={input} class="inp" type="text" role="combobox" aria-label="Go to a note" placeholder="Go to a note" autocomplete="off" spellcheck={false} value={query}
        aria-expanded={shown} aria-controls={id} aria-autocomplete="list" aria-activedescendant={shown && found[at] ? `${id}-${at}` : undefined}
        onFocus={() => setOpen(true)} onInput={(e) => { setQuery(e.currentTarget.value); setAt(0); setOpen(true); }} onKeyDown={keys} />
      {shown && (
        <div class="links-found" id={id} role="listbox" aria-label="Notes">
          {found.map((n, i) => (
            // biome-ignore lint/a11y/useFocusableInteractive: the keyboard stays in the box, which names the row it is on (aria-activedescendant)
            // biome-ignore lint/a11y/useKeyWithClickEvents: the box's Enter picks the row it is on
            <div key={n.id} id={`${id}-${i}`} role="option" aria-selected={i === at} title={n.title} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onMouseMove={() => setAt(i)} onClick={() => pick(i)}>{n.title}</div>
          ))}
          {found.length === 0 && <p>No note has that in its title.</p>}
        </div>
      )}
      <span class="sr-only" role="status">{shown ? `${found.length} ${found.length === 1 ? "note" : "notes"}` : ""}</span>
    </div>
  );
}
