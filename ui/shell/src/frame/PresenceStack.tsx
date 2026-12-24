// The faces of the teammates who are here, in the top bar, as the button that opens "Here now" (PeopleHere.tsx, loaded with the first
// press), and the pill that says whom this window follows. State is in state/peopleHere.ts and state/teamStatus.ts.
import { useEffect, useRef } from "preact/hooks";
import { Avatar, Icon } from "@mini/kit";
import { inboxTeam } from "../state/inbox";
import { presenceLabel } from "../state/inboxLogic";
import { wireJoinMe } from "../state/joinMe";
import { wireItemWord } from "../state/itemWord";
import { followedPerson, following, peopleHere, peopleOpen, stopFollowing, wirePeopleHere } from "../state/peopleHere";
import { followNote } from "../state/peopleHereLogic";
import { toast } from "../state/store";
import { alone } from "../state/teamSize";
import { awayWithStatus, myStatus, statusClock } from "../state/teamStatus";
import { statusWords } from "../state/teamStatusLogic";
import { lazyComponent } from "./lazy";
import "./inbox.css";
import "./peopleHere.css";

const STACK_MAX = 4;
/** Asked for as the pointer or the keyboard comes to the faces, so the press that follows does not wait. */
export const loadPeopleList = () => import("./PeopleHere").then((m) => m.PeoplePopover);
const PeoplePopover = lazyComponent(loadPeopleList);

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
  if (!inboxTeam.value || alone.value) return null;
  const shown = people.slice(0, STACK_MAX);
  const extra = people.length - shown.length;
  const label = presenceLabel(people) || quietLabel();
  return (
    <>
      {label && (
        <button ref={btn} type="button" class="tb-presence nodrag" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onPointerEnter={() => void loadPeopleList()} onFocus={() => void loadPeopleList()} onClick={() => { peopleOpen.value = !open; }}>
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

/** What has to run for the team to be seen and heard, with a top bar or without one. */
export function wireTeamHere(): void { wirePeopleHere(); wireJoinMe(); wireItemWord(); }

/** Under a theme frame there is no top bar: "Here now" (command bar) opens the list at the window's top right, and following says how to stop. */
export function FramePeopleHere() {
  useEffect(wireTeamHere, []);
  const f = following.value;
  const id = f?.id;
  useEffect(() => { if (f) toast(`Following ${f.name}`, { icon: "users", action: "Stop", onAction: () => { if (following.peek()?.id === id) stopFollowing(); } }); }, [id]);
  return peopleOpen.value && inboxTeam.value && !alone.value ? <PeoplePopover anchor={() => null} /> : null;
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
