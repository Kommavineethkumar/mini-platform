// Find a card in a big session: a search over the board's cards (their words and who wrote them), and one Filter button beside
// it for a label or a person, each with its count. The lanes then show only the cards that match, on this person's screen
// alone. It shows once the board has more than FIND_FROM cards, and stays while something is being looked for.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, IconButton, MenuItem, Popover } from "@mini/kit";
import { FrontRows, RestRows, rowsOf } from "./menuRows";
import { filtering, finding, LABEL_ICON, LABEL_TEXT, LABELS, LIMITS, NO_FIND, type CardFind, type Label, type Writer } from "./model";
import { KEYS } from "./shortcuts";

export const FIND_LABEL = "Find a card";
/** The filter for questions still open, and what it says once the last of them is answered. */
export const NOT_ANSWERED = "Not answered yet";
export const ALL_ANSWERED = "Every question is answered";

/** Whether a key press lands in something the person types into. */
function typingIn(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

const MENU_WIDTH = 240;

/** The menu's rows: each label in use, the questions still open, then each person who wrote a card. One that is on is ticked, and pressing it lets it go. */
function filterRows(find: CardFind, counts: Readonly<Record<Label, number>>, open: number, writers: readonly Writer[], me: string, pick: (f: CardFind) => void) {
  return rowsOf([
    ...LABELS.map((l) => (counts[l] > 0 || find.label === l) && {
      key: l, rank: 1 as const, row: <MenuItem icon={LABEL_ICON[l]} sub={String(counts[l])} check={find.label === l} onClick={() => pick({ ...find, label: find.label === l ? null : l })}>{LABEL_TEXT[l]}</MenuItem>,
    }),
    (open > 0 || find.open) && { key: "open", rank: 1, row: <MenuItem icon="chat" sub={String(open)} check={!!find.open} onClick={() => pick({ ...find, open: !find.open })}>{NOT_ANSWERED}</MenuItem> },
    // With one person on the board, their name would only show every card.
    ...(writers.length > 1 || find.by ? writers : []).map((w, i) => ({
      key: `by:${w.id}`, rank: find.by === w.id ? 1 as const : 2 as const, sep: i === 0,
      row: <MenuItem icon="user" sub={String(w.cards)} check={find.by === w.id} onClick={() => pick({ ...find, by: find.by === w.id ? null : w.id })}>{w.id === me && w.name !== "You" ? `${w.name} (you)` : w.name}</MenuItem>,
    })),
  ]);
}

function FilterButton({ find, onFind, counts, open, writers, me }: {
  find: CardFind; onFind: (f: CardFind) => void; counts: Readonly<Record<Label, number>>; open: number; writers: readonly Writer[]; me: string;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [rest, setRest] = useState(false);
  const moreRow = useRef<HTMLSpanElement>(null), backRow = useRef<HTMLSpanElement>(null), turned = useRef(false);
  useLayoutEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    (rest ? backRow : moreRow).current?.closest<HTMLElement>("button")?.focus();
  }, [rest]);
  const turn = (to: boolean) => () => { turned.current = true; setRest(to); };
  const rows = filterRows(find, counts, open, writers, me, (f) => { setAt(null); onFind(f); });
  // What is on is said on the button itself. Somebody whose last card has gone is still named, so the filter can be seen and let go.
  const name = find.by ? writers.find((w) => w.id === find.by)?.name ?? "One person" : null;
  const words = [find.label && LABEL_TEXT[find.label], find.open && NOT_ANSWERED, name].filter(Boolean).join(", ");
  if (rows.length === 0 && !filtering(find)) return null;
  return (
    <>
      <Button kind="ghost" size="sm" icon="filter" class={`card-filter${words ? " on" : ""}`} haspopup="menu" expanded={at !== null} label={words ? `Filter: ${words}` : "Filter by label or person"}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setRest(false); setAt(at ? null : { x: r.left, y: r.bottom + 4 }); }}>
        <span class="ell">{words || "Filter"}</span>
      </Button>
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_WIDTH} label="Show only some cards" onClose={() => setAt(null)}>
          {rest ? <RestRows rows={rows} backRef={backRow} onBack={turn(false)} /> : <FrontRows rows={rows} more="More people" moreRef={moreRow} onMore={turn(true)} />}
        </Popover>
      )}
    </>
  );
}

/** The board's other order, one press away beside Filter once a vote has been cast; both orders are also in the session's More. */
export const BY_VOTES = "Most votes first";

export function FindCards({ find, onFind, counts, open, writers, me, found, total, onGo, byVotes }: {
  find: CardFind;
  onFind: (f: CardFind) => void;
  /** How many cards carry each label. */
  counts: Readonly<Record<Label, number>>;
  /** How many questions nobody has answered yet. */
  open: number;
  /** Who wrote cards here, for the filter by person, and which of them is this person. */
  writers: readonly Writer[];
  me: string;
  /** How many cards match, and how many the board has. */
  found: number;
  total: number;
  /** Enter in the search: the keyboard goes to the first card found. */
  onGo: () => void;
  /** Whether the lanes go by votes, and the press that changes it; without it, votes order nothing here (none cast, or hidden). */
  byVotes?: { on: boolean; set: (on: boolean) => void } | undefined;
}) {
  const box = useRef<HTMLElement>(null);
  const input = () => box.current?.querySelector<HTMLInputElement>("input") ?? null;
  const on = finding(find);
  const clear = () => { onFind(NO_FIND); input()?.focus(); };
  useEffect(() => {
    input()?.setAttribute("aria-keyshortcuts", KEYS.search.toUpperCase());
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== KEYS.search || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      const at = input();
      if (!at) return;
      e.preventDefault();
      at.focus();
      at.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <search ref={box} class="card-find"
      onKeyDown={(e) => {
        // Escape clears the words first, then the filter.
        if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || (find.words === "" && !filtering(find))) return;
        e.preventDefault(); e.stopPropagation();
        onFind(find.words !== "" ? { ...find, words: "" } : NO_FIND);
      }}>
      <div class="card-find-field">
        <Field ariaLabel={FIND_LABEL} placeholder={FIND_LABEL} icon="search" value={find.words} onEnter={onGo}
          onInput={(v) => onFind({ ...find, words: v.slice(0, LIMITS.title) })}
          trailing={find.words !== "" ? <IconButton icon="x" label="Clear search" size={14} onClick={() => { onFind({ ...find, words: "" }); input()?.focus(); }} />
            : <span class="kbd key-hint search-key" aria-hidden="true" title="Press S to find a card">S</span>} />
      </div>
      <FilterButton find={find} onFind={onFind} counts={counts} open={open} writers={writers} me={me} />
      {byVotes && <Button kind="ghost" size="sm" icon="up" class={`card-filter${byVotes.on ? " on" : ""}`} pressed={byVotes.on} onClick={() => byVotes.set(!byVotes.on)}>{BY_VOTES}</Button>}
      <p class={on ? "card-find-count muted" : "sr-only"} aria-live="polite">{!on ? "" : found === 0 ? (find.open && open === 0 ? ALL_ANSWERED : "No cards match") : `${found} of ${total} cards match`}</p>
      {on && (found === 0 || filtering(find)) && <button type="button" class="card-text-toggle" onClick={clear}>Show all cards</button>}
    </search>
  );
}
