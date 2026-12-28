// What a team can do in Mini, in one short list (docs/design/project-starters.md, "What your team can do"). It is a way in and
// nothing else: each line names an everyday job and opens what does it. A line shows only where it works for this person now, and
// nobody is offered the list while they are alone. Somebody who may only look gets a list of their own: what they can open and read,
// what is theirs to write all the same, and nothing that the Portal would refuse.
import { computed, signal } from "@preact/signals";
import type { IconName } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { notes as NOTES } from "@mini/types/appIds";
import { discussable } from "../frame/discussionCommands";
import { openTeam, teamScope } from "./aboutStore";
import { canGoAway, openAway } from "./coverStore";
import { openGoals } from "./goalsStore";
import { openRules } from "./teamRulesOpen";
import { openPolls } from "./pollsStore";
import { activeTeamScope, openDiscussion, openDiscussionList } from "./itemDiscussions";
import { labSetId } from "./labSets";
import { openPeopleHere } from "./peopleHere";
import { appById, focused, openCore, paletteOpen, paletteSeed } from "./store";
import { openActivity } from "./teamActivity";
import { sharedPlace } from "./teamSize";
import { openShelf } from "./teamShelf";
import { mayRun } from "./teamWrites";
import { openWhoSees } from "./whoCanSeeStore";
import { openAsk } from "./whoToAskStore";

export interface Job { id: string; /** What somebody wants to do, as they would say it. */ title: string; sub: string; icon: IconName; open: () => void }
export interface JobGroup { title: string; jobs: Job[] }

/** The place the list is about; null when it is closed. */
export const canDoSheet = signal<CollabScope | null>(null);
export const closeCanDo = (): void => { canDoSheet.value = null; };
export function openCanDo(scope = sharedPlace.peek()): void { if (scope) canDoSheet.value = scope; }

/** Whether the person may only look at this place, as a viewer or a guest: the list is then about them, not about their team. */
export const looksOnly = (scope: CollabScope | null): boolean => scope?.capabilities.canWrite === false;
/** What the list is called wherever it is offered. */
export const canDoWords = computed(() => (looksOnly(sharedPlace.value) ? { title: "What you can do here…", sub: "What you can open, read and keep for yourself, and how to ask for more" }
  : { title: "What your team can do here…", sub: "The everyday things a team does in Mini, each one press away" }));

/** The command bar with the first word of a note in it: what is typed after it becomes a note of the person's own. */
function startNote(): void { paletteSeed.value = "new note "; paletteOpen.value = true; }

/** The jobs that work here, in the order a week goes. */
export const teamJobs = computed<JobGroup[]>(() => {
  const scope = sharedPlace.value;
  if (!scope) return [];
  const front = discussable(focused.value?.id), self = !!scope.self, look = looksOnly(scope), writes = mayRun({ id: "platform.team.message.send.v1" });
  const talk: Job = front ? { id: "talk", title: look ? `Read what is said about “${front.title}”` : `Talk about “${front.title}”`, sub: look ? "Its comments open beside it" : "Its comments open beside it. Type @ and a name to tell somebody", icon: "chat", open: () => openDiscussion(front) }
    : { id: "talk", title: "Find what your team talks about", sub: "Every item with comments, open questions and decisions", icon: "chat", open: openDiscussionList };
  const here: Job = { id: "here", title: "See who is here now", sub: "Go to what a teammate has open, or follow along", icon: "users", open: openPeopleHere };
  const keep: Job = { id: "keep", title: "Open what your team works from", sub: "The team shelf holds the things your team keeps for each other", icon: "bookmark", open: () => openShelf(scope) };
  const changed: Job = { id: "changed", title: "See what changed", sub: "What your teammates did here, in every app", icon: "history", open: () => openActivity(scope) };
  const goals = self && { id: "goals", title: "See what you are working toward", sub: "The goals here, how far each one is, and how the week went", icon: "flag" as const, open: () => openGoals(scope) };
  const know: { title: string; jobs: (Job | false)[] } = { title: "Know your team", jobs: [
    look && here,
    teamScope.value?.self != null && { id: "meet", title: "Meet your team", sub: writes ? "What everybody does, and how to reach them" : "What everybody does, and when they are usually here", icon: "user", open: () => openTeam() },
    self && { id: "ask", title: "Find out who to ask", sub: "Who looks after what here", icon: "info", open: () => openAsk(scope) },
    { id: "see", title: "Check who can see this", sub: "Everyone who can see what is shared here, and who can change it", icon: "eye", open: () => openWhoSees(scope) },
  ] };
  const groups: { title: string; jobs: (Job | false)[] }[] = look ? [
    { title: "Open and read", jobs: [
      talk, changed, goals, keep,
      self && { id: "poll", title: "See what everyone was asked", sub: "The polls here, and what your team picked", icon: "chat", open: () => openPolls(scope) },
      self && { id: "rules", title: "See what happens here by itself", sub: "The team rules, and what they did lately", icon: "zap", open: () => openRules(scope) },
    ] },
    // Theirs, whatever their role here: the note is their own, and a message goes through the organisation.
    { title: "Write", jobs: [
      appById.value.has(NOTES) && { id: "note", title: "Write a note for yourself", sub: "Only you see it, also while you are here", icon: "note", open: startNote },
      self && writes && { id: "message", title: "Write to a teammate", sub: "Pick somebody, and your message goes to their inbox", icon: "send", open: () => openTeam() },
    ] },
    know,
  ] : [
    { title: "Work together", jobs: [
      talk, here, keep,
      self && { id: "rules", title: "Let the next step happen by itself", sub: "Team rules: when a task is finished, tell somebody or add the next one", icon: "zap", open: () => openRules(scope) },
      self && { id: "poll", title: "Ask everyone a question", sub: "A poll on Home that takes one press to answer", icon: "chat", open: () => openPolls(scope) },
    ] },
    { title: "Keep up", jobs: [
      changed, goals,
      canGoAway.value && { id: "away", title: "Say you are going away", sub: "Until when, and who covers for you", icon: "cal", open: openAway },
    ] },
    know,
  ];
  return groups.map((g) => ({ title: g.title, jobs: g.jobs.filter((j): j is Job => !!j) })).filter((g) => g.jobs.length > 0);
});

/** Settings › Labs, at the switches that belong to a team. */
export function openTeamLabs(): void { openCore("settings", "labs", { row: labSetId("team"), rowAt: Date.now() }); }

/** The list is about the place in front: a move to another one puts it away. */
export const canDoHere = computed(() => { const s = canDoSheet.value; return s && s.key === activeTeamScope.value?.key ? s : null; });
