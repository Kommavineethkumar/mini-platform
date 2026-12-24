// Comments on a line (Labs, `labsComments`): naming a teammate. Around a text box, the list that "@" opens, worked from the box
// itself, and the line that says what naming them does; and a comment's words with those names marked.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Desk, Snap } from "./desk";
import { insertMention, mentionAt, type Named, seesWords, splitMentions, suggestPeople } from "./mentions";
import { drawn, nameOf, type Note } from "./model";

export function Mentioning({ desk, snap, value, onInput, onPick, to, children }: { desk: Desk; snap: Snap; value: string; onInput(text: string): void; onPick(p: Named): void; /** Whom the words name now. */ to: readonly Named[]; children: ComponentChildren }) {
  const [at, setAt] = useState<{ start: number; query: string } | null>(null), [on, setOn] = useState(0), box = useRef<HTMLDivElement>(null), caret = useRef<number | null>(null), id = useId();
  const found = useMemo(() => (at ? suggestPeople(at.query, snap.people, "") : []), [at, snap.people]), open = found.length > 0, now = Math.min(on, found.length - 1);
  const field = () => box.current?.querySelector("textarea");
  useEffect(() => setOn(0), [at?.query]);
  useLayoutEffect(() => {
    const el = field();
    if (el && caret.current !== null) { el.setSelectionRange(caret.current, caret.current); caret.current = null; }
  }, [value]);
  // The kit's text box has no list of its own: while one is open the box says so.
  useLayoutEffect(() => {
    const el = field();
    if (!el) return;
    if (open) for (const [k, v] of [["role", "combobox"], ["aria-expanded", "true"], ["aria-autocomplete", "list"], ["aria-controls", id], ["aria-activedescendant", `${id}-${now}`]] as const) el.setAttribute(k, v);
    else for (const k of ["role", "aria-expanded", "aria-autocomplete", "aria-controls", "aria-activedescendant"]) el.removeAttribute(k);
  }, [open, now, id]);
  const look = () => {
    const el = field(), next = el ? mentionAt(el.value, el.selectionStart ?? el.value.length) : null;
    setAt((was) => (was?.start === next?.start && was?.query === next?.query ? was : next));
    if (next) void desk.loadPeople().catch(() => { /* those in the comments are still offered */ });
  };
  const choose = (p: Named) => {
    if (!at) return;
    const next = insertMention(value, at, p);
    onPick(p);
    caret.current = next.caret;
    setAt(null);
    onInput(next.text);
    field()?.focus();
  };
  const sees = seesWords(to.map((p) => ({ id: p.id, name: nameOf(p) })));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are heard from the text box inside
    <div ref={box} class="ed-cm-naming" onInput={look} onFocusOut={() => setAt(null)} onKeyDownCapture={(e) => {
      if (!open || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") setOn((now + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
      else if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) { const p = found[now]; if (p) choose(p); }
      else if (e.key === "Escape") setAt(null);
      else return;
      e.preventDefault(); e.stopPropagation();
    }}>
      {children}
      {open && <div id={id} class="ed-cm-names" role="listbox" aria-label="People to mention">
        {found.map((p, i) => <div key={p.id} id={`${id}-${i}`} class="ed-cm-pick" role="option" tabIndex={-1} aria-selected={i === now} onPointerEnter={() => setOn(i)} onPointerDown={(e) => { e.preventDefault(); choose(p); }}>{p.name}</div>)}
      </div>}
      {open && <span class="sr-only" role="status">{found.length === 1 ? "1 person" : `${found.length} people`}</span>}
      {!open && sees && <p class="ed-cm-note" role="status">{sees}</p>}
    </div>
  );
}

/** A comment's words, only ever as text, with the people they name marked. */
export function Words({ note }: { note: Note }) {
  const parts = splitMentions(drawn(note.text), note.to);
  return <>{parts.map((p, i) => ("text" in p ? p.text : <span key={i} class="ed-cm-named">@{nameOf(p.person)}</span>))}</>;
}
