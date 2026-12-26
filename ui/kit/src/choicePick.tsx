// The field of a choice (`widgets[].options`): the Listbox while the list is short, and one with a box to type in when it is long or the
// app has more than it listed. Typing narrows the list at once; what the app finds for the words comes under it. The focus stays in the
// box: the arrow keys, Home and End (in an empty box) move the lit row, Enter takes it, Escape leaves the choice as it was.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { findWidgetChoices, WIDGET_FIND_MAX, type WidgetChoice } from "@mini/types";
import { Icon, Listbox, Popover, Spinner, useFieldId } from "./components";
import "./choicePick.css";

/** From this many on, a person types to find one. */
export const CHOICE_FIND_FROM = 9;
/** Asked once the typing rests. */
const FIND_MS = 220;
const LIST_WIDTH = 280;

export interface ChoicePickProps {
  /** The name of what is chosen ("Note"). */
  label: string;
  value: string;
  /** In the order they are offered: the newest or most used first. */
  choices: readonly WidgetChoice[];
  onChange: (value: string) => void;
  width?: number;
  placeholder?: string;
  /** There are more than `choices`: what was typed is asked for here as well. */
  find?: (typed: string) => Promise<readonly WidgetChoice[]>;
}

/** What `find` answered, for the words it was asked with, so a late answer is never shown for others. */
interface Found { typed: string; list: readonly WidgetChoice[]; failed?: boolean }

function FindList({ p, onPick }: { p: ChoicePickProps; onPick: (c: WidgetChoice) => void }) {
  const id = useFieldId("cf"), rows = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [at, setAt] = useState(() => Math.max(0, p.choices.findIndex((c) => c.value === p.value)));
  const words = typed.trim(), find = useRef(p.find);
  find.current = p.find;
  useEffect(() => {
    if (!words || !find.current) return;
    let live = true;
    const t = setTimeout(() => { find.current?.(words).then((list) => { if (live) setFound({ typed: words, list }); }, () => { if (live) setFound({ typed: words, list: [], failed: true }); }); }, FIND_MS);
    return () => { live = false; clearTimeout(t); };
  }, [words]);
  const here = findWidgetChoices(p.choices, words);
  const answer = words && found?.typed === words ? found : null, waiting = !!words && !!p.find && !answer;
  const list = answer ? [...here, ...answer.list.filter((c) => !p.choices.some((x) => x.value === c.value))] : here;
  const lit = Math.min(at, list.length - 1), cur = list[lit];
  useLayoutEffect(() => { rows.current?.querySelector("[data-lit]")?.scrollIntoView?.({ block: "nearest" }); }, [lit, typed]);
  // The list keeps the height it opened with, so it does not move under the pointer while words narrow it.
  useLayoutEffect(() => { const el = rows.current; if (el?.offsetHeight) el.style.minHeight = `${el.offsetHeight}px`; }, []);
  // A script's focus: the Popover has put it on the box already where it could.
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const n = list.length;
    const to = e.key === "ArrowDown" ? (lit + 1) % n : e.key === "ArrowUp" ? (lit - 1 + n) % n : e.key === "Home" && !typed ? 0 : e.key === "End" && !typed ? n - 1 : null;
    if (to !== null && n) { e.preventDefault(); setAt(to); }
    else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (cur && !e.repeat) onPick(cur); }
  };
  const said = waiting ? "" : answer?.failed && !list.length ? "Could not look for that. Try again." : !list.length ? "Nothing matches." : "";
  return (
    <>
      <div class="mini-find-in"><Icon name="search" size={14} />
        <input ref={input} type="text" role="combobox" aria-label={`Find: ${p.label}`} aria-expanded="true" aria-controls={`${id}-l`} aria-autocomplete="list" aria-activedescendant={cur ? `${id}-${lit}` : undefined}
          placeholder="Type to find" autocomplete="off" spellcheck={false} maxLength={WIDGET_FIND_MAX} value={typed} onInput={(e) => { setTyped(e.currentTarget.value); setAt(0); }} onKeyDown={onKey} />
        {waiting && <Spinner label="" />}
      </div>
      {/* Over the list, which keeps its height: at once under what was typed. */}
      <p class="mini-find-said" role="status">{said || <span class="sr-only">{words && !waiting ? `${list.length} found` : ""}</span>}</p>
      <div ref={rows} id={`${id}-l`} role="listbox" aria-label={p.label} aria-busy={waiting} class="mini-find-rows">
        {list.map((c, i) => (
          <button key={c.value} id={`${id}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={c.value === p.value} data-lit={i === lit ? "" : undefined} class="mini-find-row"
            onPointerMove={() => { if (i !== lit) setAt(i); }} onPointerDown={(e) => e.preventDefault()} onClick={() => onPick(c)}>
            <span class="mini-opt-text"><span class="t">{c.label}</span>{c.hint && <span class="mini-opt-sub">{c.hint}</span>}</span>
            {c.value === p.value && <Icon name="check" size={14} />}
          </button>
        ))}
      </div>
    </>
  );
}

export function ChoicePick(p: ChoicePickProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; width: number } | null>(null);
  // One the app found by the typed words is in no list yet: its name stands until it is.
  const [last, setLast] = useState<WidgetChoice | null>(null);
  if (p.choices.length < CHOICE_FIND_FROM && !p.find) {
    return <Listbox ariaLabel={p.label} width={p.width} value={p.value} placeholder={p.placeholder} onChange={p.onChange} options={p.choices.map((c) => ({ value: c.value, label: c.label, sub: c.hint }))} />;
  }
  const chosen = p.choices.find((c) => c.value === p.value) ?? (last?.value === p.value ? last : undefined), shown = chosen?.label ?? p.placeholder ?? "";
  const open = () => { const r = ref.current?.getBoundingClientRect(); if (r) setAt({ x: r.left, y: r.bottom + 4, width: Math.max(r.width, LIST_WIDTH) }); };
  return (
    <div style={{ width: p.width, maxWidth: "100%" }}>
      <button ref={ref} type="button" class="inp mini-listbox" aria-haspopup="dialog" aria-expanded={!!at} aria-label={`${p.label}: ${shown}`}
        onClick={() => (at ? setAt(null) : open())} onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(); } }}>
        <span class="t" data-placeholder={chosen ? undefined : ""}>{shown}</span>
        <span class="mini-listbox-caret" aria-hidden="true"><Icon name="down" size={13} /></span>
      </button>
      {at && <Popover role="dialog" x={at.x} y={at.y} width={at.width} label={p.label} onClose={() => setAt(null)}><FindList p={p} onPick={(c) => { setAt(null); setLast(c); if (c.value !== p.value) p.onChange(c.value); }} /></Popover>}
    </div>
  );
}
