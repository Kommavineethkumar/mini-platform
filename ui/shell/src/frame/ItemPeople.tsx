// The faces of the teammates who have the very item open that this pane shows, in its header beside the comment count, and the small
// list they open: who it is, what they say of themselves, "Mention" (the item's discussion, with their name in the comment) and
// "Follow"; and under them "Tell me what is new", about the item itself. Nothing is drawn while nobody else is there, or when the app draws them itself. Who it is: state/itemPeople.ts.
//
// "Here now" also has "Go there" and "Ask to join". Neither is here: the person is looking at the item already, and so are they.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Popover, useKeepFocus, useScrollEdges } from "@mini/kit";
import { openDiscussion } from "../state/itemDiscussions";
import { drawsOwn, peopleOnItems } from "../state/itemPeople";
import { follow, following, stopFollowing } from "../state/peopleHere";
import { openSays, type Person } from "../state/peopleHereLogic";
import { sharedViews, type SharedView } from "../state/sharedItems";
import { statusClock, statusOf } from "../state/teamStatus";
import { statusWords } from "../state/teamStatusLogic";
import { discussable } from "./discussionCommands";
import { returnFocus } from "./focusReturn";
import { TellMe } from "./TellMe";
import "./inbox.css";
import "./peopleHere.css";
import "./itemPeople.css";

const FACES = 3;
const WIDTH = 320;
const NOBODY: readonly Person[] = [];

/** `compact`: a narrow header, with one face and how many more. */
export function ItemPeople({ itemId, compact }: { itemId: string; compact?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // The header the keyboard was in, on the faces: when the last person leaves, it stays in that header.
  const header = useRef<HTMLElement | null>(null);
  const view = sharedViews.value.get(itemId);
  const people = view && !drawsOwn(view) ? peopleOnItems.value.get(itemId) ?? NOBODY : NOBODY;
  const any = people.length > 0;
  const back = () => { if (!returnFocus(btn.current)) returnFocus(header.current?.querySelector<HTMLElement>("button") ?? null); };
  useLayoutEffect(() => { if (!any && !at && header.current && document.activeElement === document.body) { back(); header.current = null; } }, [any]);
  // Another item, or none: the list was about the last one.
  useEffect(() => setAt(null), [view?.key]);
  if (!view || (!any && !at)) return null;
  const max = compact ? 1 : FACES, shown = people.slice(0, max), more = people.length - shown.length, label = openSays(people);
  const open = () => { header.current = btn.current?.parentElement ?? null; const r = btn.current?.getBoundingClientRect(); if (r) setAt({ x: Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8)), y: r.bottom + 4 }); };
  return (
    <>
      {any && (
        <button ref={btn} type="button" class="ph-here" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={!!at} onClick={open}
          onFocus={(e) => { header.current = e.currentTarget.parentElement; }} onBlur={() => queueMicrotask(() => { if (btn.current && !at) header.current = null; })}>
          {shown.map((p) => <span class="tb-presence-av" key={p.id} aria-hidden="true"><Avatar name={p.name} size={18} /></span>)}
          {more > 0 && <span class="tb-presence-more" aria-hidden="true">+{more}</span>}
        </button>
      )}
      {at && (
        <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="Who has this open" modal onClose={() => { setAt(null); queueMicrotask(back); }}>
          <PeopleOnItem view={view} people={people} onLeave={() => setAt(null)} onClose={() => { setAt(null); queueMicrotask(back); }} />
        </Popover>
      )}
    </>
  );
}

/** `onLeave`: something else takes the keyboard. */
function PeopleOnItem({ view, people, onLeave, onClose }: { view: SharedView; people: readonly Person[]; onLeave: () => void; onClose: () => void }) {
  const list = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const followed = following.value?.id;
  const talk = discussable(view.itemId);
  const mentions = talk?.scope.capabilities.canWrite ? talk : null;
  useScrollEdges(body, people.length);
  useKeepFocus(list); // someone who leaves while their row has the keyboard hands it to the next one
  useEffect(() => { (list.current?.querySelector<HTMLElement>("button") ?? list.current)?.focus({ preventScroll: true }); }, [people.length === 0]);
  return (
    <div class="inbox people ph-here-list" ref={list} tabIndex={-1}>
      <header class="inbox-head">
        <h2 class="people-h">Who has this open</h2>
        <span class="muted inbox-org" title={view.title}>{view.title}</span>
      </header>
      <div class="inbox-body mini-scroll-fade" ref={body}>
        {!people.length ? <p class="ph-here-none" role="status">Nobody else has this open now.</p> : (
          <ul class="inbox-list">
            {people.map((p) => {
              const says = statusOf(p.id), status = says ? statusWords(says, statusClock.value) : "", on = followed === p.id;
              return (
                <li key={p.id} class="inbox-row people-row">
                  <span class="inbox-lead" aria-hidden="true"><Avatar name={p.name} size={28} /></span>
                  <div class="inbox-text">
                    <div class="people-name" title={p.name}>{p.name}</div>
                    {status && <div class="people-status" title={status}>{status}</div>}
                  </div>
                  <div class="inbox-actions">
                    {mentions && <Button size="sm" label={`Mention ${p.name} in the discussion`} title="Write a comment to them about this" onClick={() => { onLeave(); openDiscussion(mentions, { mention: { id: p.id, name: p.name } }); }}>Mention</Button>}
                    <Button size="sm" kind="ghost" label={on ? `Stop following ${p.name}` : `Follow ${p.name}`} title={on ? "Stop going where they go" : "Go where they go. They see that you follow."} onClick={() => { if (on) { stopFollowing(); return; } onClose(); follow(p); }}>{on ? "Stop" : "Follow"}</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {mentions && <div class="people-ask"><TellMe item={mentions} /></div>}
    </div>
  );
}
