// Mentioning a teammate while writing in an item's discussion: the list that comes under an "@", its keys, and the organisation's
// people for what is typed. A comment (ItemDiscussion.tsx) and a question with answers (ItemQuestion.tsx) write with it.
import type { ComponentChild, RefObject } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar } from "@mini/kit";
import { mentionPeople, mentionQuery, suggest, type Person } from "@mini/sdk/conversations";
import { parseAddress } from "@mini/types";
import type { DiscussedItem } from "../state/itemDiscussionsLogic";
import { refOf, type Draft, type Thread } from "../state/itemThread";
import { findPeople } from "../state/sharedLayouts";
import "./itemDiscussion.css";

const whereOf = (item: DiscussedItem) => ({ account: item.scope.account ?? "", org: item.scope.orgId ?? "", me: item.scope.self?.id ?? "" });

/** The organisation's people for what is typed, a moment after the typing stops. Null `q` asks nothing. */
export function usePeople(item: DiscussedItem, q: string | null): { people: Person[]; status: "idle" | "busy" | "ready" | "failed" } {
  const [got, setGot] = useState<{ people: Person[]; status: "idle" | "busy" | "ready" | "failed" }>({ people: [], status: "idle" });
  useEffect(() => {
    if (q === null) return;
    let live = true;
    setGot((g) => ({ ...g, status: "busy" }));
    const wait = setTimeout(() => {
      findPeople(q, whereOf(item)).then(
        (p) => { if (live) setGot({ people: p.map((x) => ({ address: `user:${x.userId}` as Person["address"], name: x.name })), status: "ready" }); },
        () => { if (live) setGot({ people: [], status: "failed" }); },
      );
    }, 150);
    return () => { live = false; clearTimeout(wait); };
  }, [q, refOf(item)]);
  return got;
}

/**
 * The list for one box. `field` goes on the box, `look` is called when its text changes, `key` first of all for a key pressed in it
 * (true: the list took it), and `list` is drawn beside the box in an `.idisc-write`. Picking somebody writes "@Name " and notes who that is.
 */
export function useMentions({ t, item, field, words, change }: { t: Thread; item: DiscussedItem; field: RefObject<HTMLTextAreaElement>; words: Draft; change: (d: Draft) => void }) {
  const [at, setAt] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const caret = useRef<number | null>(null);
  const id = useId();
  const found = usePeople(item, at ? at.query : null);
  const options = useMemo(() => {
    if (!at) return [];
    const here = [...new Set(t.messages.flatMap((m) => [m.from, ...m.mentions]))].map(parseAddress).filter((a) => a !== null);
    return suggest(mentionPeople(here, t.names, found.people, `user:${item.scope.self?.id}`), at.query);
  }, [at, found.people, t.messages, t.names]);
  const open = options.length > 0, on = Math.min(active, options.length - 1), close = () => setAt(null);
  useLayoutEffect(() => {
    if (caret.current === null) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [words.text]);
  const look = (el: HTMLTextAreaElement) => { const q = mentionQuery(el.value, el.selectionStart); setAt(q); if (q?.query !== at?.query) setActive(0); };
  const pick = (p: Person) => {
    if (!at) return;
    const head = `${words.text.slice(0, at.start)}@${p.name} `;
    caret.current = head.length;
    change({ ...words, text: head + words.text.slice(at.start + 1 + at.query.length), picked: [...words.picked.filter((x) => x.address !== p.address), p] });
    close();
    field.current?.focus();
  };
  const key = (e: KeyboardEvent): boolean => {
    if (!open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive((on + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(options[on]);
    else if (e.key === "Escape") close();
    else return false;
    e.preventDefault(); e.stopPropagation();
    return true;
  };
  const list: ComponentChild = open && (
    <div class="idisc-people" id={`${id}-people`} role="listbox" aria-label="People to mention">
      {options.map((p, i) => (
        <div key={p.address} id={`${id}-p${i}`} role="option" tabIndex={-1} aria-selected={i === on} onMouseDown={(e) => { e.preventDefault(); pick(p); }}><Avatar name={p.name} size={20} /><span class="idisc-cut">{p.name}</span></div>
      ))}
    </div>
  );
  return {
    caret, close, look, key, list,
    field: {
      role: "combobox", "aria-autocomplete": "list", "aria-haspopup": "listbox", "aria-expanded": open, "aria-controls": open ? `${id}-people` : undefined, "aria-activedescendant": open ? `${id}-p${on}` : undefined,
      onClick: (e: { currentTarget: HTMLTextAreaElement }) => { if (at) look(e.currentTarget); }, onBlur: close,
    } as const,
  };
}
