// "Who is here" in the top bar: the faces of the teammates in this workspace or project, the list they open (who has what open, go
// there, follow, ask them to come here, and what they say of themselves, also those who are away), and the pill that says whom this
// window follows. State is in state/peopleHere.ts, state/joinMe.ts and state/teamStatus.ts, the rules in peopleHereLogic.ts,
// joinMeLogic.ts and teamStatusLogic.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Empty, Icon, Popover, Toggle, useKeepFocus, useScrollEdges } from "@mini/kit";
import { inboxTeam } from "../state/inbox";
import { presenceLabel } from "../state/inboxLogic";
import { activeTeamScope } from "../state/itemDiscussions";
import { acceptAsk, askShowsMore, askToJoin, askedPeople, asksToMe, canAsk, canAskAll, declineAsk, joinClock, joinItem, wireJoinMe } from "../state/joinMe";
import { askedNote, whom } from "../state/joinMeLogic";
import { follow, followedPerson, followersHere, following, goToPerson, peopleHere, peopleOpen, setShowOpen, showOpen, stopFollowing, wirePeopleHere } from "../state/peopleHere";
import { announce } from "../state/announce";
import { followNote, placeOf, type Person } from "../state/peopleHereLogic";
import { activeLabel, toast } from "../state/store";
import { awayWithStatus, myStatus, statusClock, statusFailed, statusForm, statusOf } from "../state/teamStatus";
import { statusWords } from "../state/teamStatusLogic";
import { openAsk } from "../state/whoToAskStore";
import { canGoAway, openAway } from "../state/coverStore";
import { canHand, openHand } from "../state/handWorkStore";
import { focusFrontView, focusOrigin, returnFocus } from "./focusReturn";
import { MyStatus } from "./MyStatus";
import "./inbox.css";
import "./peopleHere.css";

const STACK_MAX = 4;
const WIDTH = 380;

/** The button's words with nobody online: who said something before they left, or what the person's own status is. */
function quietLabel(): string {
  const away = awayWithStatus.value, mine = myStatus.value;
  if (away.length) return `Nobody else is online. ${away.length} away: ${away.slice(0, 3).map((a) => `${a.name}, ${statusWords(a.status, statusClock.value)}`).join("; ")}`;
  return mine ? `Nobody else is online. Your status is ${statusWords(mine, statusClock.value)}` : "";
}

/** The faces, as the button that opens the list. With nobody online it is one quiet icon while there is a status to see, else nothing is drawn. */
export function PresenceStack() {
  const btn = useRef<HTMLButtonElement>(null);
  const people = peopleHere.value;
  const open = peopleOpen.value;
  if (!inboxTeam.value) return null;
  const shown = people.slice(0, STACK_MAX);
  const extra = people.length - shown.length;
  const label = presenceLabel(people) || quietLabel();
  return (
    <>
      {label && (
        <button ref={btn} type="button" class="tb-presence nodrag" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => { peopleOpen.value = !open; }}>
          {shown.map((p) => <span class="tb-presence-av" key={p.id} aria-hidden="true"><Avatar name={p.name} size={20} /></span>)}
          {extra > 0 && <span class="tb-presence-more" aria-hidden="true">+{extra}</span>}
          {!shown.length && <span class="tb-presence-quiet"><Icon name="users" size={16} /></span>}
        </button>
      )}
      {open && <PeoplePopover anchor={() => btn.current} />}
      <FollowPill />
    </>
  );
}

/** Under a theme frame there is no top bar: "Who is here" (command bar) opens the list at the window's top right, and following says how to stop. */
export function FramePeopleHere() {
  useEffect(() => { wirePeopleHere(); wireJoinMe(); }, []);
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
  const close = () => { peopleOpen.value = false; statusForm.value = false; queueMicrotask(() => returnFocus(opener ?? anchor())); };
  return <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="Who is here" modal onClose={close}><PeopleList onClose={close} /></Popover>;
}

const STEP: Record<string, number> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 };

function PeopleList({ onClose }: { onClose: () => void }) {
  const people = peopleHere.value;
  const followed = following.value?.id;
  const where = activeLabel.value;
  // Choosing whom to ask turns each row's buttons into one, "Ask", until Done.
  const [picking, setPicking] = useState(false);
  const item = picking ? joinItem.value : null;
  const free = new Set(canAsk.value.map((p) => p.id));
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const away = picking ? [] : awayWithStatus.value;
  useScrollEdges(body, people.length + away.length);
  useKeepFocus(list); // someone who leaves while their row has the keyboard hands it to the next one

  const go = (p: Person) => {
    const theirs = asksToMe.peek().get(p.id);
    if (item || (!theirs && !p.item)) return;
    peopleOpen.value = false;
    if (theirs) { acceptAsk(theirs); return; }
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
    // Letters and arrows belong to the field a status is written in.
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.target as HTMLElement).closest(".people-me")) return;
    const els = rows();
    const i = els.findIndex((el) => el.contains(document.activeElement));
    const step = STEP[e.key];
    const to = step ? (i < 0 ? (step > 0 ? 0 : els.length - 1) : i + step) : e.key === "Home" ? 0 : e.key === "End" ? els.length - 1 : null;
    if (to !== null) { e.preventDefault(); els[Math.max(0, Math.min(els.length - 1, to))]?.focus(); return; }
    const p = e.key === "Enter" && els[i] === e.target ? people.find((x) => x.id === els[i]?.dataset.peopleRow) : undefined;
    if (p) { e.preventDefault(); go(p); }
  };

  // The first row takes focus once, so the keyboard lands in the list; with nobody there, the panel's own control does. Opened to say
  // how one is, the field has it already.
  useEffect(() => { if (!statusForm.peek()) (rows()[0] ?? list.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }); }, []);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the rows inside; the dialog around it is the Popover's
    <div class="inbox people" onKeyDown={onKeyDown} ref={list}>
      <header class="inbox-head">
        <h2 class="people-h">Here now</h2>
        <span class="muted inbox-org" title={where.project ?? where.workspace}>{where.project ?? where.workspace}</span>
      </header>
      {!picking && <MyStatus onClose={onClose} />}
      <div class="inbox-body mini-scroll-fade" ref={body}>
        {!people.length ? <Empty icon="users" title="Nobody else is here now" sub="When a teammate opens Mini in this workspace, you see here what they have open." /> : (
          <ul class="inbox-list">
            {people.map((p) => {
              const theirs = item ? undefined : asksToMe.value.get(p.id);
              const note = askedNote(p, askedPeople.value.get(p.id), joinClock.value) || (followersHere.value.some((f) => f.id === p.id) ? "Following you" : "");
              const place = theirs ? `Asks you to join them in ${theirs.item.title}` : placeOf(p);
              const goes = theirs?.item ?? p.item;
              const says = statusOf(p.id), status = says ? statusWords(says, statusClock.value) : "";
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a row is the list's own key, above
                <li key={p.id} class="inbox-row people-row" data-people-row={p.id} tabIndex={-1} aria-label={`${p.name}. ${note ? `${note}. ` : ""}${status ? `${status}. ` : ""}${place}.`} aria-keyshortcuts={!item && goes ? "Enter" : undefined}
                  onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) go(p); }}>
                  <span class="inbox-lead" aria-hidden="true"><Avatar name={p.name} size={28} /></span>
                  <div class="inbox-text">
                    <div class="people-name" title={p.name}>{p.name}</div>
                    {status && <div class="people-status" title={status}>{status}</div>}
                    {(!status || note || theirs || p.app) && <div class="people-place" title={place}>{note && <span class="people-note">{note} · </span>}{place}</div>}
                  </div>
                  {item ? (
                    <div class="inbox-actions">{free.has(p.id) && <Button size="sm" label={`Ask ${p.name} to join you in ${item.title}`} onClick={() => ask([p.id])}>Ask</Button>}</div>
                  ) : (
                    <div class="inbox-actions">
                      {goes && <Button size="sm" label={`Go to ${goes.title}`} title={`Go to ${goes.title}`} onClick={() => go(p)}>Go there</Button>}
                      {theirs ? <Button size="sm" kind="ghost" label={`Tell ${p.name} not now`} onClick={() => declineAsk(theirs)}>Not now</Button>
                        : (p.app || followed === p.id) && <Button size="sm" kind="ghost" label={followed === p.id ? `Stop following ${p.name}` : `Follow ${p.name}`} title={followed === p.id ? "Stop going where they go" : "Go where they go. They see that you follow."} onClick={() => toggleFollow(p)}>{followed === p.id ? "Stop" : "Follow"}</Button>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {away.length > 0 && (
          <>
            <h3 class="inbox-group" id="people-away">Away</h3>
            <ul class="inbox-list" aria-labelledby="people-away">
              {away.map((a) => {
                const status = statusWords(a.status, statusClock.value);
                return (
                  <li key={a.id} class="inbox-row people-row people-away" data-people-row={a.id} tabIndex={-1} aria-label={`${a.name}. Away. ${status}.`}>
                    <span class="inbox-lead" aria-hidden="true"><Avatar name={a.name} size={28} /></span>
                    <div class="inbox-text">
                      <div class="people-name" title={a.name}>{a.name}</div>
                      <div class="people-status" title={status}>{status}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {statusFailed.value && !picking && <p class="people-old">Mini cannot read what your team says of themselves right now.</p>}
      </div>
      <AskBar picking={picking} onPick={setPicking} />
      {!picking && activeTeamScope.value?.self && <div class="people-who"><Button size="sm" kind="ghost" icon="chat" title="Who in your team looks after what" onClick={() => { onClose(); openAsk(); }}>Who to ask…</Button>{canHand.value && <Button size="sm" kind="ghost" title="Give what you do here to a teammate" onClick={() => { onClose(); openHand(); }}>Hand over your work…</Button>}{canGoAway.value && <Button size="sm" kind="ghost" title="Say until when, and who covers for you" onClick={() => { onClose(); openAway(); }}>Going away…</Button>}</div>}
      <div class="people-foot">
        <span aria-hidden="true">Show teammates what I have open</span>
        <Toggle label="Show teammates what I have open" on={showOpen.value !== false} onChange={setShowOpen} />
      </div>
    </div>
  );
}

/** Ask, and say so to a screen reader; the rows show it. */
function ask(ids: string[]): void {
  const asked = askToJoin(ids);
  if (asked.length) announce(`You asked ${whom(asked)}.`, { key: "join-me" });
}

/** Under the list while a shared item is in front: one button, which turns the rows into whom to ask. Nothing without an item or anyone to ask. */
function AskBar({ picking, onPick }: { picking: boolean; onPick: (on: boolean) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const item = joinItem.value, free = canAsk.value;
  // The button that was pressed is gone: the keyboard goes to what took its place.
  const was = useRef(picking);
  useEffect(() => { if (was.current !== picking) { was.current = picking; bar.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); } }, [picking]);
  if (!item || (!picking && !free.length)) return null;
  if (!picking) {
    return (
      <div class="people-ask" ref={bar}>
        <Button size="sm" kind="ghost" icon="users" title={`Ask teammates to look at ${item.title} with you. They will see that you have it open.`} onClick={() => onPick(true)}>Ask to join you</Button>
      </div>
    );
  }
  return (
    <div class="people-ask" ref={bar}>
      <p id="people-ask-why">{free.length ? `Choose who to ask to join you in ${item.title}.` : "Everyone here is asked or already there."}{askShowsMore.value && " They will see that you have it open."}</p>
      <div class="people-ask-do">
        {canAskAll.value && <Button size="sm" describedBy="people-ask-why" onClick={() => ask(free.map((p) => p.id))}>Ask everyone</Button>}
        <Button size="sm" kind="ghost" describedBy="people-ask-why" onClick={() => onPick(false)}>Done</Button>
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
