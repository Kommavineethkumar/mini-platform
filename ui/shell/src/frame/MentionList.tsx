// Naming a teammate or one of the team's items while writing in an item's discussion: the list that comes under an "@" or a "#", its keys,
// and the organisation's people for what is typed. A comment and the note of a hand-over (ItemDiscussion.tsx) and a question with
// answers (ItemQuestion.tsx) write with it.
import type { ComponentChild, RefObject } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar } from "@mini/kit";
import { mentionPeople, mentionQuery, suggest, type Person } from "@mini/sdk/conversations";
import { parseAddress } from "@mini/types";
import { api } from "../api/client";
import type { DiscussedItem } from "../state/itemDiscussionsLogic";
import { refOf, type Draft, type Thread } from "../state/itemThread";
import { notePick } from "../state/itemThreadLogic";
import { findPeople } from "../state/sharedLayouts";
import { appById } from "../state/store";
import { loadPicks, teamPicks } from "../state/teamPick";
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

/** What a list is for: people after "@", the team's items after "#". */
type Sign = "@" | "#";
const ITEMS_SHOWN = 6;
interface Option { id: string; row: ComponentChild; take: () => void }

/**
 * The list for one box. `field` goes on the box, `look` is called when its text changes, `key` first of all for a key pressed in it
 * (true: the list took it), and `list` is drawn beside the box in an `.idisc-write`. Picking somebody writes "@Name " and notes who
 * that is; picking one of the team's items writes "#Name " and notes its link. `only`: a box that takes one of the two.
 */
export function useMentions({ t, item, field, words, change, only }: { t: Thread; item: DiscussedItem; field: RefObject<HTMLTextAreaElement>; words: Draft; change: (d: Draft) => void; only?: Sign }) {
  const [at, setAt] = useState<{ sign: Sign; start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const caret = useRef<number | null>(null);
  const id = useId();
  const found = usePeople(item, at?.sign === "@" ? at.query : null);
  const people = useMemo(() => {
    if (at?.sign !== "@") return [];
    const here = [...new Set(t.messages.flatMap((m) => [m.from, ...m.mentions]))].map(parseAddress).filter((a) => a !== null);
    return suggest(mentionPeople(here, t.names, found.people, `user:${item.scope.self?.id}`), at.query);
  }, [at, found.people, t.messages, t.names]);
  const close = () => setAt(null);
  /** Write `name` where the sign and the letters after it are. */
  const put = (name: string, more: Partial<Draft>) => {
    if (!at) return;
    const head = `${words.text.slice(0, at.start)}${at.sign}${name} `;
    caret.current = head.length;
    change({ ...words, ...more, text: head + words.text.slice(at.start + 1 + at.query.length) });
    close();
    field.current?.focus();
  };
  // Read as it is drawn, so that the list follows what teammates open while it is up.
  const things = at?.sign === "#" ? teamPicks(item.scope, at.query, ITEMS_SHOWN, item) : [];
  const options: Option[] = at?.sign === "#"
    ? things.map((i) => ({
      id: i.id, take: () => { const n = notePick(words.items, words.text, i.title, i.link); put(n.name, { items: n.items }); },
      row: <><AppIcon src={appById.value.has(i.appId) ? api.iconUrl(i.appId) : ""} size={18} fallback="link" /><span class="idisc-cut">{i.title}</span><span class="idisc-cut idisc-thing">{i.sub}</span></>,
    }))
    : people.map((p) => ({ id: p.address, take: () => put(p.name, { picked: [...words.picked.filter((x) => x.address !== p.address), p] }), row: <><Avatar name={p.name} size={20} /><span class="idisc-cut">{p.name}</span></> }));
  const open = options.length > 0, on = Math.min(active, options.length - 1);
  useLayoutEffect(() => {
    if (caret.current === null) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [words.text]);
  const look = (el: HTMLTextAreaElement) => {
    const signs: readonly Sign[] = only ? [only] : ["@", "#"];
    const [q = null] = signs.flatMap((sign) => { const typed = mentionQuery(el.value, el.selectionStart, sign); return typed ? [{ sign, ...typed }] : []; });
    if (q?.sign === "#" && at?.sign !== "#") loadPicks(item.scope);
    setAt(q);
    if (q?.query !== at?.query || q?.sign !== at?.sign) setActive(0);
  };
  const key = (e: KeyboardEvent): boolean => {
    if (!open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive((on + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    else if (e.key === "Enter" || e.key === "Tab") options[on].take();
    else if (e.key === "Escape") close();
    else return false;
    e.preventDefault(); e.stopPropagation();
    return true;
  };
  const list: ComponentChild = open && (
    <div class="idisc-people" id={`${id}-people`} role="listbox" aria-label={at?.sign === "#" ? "Team items to add" : "People to mention"}>
      {options.map((o, i) => (
        <div key={o.id} id={`${id}-p${i}`} role="option" tabIndex={-1} aria-selected={i === on} onMouseDown={(e) => { e.preventDefault(); o.take(); }}>{o.row}</div>
      ))}
    </div>
  );
  return {
    caret, close, look, key, list,
    /** Whom the words name now. */
    named: words.picked.filter((p) => words.text.includes(`@${p.name}`)),
    field: {
      role: "combobox", "aria-autocomplete": "list", "aria-haspopup": "listbox", "aria-expanded": open, "aria-controls": open ? `${id}-people` : undefined, "aria-activedescendant": open ? `${id}-p${on}` : undefined,
      onClick: (e: { currentTarget: HTMLTextAreaElement }) => { if (at) look(e.currentTarget); }, onBlur: close,
    } as const,
  };
}
