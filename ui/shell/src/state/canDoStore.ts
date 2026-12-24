// What a team can do in Mini, in one short list (docs/design/project-starters.md, "What your team can do"). It is a way in and
// nothing else: each line names an everyday job and opens what does it. A line shows only where it works for this person now, and
// nobody is offered the list while they are alone.
import { computed, signal } from "@preact/signals";
import type { IconName } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { discussable } from "../frame/discussionCommands";
import { openTeam, teamScope } from "./aboutStore";
import { canGoAway, openAway } from "./coverStore";
import { openGoals } from "./goalsStore";
import { openRules } from "./teamRulesOpen";
import { openPolls } from "./pollsStore";
import { activeTeamScope, openDiscussion, openDiscussionList } from "./itemDiscussions";
import { labSetId } from "./labSets";
import { openPeopleHere } from "./peopleHere";
import { focused, openCore } from "./store";
import { openActivity } from "./teamActivity";
import { sharedPlace } from "./teamSize";
import { openShelf } from "./teamShelf";
import { openWhoSees } from "./whoCanSeeStore";
import { openAsk } from "./whoToAskStore";

export interface Job { id: string; /** What somebody wants to do, as they would say it. */ title: string; sub: string; icon: IconName; open: () => void }
export interface JobGroup { title: string; jobs: Job[] }

/** The place the list is about; null when it is closed. */
export const canDoSheet = signal<CollabScope | null>(null);
export const closeCanDo = (): void => { canDoSheet.value = null; };
export function openCanDo(scope = sharedPlace.peek()): void { if (scope) canDoSheet.value = scope; }

/** The jobs that work here, in the order a week goes. Somebody who may only look is told what they can read, not what they could write. */
export const teamJobs = computed<JobGroup[]>(() => {
  const scope = sharedPlace.value;
  if (!scope) return [];
  const front = discussable(focused.value?.id), self = !!scope.self, may = scope.capabilities.canWrite;
  const groups: { title: string; jobs: (Job | false)[] }[] = [
    { title: "Work together", jobs: [
      front ? { id: "talk", title: `Talk about “${front.title}”`, sub: may ? "Its comments open beside it. Type @ and a name to tell somebody" : "Its comments open beside it, to read", icon: "chat", open: () => openDiscussion(front) }
        : { id: "talk", title: "Find what your team talks about", sub: "Every item with comments, open questions and decisions", icon: "chat", open: openDiscussionList },
      { id: "here", title: "See who is here now", sub: "Go to what a teammate has open, or follow along", icon: "users", open: openPeopleHere },
      { id: "keep", title: "Open what your team works from", sub: "The team shelf holds the things your team keeps for each other", icon: "bookmark", open: () => openShelf(scope) },
      self && { id: "rules", title: may ? "Let the next step happen by itself" : "See what happens here by itself", sub: may ? "Team rules: when a task is finished, tell somebody or add the next one" : "The team rules, and what they did lately", icon: "zap", open: () => openRules(scope) },
      self && { id: "poll", title: may ? "Ask everyone a question" : "See what everyone was asked", sub: may ? "A poll on Home that takes one press to answer" : "The polls here, and what your team picked", icon: "chat", open: () => openPolls(scope) },
    ] },
    { title: "Keep up", jobs: [
      { id: "changed", title: "See what changed", sub: "What your teammates did here, in every app", icon: "history", open: () => openActivity(scope) },
      self && { id: "goals", title: "See what you are working toward", sub: "The goals here, how far each one is, and how the week went", icon: "flag", open: () => openGoals(scope) },
      canGoAway.value && { id: "away", title: "Say you are going away", sub: "Until when, and who covers for you", icon: "cal", open: openAway },
    ] },
    { title: "Know your team", jobs: [
      teamScope.value?.self != null && { id: "meet", title: "Meet your team", sub: "What everybody does, and how to reach them", icon: "user", open: () => openTeam() },
      self && { id: "ask", title: "Find out who to ask", sub: "Who looks after what here", icon: "info", open: () => openAsk(scope) },
      { id: "see", title: "Check who can see this", sub: "Everyone who can see what is shared here, and who can change it", icon: "eye", open: () => openWhoSees(scope) },
    ] },
  ];
  return groups.map((g) => ({ title: g.title, jobs: g.jobs.filter((j): j is Job => !!j) })).filter((g) => g.jobs.length > 0);
});

/** Settings › Labs, at the switches that belong to a team. */
export function openTeamLabs(): void { openCore("settings", "labs", { row: labSetId("team"), rowAt: Date.now() }); }

/** The list is about the place in front: a move to another one puts it away. */
export const canDoHere = computed(() => { const s = canDoSheet.value; return s && s.key === activeTeamScope.value?.key ? s : null; });
