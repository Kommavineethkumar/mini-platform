// The description of a line, with what was billed before under it. A plain text field first: nothing is chosen until an arrow key moves to
// one, so typing, Enter and Tab do what they always did, and where nothing fits it is only the field.
import { currencyOf } from "@mini/types/currencies";
import type { ComponentChildren } from "preact";
import { useId, useRef, useState } from "preact/hooks";
import { minorOf } from "./answers";
import { type EarlierLine, fitting } from "./earlier";
import { WHAT_MAX } from "./invoice";
import { api, w } from "./shared";

/** Offered at once, and from how many letters on. */
const OFFERED = 5, FROM = 2;

/** What was billed before in this currency, read once when the first description is typed. */
export function useEarlier(code: string): { lines: readonly EarlierLine[]; ask: () => void } {
  const [read, setRead] = useState<{ code: string; lines: EarlierLine[] }>({ code: "", lines: [] }), asked = useRef("");
  return {
    lines: read.code === code ? read.lines : [],
    ask: () => {
      if (asked.current === code) return;
      asked.current = code;
      // Only a help: when it cannot be read, the form works as it does without.
      api.call("invoices.lines.v1", { currency: code }).then((r) => { if (asked.current === code) setRead({ code, lines: r.lines }); }, () => { if (asked.current === code) asked.current = ""; });
    },
  };
}

export function WhatField({ label, value, onInput, onPick, earlier, code, priced, placeholder, error, hint }: {
  label: string; value: string; onInput: (v: string) => void; onPick: (l: EarlierLine) => void; earlier: ReturnType<typeof useEarlier>; code: string; /** It has a price already. */ priced: boolean; placeholder?: string; error?: string; hint?: ComponentChildren;
}) {
  const id = useId();
  // The words the list is open for, so words that come from somewhere else never open it.
  const [openFor, setOpenFor] = useState<string | null>(null), [active, setActive] = useState(-1);
  const options = openFor === value && value.trim().length >= FROM ? fitting(earlier.lines, value, OFFERED).filter((l) => !(priced && l.what === value.trim())) : [];
  const open = options.length > 0, at = Math.min(active, options.length - 1);
  const show = (words: string | null): void => { setOpenFor(words); setActive(-1); };
  const pick = (l: EarlierLine): void => { onPick(l); show(null); };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      // One place past the last is the field itself, so the arrows go round through what was typed.
      const places = options.length + 1;
      setActive(((at + 1 + (e.key === "ArrowDown" ? 1 : places - 1)) % places) - 1);
    } else if (e.key === "Enter" && open && options[at]) { e.preventDefault(); e.stopPropagation(); pick(options[at]); }
    else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); show(null); }
  };
  const says = error || hint;
  return (
    <div class="what">
      <input class="inp" type="text" name="what" value={value} spellcheck placeholder={placeholder} aria-label={label} aria-invalid={error ? true : undefined} aria-describedby={says ? `${id}d` : undefined}
        role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? `${id}l` : undefined} aria-activedescendant={open && at >= 0 ? `${id}${at}` : undefined}
        onInput={(e) => { const words = e.currentTarget.value.slice(0, WHAT_MAX); earlier.ask(); onInput(words); show(words); }} onBlur={() => show(null)} onKeyDown={onKeyDown} />
      {says && <div id={`${id}d`} class={error ? "hint mini-field-error" : "hint"} role={error ? "alert" : undefined}>{says}</div>}
      {open && (
        <div id={`${id}l`} class="what-list" role="listbox" aria-label="Billed before">
          {options.map((l, i) => (
            <div key={l.what} id={`${id}${i}`} class="what-row" role="option" tabIndex={-1} aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) pick(l); }}>
              <span dir="auto">{l.what}</span>{l.price !== null && <span class="money muted">{w.full(minorOf(l.price, code), currencyOf(code).code)}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
