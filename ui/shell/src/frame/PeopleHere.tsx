// "Here now": the list that the faces in the top bar open (PresenceStack.tsx). Who has what open, go there, follow, ask them to come
// here, what they say of themselves, also those who are away, and behind More the team's lists. Loaded when first opened. State is in
// state/peopleHere.ts, state/joinMe.ts and state/teamStatus.ts, the rules in peopleHereLogic.ts, joinMeLogic.ts and teamStatusLogic.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Empty, Popover, Toggle, useKeepFocus, useScrollEdges } from "@mini/kit";
import { activeTeamScope, openDiscussionList } from "../state/itemDiscussions";
import { acceptAsk, askShowsMore, askToJoin, askedPeople, asksToMe, canAsk, canAskAll, declineAsk, joinClock, joinItem } from "../state/joinMe";
import { askedNote, whom } from "../state/joinMeLogic";
import { follow, followersHere, following, goToPerson, peopleHere, peopleOpen, setShowOpen, showOpen, stopFollowing } from "../state/peopleHere";
import { announce } from "../state/announce";
import { placeOf, type Person } from "../state/peopleHereLogic";
import { activeLabel } from "../state/store";
import { openProjectPage, projectHere } from "../state/projectPage";
import { openActivity } from "../state/teamActivity";
import { openShelf } from "../state/teamShelf";
import { awayWithStatus, beforeGo, statusClock, statusFailed, statusForm, statusOf } from "../state/teamStatus";
import { statusWords } from "../state/teamStatusLogic";
import { theirTime } from "../state/teamZone";
import { openTeam } from "../state/aboutStore";
import { openWhoSees } from "../state/whoCanSeeStore";
import { openAsk } from "../state/whoToAskStore";
import { looksOnly, openCanDo } from "../state/canDoStore";
import { canGoAway, openAway } from "../state/coverStore";
import { openGoals } from "../state/goalsStore";
import { openRules } from "../state/teamRulesOpen";
import { canHand, openHand } from "../state/handWorkStore";
import { focusFrontView, focusOrigin, returnFocus } from "./focusReturn";
import { MyStatus } from "./MyStatus";
import "./inbox.css";
import "./peopleHere.css";

const WIDTH = 380;

/** The list. `anchor`: the faces, when they are drawn. */
export function PeoplePopover({ anchor }: { anchor: () => HTMLElement | null }) {
  // Opened by the button or the command bar: remember who had focus, and place the list under the faces.
  const [opener] = useState(() => { const b = anchor(); return b && b.offsetParent !== null ? b : focusOrigin(); });
  const [at] = useState(() => {
    const r = anchor()?.getBoundingClientRect();
    return { x: Math.max(8, Math.min(r ? r.right - WIDTH : Infinity, window.innerWidth - WIDTH - 8)), y: r ? r.bottom + 6 : 48 };
  });
  const close = () => { peopleOpen.value = false; statusForm.value = false; beforeGo.value = null; queueMicrotask(() => returnFocus(opener ?? anchor())); };
  return <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="Here now" modal onClose={close}><PeopleList onClose={close} /></Popover>;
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
    <div class="inbox people" data-going={(!picking && beforeGo.value?.up) || undefined} onKeyDown={onKeyDown} ref={list}>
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
              const says = statusOf(p.id), status = says ? statusWords(says, statusClock.value) : "", there = theirTime(p.id)?.time;
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a row is the list's own key, above
                <li key={p.id} class="inbox-row people-row" data-people-row={p.id} tabIndex={-1} aria-label={`${p.name}. ${there ? `${there} there. ` : ""}${note ? `${note}. ` : ""}${status ? `${status}. ` : ""}${place}.`} aria-keyshortcuts={!item && goes ? "Enter" : undefined}
                  onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) go(p); }}>
                  <span class="inbox-lead" aria-hidden="true"><Avatar name={p.name} size={28} /></span>
                  <div class="inbox-text">
                    <Name name={p.name} there={there} />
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
                const status = statusWords(a.status, statusClock.value), there = theirTime(a.id)?.time;
                return (
                  <li key={a.id} class="inbox-row people-row people-away" data-people-row={a.id} tabIndex={-1} aria-label={`${a.name}. ${there ? `${there} there. ` : ""}Away. ${status}.`}>
                    <span class="inbox-lead" aria-hidden="true"><Avatar name={a.name} size={28} /></span>
                    <div class="inbox-text">
                      <Name name={a.name} there={there} />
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
      {!picking && <TeamMore onClose={onClose} />}
      <div class="people-foot">
        <span aria-hidden="true">Show teammates what I have open</span>
        <Toggle label="Show teammates what I have open" on={showOpen.value !== false} onChange={setShowOpen} />
      </div>
    </div>
  );
}

/** Somebody's name, and what time it is for them where that is another than here. */
const Name = ({ name, there }: { name: string; there: string | undefined }) => (
  <div class="people-name-row"><div class="people-name" title={name}>{name}</div>{there && <span class="people-there">{there} there</span>}</div>
);

/**
 * The rest of what a team has, behind one word: its lists, and the dialogs about who does what. The rows open in the panel,
 * because a menu would close it (kit popup.ts: one at a time). Each is in the command bar too.
 */
function TeamMore({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), rows = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { if (open) { rows.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); rows.current?.scrollIntoView({ block: "nearest" }); } }, [open]);
  const scope = activeTeamScope.value, project = projectHere.value;
  if (!scope) return null;
  const go = (then: () => void) => () => { onClose(); then(); };
  // Escape in the rows folds them, and the panel stays (`data-own-escape`).
  const onKeyDown = (e: KeyboardEvent) => { if (open && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); } };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape belongs to the buttons inside
    <div class="people-who" ref={box} data-own-escape={open ? "" : undefined} onKeyDown={onKeyDown}>
      <Button size="sm" kind="ghost" icon="more" expanded={open} label="More for your team" onClick={() => setOpen(!open)}>More</Button>
      {open && (
        <fieldset class="people-more" aria-label="More for your team" ref={rows}>
          <Button size="sm" kind="ghost" icon="chat" onClick={go(openDiscussionList)}>Discussions</Button>
          {/* A project's page has what changed and what the team works from, so it stands in for those two there. */}
          {project ? <Button size="sm" kind="ghost" icon="flag" title={`Everything about ${project.name} in one place`} onClick={go(openProjectPage)}>Project page</Button>
            : <><Button size="sm" kind="ghost" icon="history" onClick={go(() => openActivity())}>What changed</Button>
              <Button size="sm" kind="ghost" icon="bookmark" onClick={go(() => openShelf())}>Team shelf</Button></>}
          {scope.self && <Button size="sm" kind="ghost" icon="flag" title="What you are working toward together, and how far it is" onClick={go(() => openGoals())}>Goals…</Button>}
          {scope.self && <Button size="sm" kind="ghost" icon="zap" title="What Mini does by itself when somebody finishes, adds or hands on a task" onClick={go(() => openRules())}>Team rules…</Button>}
          {scope.self && <Button size="sm" kind="ghost" icon="user" title="What everybody does, and how to reach them" onClick={go(() => openTeam())}>Meet your team…</Button>}
          {scope.self && <Button size="sm" kind="ghost" icon="users" title="Who in your team looks after what" onClick={go(() => openAsk())}>Who to ask…</Button>}
          <Button size="sm" kind="ghost" icon="eye" title="Who can see and change what is shared here" onClick={go(() => openWhoSees())}>Who can see this…</Button>
          {canHand.value && <Button size="sm" kind="ghost" icon="users" title="Give what you do here to a teammate" onClick={go(() => openHand())}>Hand over your work…</Button>}
          {canGoAway.value && <Button size="sm" kind="ghost" icon="cal" title="Say until when, and who covers for you" onClick={go(openAway)}>Going away…</Button>}
          <Button size="sm" kind="ghost" icon="info" title={looksOnly(scope) ? "What you can open, read and keep for yourself" : "The everyday things a team does in Mini"} onClick={go(() => openCanDo(scope))}>{looksOnly(scope) ? "What you can do…" : "What your team can do…"}</Button>
        </fieldset>
      )}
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
