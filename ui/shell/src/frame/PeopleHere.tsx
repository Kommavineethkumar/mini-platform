// "Who is here" in the top bar: the faces of the teammates in this workspace or project, the list they open (who has what open, go
// there, follow), and the pill that says whom this window follows. State is in state/peopleHere.ts, the rules in peopleHereLogic.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Empty, Popover, Toggle, useKeepFocus, useScrollEdges } from "@mini/kit";
import { inboxTeam } from "../state/inbox";
import { presenceLabel } from "../state/inboxLogic";
import { follow, followedPerson, following, goToPerson, peopleHere, peopleOpen, setShowOpen, showOpen, stopFollowing, wirePeopleHere } from "../state/peopleHere";
import { followNote, placeOf, type Person } from "../state/peopleHereLogic";
import { activeLabel, toast } from "../state/store";
import { focusFrontView, focusOrigin, returnFocus } from "./focusReturn";
import "./inbox.css";
import "./peopleHere.css";

const STACK_MAX = 4;
const WIDTH = 380;

/** The faces, as the button that opens the list. Nobody online, nothing drawn. */
export function PresenceStack() {
  const btn = useRef<HTMLButtonElement>(null);
  const people = peopleHere.value;
  const open = peopleOpen.value;
  if (!inboxTeam.value) return null;
  const shown = people.slice(0, STACK_MAX);
  const extra = people.length - shown.length;
  const label = presenceLabel(people);
  return (
    <>
      {people.length > 0 && (
        <button ref={btn} type="button" class="tb-presence nodrag" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => { peopleOpen.value = !open; }}>
          {shown.map((p) => <span class="tb-presence-av" key={p.id} aria-hidden="true"><Avatar name={p.name} size={20} /></span>)}
          {extra > 0 && <span class="tb-presence-more" aria-hidden="true">+{extra}</span>}
        </button>
      )}
      {open && <PeoplePopover anchor={() => btn.current} />}
      <FollowPill />
    </>
  );
}

/** Under a theme frame there is no top bar: "Who is here" (command bar) opens the list at the window's top right, and following says how to stop. */
export function FramePeopleHere() {
  useEffect(wirePeopleHere, []);
  const f = following.value;
  const id = f?.id;
  useEffect(() => { if (f) toast(`Following ${f.name}`, { icon: "users", action: "Stop", onAction: () => { if (following.peek()?.id === id) stopFollowing(); } }); }, [id]);
  return peopleOpen.value && inboxTeam.value ? <PeoplePopover anchor={() => null} /> : null;
}

function PeoplePopover({ anchor }: { anchor: () => HTMLElement | null }) {
  // Opened by the button or the command bar: remember who had focus, and place the list under the faces.
  const [opener] = useState(() => { const b = anchor(); return b && b.offsetParent !== null ? b : focusOrigin(); });
  const [at] = useState(() => {
    const r = anchor()?.getBoundingClientRect();
    return { x: Math.max(8, Math.min(r ? r.right - WIDTH : Infinity, window.innerWidth - WIDTH - 8)), y: r ? r.bottom + 6 : 48 };
  });
  const close = () => { peopleOpen.value = false; queueMicrotask(() => returnFocus(opener ?? anchor())); };
  return <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="Who is here" modal onClose={close}><PeopleList onClose={close} /></Popover>;
}

const STEP: Record<string, number> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 };

function PeopleList({ onClose }: { onClose: () => void }) {
  const people = peopleHere.value;
  const followed = following.value?.id;
  const where = activeLabel.value;
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useScrollEdges(body, people.length);
  useKeepFocus(list); // someone who leaves while their row has the keyboard hands it to the next one

  const go = (p: Person) => {
    if (!p.item) return;
    peopleOpen.value = false;
    if (goToPerson(p)) focusFrontView();
  };
  const toggleFollow = (p: Person) => {
    if (followed === p.id) { stopFollowing(); return; }
    onClose();
    follow(p);
  };
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-people-row]") ?? [])];
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const els = rows();
    const i = els.findIndex((el) => el.contains(document.activeElement));
    const step = STEP[e.key];
    const to = step ? (i < 0 ? (step > 0 ? 0 : els.length - 1) : i + step) : e.key === "Home" ? 0 : e.key === "End" ? els.length - 1 : null;
    if (to !== null) { e.preventDefault(); els[Math.max(0, Math.min(els.length - 1, to))]?.focus(); return; }
    const p = e.key === "Enter" && els[i] === e.target ? people.find((x) => x.id === els[i]?.dataset.peopleRow) : undefined;
    if (p) { e.preventDefault(); go(p); }
  };

  // The first row takes focus once, so the keyboard lands in the list; with nobody there, the panel's own control does.
  useEffect(() => { (rows()[0] ?? list.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }); }, []);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the rows inside; the dialog around it is the Popover's
    <div class="inbox people" onKeyDown={onKeyDown} ref={list}>
      <header class="inbox-head">
        <h2 class="people-h">Here now</h2>
        <span class="muted inbox-org" title={where.project ?? where.workspace}>{where.project ?? where.workspace}</span>
      </header>
      <div class="inbox-body mini-scroll-fade" ref={body}>
        {!people.length ? <Empty icon="users" title="Nobody else is here now" sub="When a teammate opens Mini in this workspace, you see here what they have open." /> : (
          <ul class="inbox-list">
            {people.map((p) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a row is the list's own key, above
              <li key={p.id} class="inbox-row people-row" data-people-row={p.id} tabIndex={-1} aria-label={`${p.name}. ${placeOf(p)}.`} aria-keyshortcuts={p.item ? "Enter" : undefined}
                onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) go(p); }}>
                <span class="inbox-lead" aria-hidden="true"><Avatar name={p.name} size={28} /></span>
                <div class="inbox-text">
                  <div class="people-name" title={p.name}>{p.name}</div>
                  <div class="people-place" title={placeOf(p)}>{placeOf(p)}</div>
                </div>
                <div class="inbox-actions">
                  {p.item && <Button size="sm" label={`Go to ${p.item.title}`} title={`Go to ${p.item.title}`} onClick={() => go(p)}>Go there</Button>}
                  {(p.app || followed === p.id) && <Button size="sm" kind="ghost" label={followed === p.id ? `Stop following ${p.name}` : `Follow ${p.name}`} title={followed === p.id ? "Stop going where they go" : "Go where they go"} onClick={() => toggleFollow(p)}>{followed === p.id ? "Stop" : "Follow"}</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div class="people-foot">
        <span aria-hidden="true">Show teammates what I have open</span>
        <Toggle label="Show teammates what I have open" on={showOpen.value !== false} onChange={setShowOpen} />
      </div>
    </div>
  );
}

/** "Following Priya", with the way out in the same press: click it, or Escape while it has focus. */
export function FollowPill() {
  const f = following.value, p = followedPerson.value;
  if (!f) return null;
  const note = p ? followNote(p) : "";
  return (
    <button type="button" class="tb-mode tb-follow nodrag" aria-label={`Following ${f.name}${note ? `. ${note}` : ""}. Stop following`} title={`Following ${f.name}${note ? `. ${note}` : ""}`}
      onClick={() => stopFollowing()} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); stopFollowing(); } }}>
      <Avatar name={f.name} size={16} /><span class="tb-follow-t">Following {f.name}{note && <span class="tb-follow-note"> · {note}</span>}</span><span class="sep" aria-hidden="true" />Stop
    </button>
  );
}
