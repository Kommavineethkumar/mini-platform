// The comment box of a team task: "@" offers teammates in a small list worked from the keyboard, and a line says who will be
// told before the comment is sent. The words and their mentions live in TaskSheet's draft (mentionPick.ts).
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useFieldId, useFocusScope } from "@mini/kit";
import { namesById } from "./boardPeople";
import type { Person } from "./core";
import { bodyOf, edit, listNames, mentionAt, putMention, suggestions, told, type Draft } from "./mentionPick";

export const COMMENT_BOX = "ts-comment";

/** The list over the box. Escape closes it and nothing under it: the sheet waits for the next one. */
function People({ id, people, names, active, onPick, onClose }: {
  id: string; people: Person[]; names: Map<string, string>; active: number; onPick: (p: Person) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useFocusScope(ref, { onEscape: () => close.current(), autofocus: false, restore: false });
  return (
    <div ref={ref} id={id} class="tb-in-people mb-list" role="listbox" aria-label="Teammates to mention">
      {people.map((p, i) => (
        // The box keeps the keyboard (aria-activedescendant); a press must not take it away.
        <div key={p.id} id={`${id}-${i}`} class="tb-in-person ell" role="option" tabIndex={-1} aria-selected={i === active}
          onMouseDown={(e) => { e.preventDefault(); onPick(p); }}>{names.get(p.id) ?? p.name}</div>
      ))}
    </div>
  );
}

export function MentionBox({ draft, read, write, people, meId, offer, disabled, readOnly, describedBy, onCompose, onSend }: {
  draft: Draft;
  /** The newest draft: a press can come before the last letter was drawn. */
  read: () => Draft;
  /** Keeps a changed draft; the sheet refuses while it is sending. */
  write: (next: Draft) => void;
  people: Person[]; meId: string;
  /** A team board has teammates to offer; a personal one is a plain box. */
  offer: boolean;
  disabled: boolean; readOnly: boolean; describedBy?: string | undefined;
  onCompose: (on: boolean) => void; onSend: () => void;
}) {
  const id = useFieldId("mb");
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  /** Where the "@" is whose list was closed: it stays closed until another one is typed. */
  const [closed, setClosed] = useState<number | null>(null);
  const names = useMemo(() => namesById(people, meId), [people, meId]);
  const typing = offer && caret !== null && !disabled && !readOnly ? mentionAt(draft, caret) : null;
  const options = typing && typing.from !== closed ? suggestions(people, typing.query, meId) : [];
  const at = Math.min(active, options.length - 1);

  const place = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (place.current === null || !input.current) return;
    input.current.setSelectionRange(place.current, place.current);
    place.current = null;
  });
  const look = (el: HTMLInputElement) => {
    const now = composing.current ? null : el.selectionStart;
    if (now === caret) return;
    setCaret(now);
    setActive(0);
    if (now === null || mentionAt(read(), now)?.from !== closed) setClosed(null);
  };
  const typed = (el: HTMLInputElement) => { write(edit(read(), el.value, el.selectionStart)); look(el); };
  const pick = (p: Person) => {
    const now = read(), here = caret === null || composing.current ? null : mentionAt(now, caret);
    if (!here || caret === null) return;
    const next = putMention(now, p, here.from, caret);
    write(next.draft);
    if (read().text !== next.draft.text) return; // the sheet is sending, or asking about this draft
    place.current = next.caret;
    setCaret(next.caret);
    input.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (composing.current || e.isComposing || e.keyCode === 229) return;
    const chosen = options[at];
    if (chosen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setActive((at + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (e.repeat) return;
    if (chosen) pick(chosen); else onSend();
  };
  return (
    <div class="mb-box">
      <input ref={input} id={COMMENT_BOX} class="inp" aria-label="Write a comment" aria-describedby={describedBy} placeholder={offer ? "Write a comment, @ to mention" : "Write a comment"} value={draft.text} maxLength={4000}
        disabled={disabled} readOnly={readOnly} autocomplete="off"
        {...(offer ? { role: "combobox" as const, "aria-autocomplete": "list" as const, "aria-haspopup": "listbox" as const, "aria-expanded": options.length > 0,
          "aria-controls": options.length ? id : undefined, "aria-activedescendant": options.length ? `${id}-${at}` : undefined } : {})}
        onInput={(e) => typed(e.currentTarget)}
        onCompositionStart={() => { composing.current = true; setCaret(null); onCompose(true); }}
        onCompositionEnd={(e) => { composing.current = false; typed(e.currentTarget); onCompose(false); }}
        onKeyDown={onKeyDown} onKeyUp={(e) => look(e.currentTarget)} onClick={(e) => look(e.currentTarget)} onBlur={() => setCaret(null)} />
      {options.length > 0 && typing && <People id={id} people={options} names={names} active={at} onPick={pick} onClose={() => setClosed(typing.from)} />}
    </div>
  );
}

export const TOLD_LINE = "ts-told";
/** Who will be told, before the press. The person being answered can be left out, or put back, with one press. */
export function ToldLine({ draft, tell, quiet, onQuiet, people, meId, disabled }: {
  draft: Draft; tell: Person | undefined; quiet: boolean; onQuiet: (quiet: boolean) => void; people: Person[]; meId: string; disabled: boolean;
}) {
  const named = told(bodyOf(draft), people, meId);
  const own = tell && !named.some((p) => p.id === tell.id) ? tell : undefined;
  const who = own && !quiet ? [own, ...named] : named;
  const names = namesById(people, meId), name = (p: Person) => names.get(p.id) ?? p.name;
  // The line is there before it has words, so a screen reader hears them come.
  return (
    <p class="mb-told">
      <span id={TOLD_LINE} role="status">{who.length ? `${listNames(who.map(name))} will be told.` : own ? `${name(own)} will not be told.` : ""}</span>
      {own && <button type="button" class="btn ghost sm" disabled={disabled} onClick={() => onQuiet(!quiet)}>{quiet ? `Tell ${name(own)}` : `Do not tell ${name(own)}`}</button>}
    </p>
  );
}
