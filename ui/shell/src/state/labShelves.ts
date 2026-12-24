// The names inside a long group in Settings › Labs: Canvas has 37 labs, so its open group is split into a few parts a person
// can look through. Words for the screen, so plain ones. A lab not named here still shows, last in its group under "More", and a
// group with no entry here is one list. Give a group shelves when it passes fifteen labs. docs/design/labs-page.md.
import { AGENT_APP, BUILDER_APP, CANVAS_APP, CREATIVE_APP, FILES_APP, NOTES_APP, type Lab, type LabId } from "./labs";

type Shelf = readonly [name: string, labs: readonly LabId[]];

export const LAB_SHELVES: Readonly<Record<string, readonly Shelf[]>> = {
  [AGENT_APP]: [
    ["Safety and memory", ["stain", "customs", "leash", "agentids", "notebook", "replay"]],
    ["Chatting", ["shades", "zoom", "genui", "comparesources", "stream"]],
    ["Watching it work", ["porthole", "crew", "helperstory", "liveboard", "planactual", "awayrecap"]],
    ["Time and cost", ["timesplit", "costsplit", "spendpace"]],
    ["Working by itself", ["wakelater", "nightcrew", "worktreeseed"]],
  ],
  [BUILDER_APP]: [
    ["Starting an app", ["setuptalk", "sentenceapp", "rapid", "fanout", "togetherbuilder", "appsends", "appopens", "appsources", "apprealpreview"]],
    ["Making a change", ["nocode", "pointat", "words", "look", "askabout", "lineup", "ideas", "pourbuilder"]],
    ["Seeing what changed", ["watchwork", "plansteps", "wherechanged", "compare", "allsizes", "firstlook"]],
    ["Versions and keeping track", ["versions", "another", "otherways", "carryapp", "apppics", "appnotes", "trailbuilder"]],
  ],
  [CANVAS_APP]: [
    ["Drawing and arranging", ["sprout", "ports", "gaps", "measure", "turn", "borrow", "tidyup", "review", "lantern", "droplet", "pour", "listnotes", "boardthings"]],
    ["Diagrams", ["diagram", "flow", "loops"]],
    ["Frames and finding your way", ["tallies", "framehop", "focusframe", "peek", "boardfind", "speakernotes", "outandback", "boardtime", "trailcanvas"]],
    ["People on a board", ["rollcall", "edgemarks", "follow", "spotlight", "mapfaces", "cursorchat", "laser", "cheer", "dotvote", "boardtimer", "doorway"]],
    ["The Agent and bots", ["annotate", "tagbots", "outsideboards"]],
  ],
  [CREATIVE_APP]: [
    ["Cards", ["stacks", "pins", "reactions", "lightup", "pourcreative"]],
    ["Running a session", ["round", "invite", "helper", "liveahead", "elsewhere", "take", "marks"]],
    ["Catching up", ["catchmeup", "catchup", "trailcreative"]],
    ["From cards to an app", ["together", "fanoutcreative"]],
    ["Small and touch screens", ["holdmove", "thumbreach", "lanelife"]],
    ["A livelier board", ["play", "occasions", "doorwaycreative"]],
  ],
  [FILES_APP]: [
    ["Looking at files", ["filepreviews", "filetables", "morekinds", "filetree", "zipfiles"]],
    ["Finding things out", ["filefinder", "askfolder", "filespace", "comparefiles", "filesgit"]],
    ["Keeping order", ["pickseveral", "filenames", "clearcopies", "foldercheckpoint", "copyacross"]],
    ["Pictures", ["editpicture", "picturesready", "cleanpapers"]],
    ["With other people", ["foldernote", "sharedfiles"]],
  ],
  [NOTES_APP]: [
    ["Writing", ["quickinsert", "noteformat", "notetables", "notepictures", "notetemplates"]],
    ["Long notes", ["outline", "noteparts", "findnote", "printnote"]],
    ["Every day", ["todaynote", "teamnote", "todos", "followup"]],
    ["Finding and sorting", ["asknotes", "relatednotes", "noteconnections", "picknotes", "tidytags"]],
  ],
};

/** A group's labs in its named parts, in the group's own order inside each; one part with no name when the group is not split. */
export function labShelves(place: string, labs: readonly Lab[]): { name: string | null; labs: readonly Lab[] }[] {
  const shelves = LAB_SHELVES[place];
  if (!shelves) return [{ name: null, labs }];
  const named = new Set(shelves.flatMap(([, ids]) => ids));
  return [
    ...shelves.map(([name, ids]) => ({ name, labs: labs.filter((l) => ids.includes(l.id)) })),
    { name: "More", labs: labs.filter((l) => !named.has(l.id)) },
  ].filter((s) => s.labs.length);
}
