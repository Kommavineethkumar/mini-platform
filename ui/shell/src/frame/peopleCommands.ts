// "Here now" from the command bar (state/peopleHere.ts): the list itself, and for each teammate with something open that opens here
// too, "Go to …" and "Follow …"; with a shared item in front, "Ask … to join you" (state/joinMe.ts); and "Set your status" and
// "Clear your status" (state/teamStatus.ts). Spread into frame/commands.ts, which hands names starting `people.` to `runPeopleCommand`.
import { inboxTeam } from "../state/inbox";
import { askShowsMore, askToJoin, canAsk, canAskAll, joinItem } from "../state/joinMe";
import { whom } from "../state/joinMeLogic";
import { follow, following, goToPerson, openPeopleHere, peopleHere, stopFollowing } from "../state/peopleHere";
import { placeOf } from "../state/peopleHereLogic";
import { paletteOpen, toast } from "../state/store";
import { alone } from "../state/teamSize";
import { canSay, clearStatus, myStatus, statusForm, statusHint } from "../state/teamStatus";
import { oddHourHint } from "../state/teamZone";

export const PEOPLE_PREFIX = "people.";
const GO = "people.go:", FOLLOW = "people.follow:", STOP = "people.stopFollowing", ASK = "people.ask:", ASK_ALL = "people.askEveryone";
/** Rows for at most this many teammates; the list holds everyone. */
const MAX = 12;

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };

export const PEOPLE_COMMANDS: Record<string, () => void> = {
  // With nobody to list, nothing is drawn: left open, it would come up by itself once somebody is there.
  openPeopleHere: () => { paletteOpen.value = false; if (inboxTeam.peek() && !alone.peek()) openPeopleHere(); },
  setStatus: () => { paletteOpen.value = false; if (!canSay.peek() || alone.peek()) return; statusForm.value = true; openPeopleHere(); },
  clearStatus: () => {
    paletteOpen.value = false;
    if (canSay.peek() && myStatus.peek()) void clearStatus().then((why) => { toast(why ? `Your status is not cleared. ${why}` : "Your status is cleared", { icon: why ? "warn" : "check" }); });
  },
};
export const PEOPLE_PALETTE_COMMANDS: Row[] = [
  { name: "openPeopleHere", title: "Here now", sub: "Teammates online now, and what they have open", keywords: ["who", "here", "people", "team", "teammates", "online", "presence", "follow"], icon: "users", available: () => inboxTeam.value !== null && !alone.value },
  { name: "setStatus", title: "Set your status", sub: "Tell your team in a few words how things are with you", keywords: ["status", "away", "out", "busy", "meeting", "back", "holiday", "say", "team", "people"], icon: "user", available: () => canSay.value && !alone.value },
  { name: "clearStatus", title: "Clear your status", sub: "Your team no longer sees it", keywords: ["status", "clear", "remove", "back", "away"], icon: "user", available: () => canSay.value && !!myStatus.value },
];

const words = (name: string) => ["people", "teammate", "team", ...name.toLowerCase().split(/\s+/)];

/** Asking teammates to the shared item in front: none without one, or with nobody to ask. */
function askRows(): Row[] {
  const item = joinItem.value;
  if (!item) return [];
  const sub = askShowsMore.value ? "They will see that you have it open" : "They can come with one press";
  const keys = ["ask", "join", "invite", "look", "together", "bring"];
  return [
    ...(canAskAll.value ? [{ name: ASK_ALL, title: "Ask everyone here to join you", sub: `In ${item.title}. ${sub}`, keywords: [...keys, "everyone", "all", "team", "people"], icon: "users", available: () => canAskAll.value }] : []),
    ...canAsk.value.slice(0, MAX).map((p) => ({ name: `${ASK}${p.id}`, title: `Ask ${p.name} to join you in ${item.title}`, sub: statusHint(undefined, p) || [oddHourHint(undefined, [p]), sub].filter(Boolean).join(" "), keywords: [...keys, ...words(p.name)], icon: "user", available: () => canAsk.value.some((x) => x.id === p.id) })),
  ];
}

/** The rows of the moment: none without a teammate at something that opens here, or one to ask to what is open here. */
export function peoplePaletteCommands(): Row[] {
  const f = following.value;
  const there = peopleHere.value.filter((p) => p.item).slice(0, MAX);
  return [
    ...(f ? [{ name: STOP, title: `Stop following ${f.name}`, sub: "Stay where you are", keywords: ["follow", "stop", ...words(f.name)], icon: "users", available: () => following.value !== null }] : []),
    ...there.flatMap((p) => {
      const available = () => peopleHere.value.some((x) => x.id === p.id && x.item);
      return [
        { name: `${GO}${p.id}`, title: `Go to ${p.name}`, sub: placeOf(p), keywords: ["go", "open", "join", ...words(p.name)], icon: "user", available },
        ...(f?.id === p.id ? [] : [{ name: `${FOLLOW}${p.id}`, title: `Follow ${p.name}`, sub: "Go where they go, until you move by yourself", keywords: ["follow", "watch", ...words(p.name)], icon: "users", available }]),
      ];
    }),
    ...askRows(),
  ];
}

function runAsk(name: string): boolean {
  const asked = askToJoin(name === ASK_ALL ? canAsk.peek().map((p) => p.id) : [name.slice(ASK.length)]);
  if (!asked.length) return false;
  paletteOpen.value = false;
  toast(`You asked ${whom(asked)} to join you.`, { icon: "users", private: true });
  return true;
}

/** Run a `people.` row. False when that teammate has left, what they had open is no longer there, or they were asked a moment ago. */
export function runPeopleCommand(name: string): boolean {
  if (name === STOP) {
    if (!following.peek()) return false;
    paletteOpen.value = false;
    stopFollowing();
    return true;
  }
  if (name === ASK_ALL || name.startsWith(ASK)) return runAsk(name);
  const going = name.startsWith(GO);
  const id = going ? name.slice(GO.length) : name.startsWith(FOLLOW) ? name.slice(FOLLOW.length) : "";
  const p = id ? peopleHere.peek().find((x) => x.id === id) : undefined;
  if (!p?.item) return false;
  paletteOpen.value = false;
  if (going) return goToPerson(p);
  follow(p);
  return true;
}
