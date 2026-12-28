// Starting a place with a set, in the command bar: the dialog at any time (Home offers it only while the place is empty), and for a
// day the way back. commands.ts lists these with the other rows and hands names starting `starter.` to `runStarterCommand`.
import { abouts, openTeam, teamScope } from "../state/aboutStore";
import { canDoWords, openCanDo } from "../state/canDoStore";
import { canGetReady, openComing } from "../state/comingStore";
import { canGoAway, openAway } from "../state/coverStore";
import { openHelp } from "../state/firstDayStore";
import { openSteps } from "../state/firstStepsStore";
import { openGoals, shownGoals } from "../state/goalsStore";
import { openRules } from "../state/teamRulesOpen";
import { canHand, openHand } from "../state/handWorkStore";
import { canInvite, openInvite } from "../state/inviteStore";
import { activeTeamScope } from "../state/itemDiscussions";
import { appById, focused, paletteOpen } from "../state/store";
import { explained } from "../state/teamWords";
import { alone, sharedPlace } from "../state/teamSize";
import { addTeamApps, appsMissing } from "../state/teamAppsStore";
import { openWords, teamWords, wordsScope } from "../state/teamWordsStore";
import { topicWords } from "../state/whoToAsk";
import { openWhoSees } from "../state/whoCanSeeStore";
import { askAbout, asks, openAsk } from "../state/whoToAskStore";
import { canKeepSet, canStart, openShape, openStarters, openStory, placeName, placeWord, undoStarter, undoable } from "../state/starters";
import { guestsScope, openGuests } from "../state/guestsStore";
import { canKick, openKick } from "../state/kickOffStore";
import { formsScope, openForms } from "../state/madeFormsOpen";
import { canAskAbout, openAppAsks } from "../state/appAsksOpen";
import { hasTour, showAround, TOUR_LABEL } from "../state/appTour";
import { openPolls, shownPolls } from "../state/pollsStore";
import { openLooks, shownLooks } from "../state/lookBackStore";
import { newRecap, openWeek } from "../state/weekRecapStore";
import { canWrap, openWrap } from "../state/wrapUpStore";
import { openWhatsNew, whatsNew } from "../state/whatsNew";
import { shareable } from "./discussionCommands";

export const STARTER_PREFIX = "starter.";
const TAKE_OUT = "starter.takeOut", ASK = "starter.ask:", WORD = "starter.word:", MATE = "starter.mate:";
type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };

/** Who sees what is in front: the shared item there, else the place itself. */
function seeFront(): void {
  const v = shareable(focused.peek()?.id);
  if (v) openWhoSees(v.scope, { item: v.title }); else openWhoSees();
}

/** Always a command, so a person can give it a key of their own in Settings. */
export const STARTER_COMMANDS: Record<string, () => void> = { startWithSet: () => { paletteOpen.value = false; openStarters(); }, saveAsSet: () => { paletteOpen.value = false; openShape(); }, getReady: () => { paletteOpen.value = false; openComing(); }, teamApps: () => { paletteOpen.value = false; void addTeamApps(); }, kickOff: () => { paletteOpen.value = false; openKick(); }, wrapUp: () => { paletteOpen.value = false; openWrap(); }, handWork: () => { paletteOpen.value = false; openHand(); }, goAway: () => { paletteOpen.value = false; openAway(); }, getStarted: () => { paletteOpen.value = false; openHelp(); }, readStory: () => { paletteOpen.value = false; openStory(); }, firstSteps: () => { paletteOpen.value = false; openSteps(); }, whoToAsk: () => { paletteOpen.value = false; openAsk(); }, whoCanSee: () => { paletteOpen.value = false; seeFront(); }, guestAccess: () => { paletteOpen.value = false; openGuests(); }, teamWords: () => { paletteOpen.value = false; openWords(); }, meetTeam: () => { paletteOpen.value = false; openTeam(); }, goals: () => { paletteOpen.value = false; openGoals(); }, teamRules: () => { paletteOpen.value = false; openRules(); }, introduceMe: () => { paletteOpen.value = false; openTeam({ write: true }); } };
STARTER_COMMANDS.invitePeople = () => { paletteOpen.value = false; openInvite(); };
STARTER_COMMANDS.weekRecap = () => { paletteOpen.value = false; openWeek(); };
STARTER_COMMANDS.requestForms = () => { paletteOpen.value = false; openForms(); };
STARTER_COMMANDS.polls = () => { paletteOpen.value = false; openPolls(); };
STARTER_COMMANDS.appAsks = () => { paletteOpen.value = false; const id = focused.peek()?.appId; if (id) openAppAsks(id); };
STARTER_COMMANDS.appTour = () => { paletteOpen.value = false; const id = focused.peek()?.appId; if (id) showAround(id); };
STARTER_COMMANDS.lookBack = () => { paletteOpen.value = false; openLooks(); };
STARTER_COMMANDS.canDo = () => { paletteOpen.value = false; openCanDo(); };
// The offer after an update is a message that goes by itself: until the note is put away, it can still be opened from here.
STARTER_COMMANDS.whatsNew = () => { paletteOpen.value = false; openWhatsNew(); };
export const STARTER_PALETTE_COMMANDS: Row[] = [{
  name: "appAsks", title: "Report a problem or ask for a change in this app…", sub: "It goes to whoever made the app in front. See what was asked already, too",
  keywords: ["report", "problem", "bug", "wrong", "broken", "fix", "change", "suggest", "suggestion", "feedback", "request", "ask", "app", "maker", "idea"], icon: "chat", available: () => canAskAbout(appById.value.get(focused.value?.appId ?? "")),
}, {
  name: "appTour", title: TOUR_LABEL, sub: "A short tour of the app in front, with what you can use in it",
  keywords: ["show me around", "tour", "guide", "help", "learn", "how", "first", "new", "start", "teach", "explain", "again", "app"], icon: "map", available: () => hasTour(appById.value.get(focused.value?.appId ?? "")),
}, {
  name: "invitePeople", title: "Invite people…", sub: "Bring teammates into this workspace. You get an invite for each to send them",
  keywords: ["invite", "add", "people", "person", "teammate", "member", "team", "join", "share", "workspace", "email", "bring"], icon: "users", available: () => canInvite.value,
}, {
  name: "canDo", get title() { return canDoWords.value.title; }, get sub() { return canDoWords.value.sub; },
  keywords: ["what can my team do", "what can we do", "what can i do", "guest", "viewer", "view only", "team", "help", "guide", "how", "together", "collaborate", "collaboration", "features", "learn", "start", "new"], icon: "users", available: () => sharedPlace.value != null,
}, {
  name: "whatsNew", title: "What’s new in Mini…", sub: "What the last update brought, for your team and in your apps",
  keywords: ["what's new", "whats new", "what is new", "new", "update", "updated", "changes", "release", "version", "news"], icon: "download", available: () => whatsNew.value != null,
}, {
  name: "startWithSet", title: "Start with a set…", sub: "The first items for this workspace or project",
  keywords: ["start", "set", "starter", "template", "project", "launch", "weekly", "begin", "first", "new"], icon: "plus", available: () => canStart.value,
}, {
  name: "saveAsSet", title: "Save this as a set…", sub: "Keep the shape of this workspace or project for the next one",
  keywords: ["save", "set", "template", "reuse", "copy", "project", "shape", "next", "again", "duplicate"], icon: "bookmark", available: () => canKeepSet.value,
}, {
  name: "getStarted", title: "Get a teammate started…", sub: "A first task, a time to say hello and a few words",
  keywords: ["welcome", "teammate", "joined", "onboard", "first", "day", "hello", "task", "new", "person"], icon: "users", available: () => canStart.value && !alone.value,
}, {
  name: "getReady", title: "Get ready for someone who is coming…", sub: "Keep a first task and a few words for a person who has not joined yet",
  keywords: ["invite", "invited", "welcome", "onboard", "first", "day", "before", "ready", "prepare", "new", "hire", "join", "coming"], icon: "users", available: () => canGetReady.value,
}, {
  name: "firstSteps", title: "First steps for everyone new…", sub: "The short list a new teammate finds on Home here, and how far each one is",
  keywords: ["onboard", "onboarding", "first", "steps", "checklist", "new", "teammate", "joined", "welcome", "guide", "day"], icon: "check", available: () => activeTeamScope.value?.self != null,
}, {
  name: "whoToAsk", title: "Who to ask…", sub: "Who in your team looks after what here, and a message to them",
  keywords: ["who", "ask", "help", "expert", "contact", "owner", "responsible", "question", "team", "looks after", "person"], icon: "users", available: () => sharedPlace.value?.self != null,
}, {
  name: "whoCanSee", title: "Who can see this…", sub: "Everyone who can see what is shared here, and who of them can change it",
  keywords: ["who", "see", "access", "permission", "permissions", "guest", "guests", "viewer", "private", "shared", "visible", "edit", "read only", "sharing", "allowed", "ask for access"], icon: "eye", available: () => sharedPlace.value != null,
}, {
  name: "guestAccess", title: "What guests can see…", sub: "Every guest of your organisation, the places each one can open, and a way to end it",
  keywords: ["guest", "guests", "external", "outside", "client", "contractor", "access", "remove", "end", "revoke", "permission", "who"], icon: "users", available: () => guestsScope.value != null,
}, {
  name: "meetTeam", title: "Meet your team…", sub: "What everybody does, how to reach them, and their usual hours in your time",
  keywords: ["meet", "team", "people", "who", "about", "teammates", "colleagues", "contact", "hours", "time zone", "reach", "profile", "new"], icon: "users", available: () => teamScope.value?.self != null && !alone.value,
}, {
  name: "introduceMe", title: "Introduce yourself…", sub: "A few words about you, for everyone in this workspace",
  keywords: ["introduce", "about", "me", "myself", "profile", "bio", "hours", "reach", "working hours", "time zone", "hello"], icon: "user", available: () => teamScope.value?.self != null && teamScope.value.capabilities.canWrite,
}, {
  name: "teamApps", title: "Add the apps your team uses", sub: "What teammates share here opens in them, and they are not on this computer yet",
  keywords: ["apps", "app", "team", "install", "add", "get", "missing", "onboard", "new", "library", "download"], icon: "download", available: () => appsMissing.value.length > 0,
}, {
  name: "teamWords", title: "Words we use…", sub: "What the short names and abbreviations of your team mean, and a way to ask",
  keywords: ["words", "glossary", "dictionary", "abbreviation", "acronym", "jargon", "term", "meaning", "mean", "means", "what", "define", "stands for", "new"], icon: "book", available: () => wordsScope.value?.self != null,
}, {
  name: "goals", title: "Goals…", sub: "What this workspace or project is working toward, and how far each one is",
  keywords: ["goal", "goals", "objective", "target", "aim", "plan", "priority", "progress", "toward", "okr", "quarter"], icon: "flag", available: () => activeTeamScope.value?.self != null && (!alone.value || shownGoals.value !== null),
}, {
  name: "requestForms", title: "Request forms…", sub: "Ask a team for something, also in an app you do not have, and see how it goes",
  keywords: ["request", "requests", "form", "forms", "ask", "ask for", "submit", "intake", "ticket", "my requests", "your requests", "app", "status"], icon: "hand", available: () => formsScope()?.self != null && !alone.value,
}, {
  name: "polls", title: "Polls…", sub: "A quick question for everyone here, and what they pick",
  keywords: ["poll", "polls", "vote", "survey", "ask", "everyone", "everybody", "question", "choose", "pick", "decide", "opinion", "answer"], icon: "chat", available: () => activeTeamScope.value?.self != null && (!alone.value || shownPolls.value !== null),
}, {
  name: "lookBack", title: "Look back…", sub: "What went well, what did not, and what to change next time",
  keywords: ["look back", "retro", "retrospective", "review", "lessons", "learned", "postmortem", "went well", "improve", "feedback", "change", "how it went"], icon: "history", available: () => activeTeamScope.value?.self != null && (!alone.value || shownLooks.value !== null),
}, {
  name: "teamRules", title: "Team rules…", sub: "What Mini does by itself when a task is finished, added or handed on",
  keywords: ["rule", "rules", "automation", "automate", "automatic", "automatically", "workflow", "trigger", "when", "then", "routine", "itself", "zap"], icon: "zap", available: () => activeTeamScope.value?.self != null && !alone.value,
}, {
  name: "weekRecap", title: "How the week went…", sub: "What was finished, decided and is still open, to read or to share",
  keywords: ["week", "weekly", "recap", "summary", "review", "retro", "finished", "decided", "decisions", "open", "report", "digest", "last week"], icon: "cal", available: () => activeTeamScope.value?.self != null && (!alone.value || newRecap.value !== null),
}, {
  name: "handWork", title: "Hand over your work…", sub: "Give your tasks, discussions and topics here to a teammate, with a note",
  keywords: ["hand", "over", "handover", "leave", "leaving", "holiday", "away", "give", "reassign", "pass", "tasks", "cover", "offboard"], icon: "users", available: () => canHand.value && !alone.value,
}, {
  name: "goAway", title: "Going away…", sub: "Say until when, who covers for you, and what they should know",
  keywords: ["away", "holiday", "vacation", "leave", "out", "cover", "covers", "absence", "off", "back", "status", "time off"], icon: "cal", available: () => canGoAway.value && !alone.value,
}, {
  name: "kickOff", title: "Kick off this project…", sub: "Say what it is for and by when, and find a first time for everyone to meet",
  keywords: ["kick", "off", "kickoff", "start", "begin", "project", "launch", "goal", "purpose", "description", "due", "date", "meeting", "first", "new"], icon: "flag", available: () => canKick.value,
}, {
  name: "wrapUp", title: "Wrap up this project…", sub: "Say how it went, move what is still open, and mark it completed",
  keywords: ["finish", "finished", "complete", "completed", "close", "end", "done", "wrap", "project", "archive", "retro", "reopen", "open again"], icon: "flag", available: () => canWrap.value,
}, {
  name: "readStory", title: "Read the story so far…", sub: "What was finished, written and held here, week by week, and what is next",
  keywords: ["story", "history", "catch up", "past", "progress", "summary", "timeline", "weeks", "what happened", "milestones", "project"], icon: "history", available: () => activeTeamScope.value?.self != null,
}];
export function starterPaletteCommands(): Row[] {
  const scope = activeTeamScope.value;
  if (!scope) return [];
  // Each thing somebody else can be asked about is a row of its own, found by its words.
  return [...asks.value.filter((t) => t.who.id !== scope.self?.id).map((t): Row => ({ name: `${ASK}${t.id}`, title: `Ask ${t.who.name} about ${t.topic}`, sub: t.note ?? `Who to ask in ${placeName(scope)}`, keywords: ["ask", "who", "help", ...topicWords(t)], icon: "users", available: () => true })),
    // Each word the team has explained: what it means is read in the row itself.
    ...explained(teamWords.value ?? []).map((w): Row => ({ name: `${WORD}${w.id}`, title: w.word, sub: (w.means ?? "").replace(/\s+/g, " "), keywords: [], icon: "book", available: () => true })),
    // Each teammate who wrote a few words about themselves: by their name, and by what they do.
    ...(abouts.value ?? []).filter((a) => a.who !== scope.self?.id).map((a): Row => ({ name: `${MATE}${a.who}`, title: `About ${a.name}`, sub: a.does ?? "How to reach them, and their usual hours", keywords: ["about", "who", "people", "teammate", ...a.name.toLowerCase().split(/\s+/)], icon: "user", available: () => true })),
    ...(undoable.value ? [{ name: TAKE_OUT, title: "Take out the first items", sub: `What you added to the ${placeWord(scope)} ${placeName(scope)}, except what someone has worked on`, keywords: ["undo", "remove", "starter", "set", "take out"], icon: "undo", available: () => !!undoable.value }] : [])];
}
/** Run a `starter.` row. True when it did something. */
export function runStarterCommand(name: string): boolean {
  const made = undoable.peek(), scope = activeTeamScope.peek();
  if (name.startsWith(ASK) && scope) { paletteOpen.value = false; void askAbout(name.slice(ASK.length)); return true; }
  if (name.startsWith(WORD)) { const w = teamWords.peek()?.find((x) => x.id === name.slice(WORD.length)); paletteOpen.value = false; openWords(undefined, { find: w?.word ?? "" }); return true; }
  if (name.startsWith(MATE)) { paletteOpen.value = false; openTeam({ who: name.slice(MATE.length) }); return true; }
  if (name !== TAKE_OUT || !made || !scope) return false;
  paletteOpen.value = false;
  void undoStarter(scope, made);
  return true;
}
