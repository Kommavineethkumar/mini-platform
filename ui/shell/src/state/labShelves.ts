// The names inside a long group in Settings › Labs: Canvas has 37 labs, so its open group is split into a few parts a person
// can look through. Words for the screen, so plain ones. A lab not named here still shows, last in its group under "More", and a
// group with no entry here is one list. Give a group shelves when it passes fifteen labs. docs/design/labs-page.md.
import { AGENT_APP, BROWSER_APP, BUILDER_APP, CANVAS_APP, CREATIVE_APP, EDITOR_APP, FILES_APP, NOTES_APP, READER_APP, SCHEDULE_APP, TEAMBOARD_APP, TERMINAL_APP, type Lab, type LabId } from "./labs";

type Shelf = readonly [name: string, labs: readonly LabId[]];

export const LAB_SHELVES: Readonly<Record<string, readonly Shelf[]>> = {
  [AGENT_APP]: [
    ["Safety and memory", ["stain", "customs", "leash", "agentids", "notebook", "replay"]],
    ["Chatting", ["shades", "zoom", "genui", "livedraw", "comparesources", "livecards", "stream"]],
    ["Watching it work", ["porthole", "crew", "helperstory", "liveboard", "planactual", "awayrecap"]],
    ["Time and cost", ["timesplit", "costsplit", "spendpace"]],
    ["Working by itself", ["wakelater", "nightcrew", "worktreeseed"]],
  ],
  [BUILDER_APP]: [
    ["Starting an app", ["setuptalk", "sentenceapp", "rapid", "fanout", "togetherbuilder", "appsends", "appopens", "appsources", "apprealpreview", "makeapp", "boardkits"]],
    ["Making a change", ["nocode", "pointat", "words", "look", "askabout", "lineup", "ideas", "pourbuilder"]],
    ["Seeing what changed", ["watchwork", "plansteps", "wherechanged", "compare", "firstlook"]],
    ["Versions and keeping track", ["versions", "another", "otherways", "carryapp", "apppics", "appnotes", "trailbuilder"]],
  ],
  [CANVAS_APP]: [
    ["Drawing and arranging", ["sprout", "ports", "measure", "turn", "borrow", "tidyup", "review", "lantern", "droplet", "pour", "listnotes", "boardthings", "boardpages"]],
    ["Diagrams", ["diagram", "flow", "loops"]],
    ["Frames and finding your way", ["tallies", "framehop", "focusframe", "peek", "speakernotes", "outandback", "boardtime", "trailcanvas"]],
    ["People on a board", ["rollcall", "edgemarks", "follow", "spotlight", "mapfaces", "cursorchat", "laser", "cheer", "dotvote", "boardtimer", "doorway"]],
    ["The Agent and bots", ["annotate", "tagbots", "outsideboards", "boardtalk"]],
  ],
  [CREATIVE_APP]: [
    ["Cards", ["stacks", "pins", "reactions", "lightup", "pourcreative", "draw", "mediacards", "cardlinks", "boardmap", "tactile", "actionitems", "park"]],
    ["Running a session", ["round", "invite", "helper", "liveahead", "elsewhere", "take", "marks", "hostplan", "followhost", "givefloor", "present", "calmroom", "heard", "templates"]],
    ["Starting and joining", ["welcome", "lobby", "livedoor", "livenotify", "teamspace", "overdays", "asks"]],
    ["Doing it together", ["pointers", "sorttogether", "undotogether", "steady", "huddle", "breakout", "reveal", "namesoff"]],
    ["Choosing together", ["coins", "agree", "decide"]],
    ["Catching up", ["catchmeup", "catchup", "trailcreative", "activity", "voice", "rewind", "wrapupcreative", "hostnotes", "livewindow"]],
    ["From cards to an app", ["together", "fanoutcreative", "buildalong", "launchcard", "remix"]],
    ["Finding your way", ["creativecommands", "creativefind", "tipscreative"]],
    ["Small and touch screens", ["holdmove", "thumbreach", "lanelife"]],
    ["A livelier board", ["play", "occasions", "doorwaycreative", "faces", "creativeprofile", "sessionlooks", "stickers", "kudos", "warmups", "games", "creativesound", "crmotion"]],
  ],
  [FILES_APP]: [
    ["Looking at files", ["filestart", "fileviews", "filepreviews", "filetables", "morekinds", "filetree", "zipfiles"]],
    ["Finding things out", ["quicklook", "filefinder", "askfolder", "filespace", "fileovertime", "comparefiles", "filesgit", "newhere", "filestory", "filestable"]],
    ["Keeping order", ["pickseveral", "filerules", "filenames", "clearcopies", "foldercheckpoint", "fileflags", "filecollections", "filehistory", "foldersetup", "copyacross"]],
    ["Pictures", ["editpicture", "picturesready", "cleanpapers", "lookphotos"]],
    ["PDFs", ["pdfpages", "smallpdf"]],
    ["With other apps", ["filedrag", "filemake"]],
    ["With other people", ["foldernote", "sharedfiles"]],
  ],
  [NOTES_APP]: [
    ["Writing", ["quickinsert", "noteformat", "notetables", "notepictures", "notetemplates", "livemarks", "reword", "tableask", "notelook", "circleit", "baton"]],
    ["Long notes", ["outline", "noteparts", "findnote", "printnote"]],
    ["Every day", ["todaynote", "teamnote", "todos", "followup", "bringback", "gothrough"]],
    ["Finding and sorting", ["asknotes", "readingtable", "relatednotes", "noteconnections", "picknotes", "tidytags", "keptlists", "notecards", "movewords"]],
    ["With other people", ["notecomments", "notereads", "todowho"]],
    ["Notes in other places", ["surface", "livewindownotes"]],
  ],
  [SCHEDULE_APP]: [
    ["Finding time", ["findtime", "sharefree", "everyonesday", "workhours", "holdfocus"]],
    ["Around a meeting", ["getready", "bring", "during", "afterwards"]],
    ["What meetings decided", ["nextSteps", "catchUp", "findSaid", "earliertimes"]],
    ["Tasks and dates from other apps", ["fittasks", "notetodos", "eventtasks", "appdates", "datetime", "datedone", "otherschedules"]],
    ["Your day and week", ["river", "dayload", "weekwent", "secondclock"]],
    ["Making events", ["typeevent", "endearly", "repeatweek"]],
  ],
  [BROWSER_APP]: [
    ["Reading", ["typeset", "translate", "comparepages", "pagelinks", "pagewords", "videonotes"]],
    ["Quieter pages", ["cookienotices", "darkpages", "hideparts", "askwhere"]],
    ["Doing things on a page", ["filldetails", "typedkept", "pageguide", "pageoffers"]],
    ["Tabs and sound", ["sametab", "openlinks", "player", "enginesites"]],
    ["With the Agent", ["hands", "designpick", "practice"]],
    ["For people who make websites", ["pagechecks", "xray"]],
  ],
  [READER_APP]: [
    ["Reading a long PDF", ["pagebeside", "chaptertime", "readto", "readaloud", "phonepresent"]],
    ["Understanding it", ["keyfacts", "termsexplained", "pdfreferences", "pdfchanges"]],
    ["Studying", ["study", "studyreview", "learnwords", "pdfechoes"]],
    ["Tables and pictures", ["copytable", "tablemath", "cutout"]],
    ["Forms", ["formblanks", "fillsign", "coverpdf"]],
    ["From a PDF to another app", ["passon", "papertag", "keepdates"]],
    ["Reviews and your team", ["pdfreviewmarks", "reviewthrough", "teammarks"]],
  ],
  [EDITOR_APP]: [
    ["Finding your way in a file", ["parts", "findnames", "codeguides", "twofiles", "codeleftoff"]],
    ["Changing text", ["replacefiles", "filelines", "bothviews", "fileproblems"]],
    ["Tables, logs and data", ["grid", "jsonview", "logview", "database"]],
    ["Running it", ["runandfix", "runerrors", "seevalue"]],
    ["Changes and commits", ["filechanges", "gitchanges", "commitfiles", "branchwork"]],
    ["Your code and your other work", ["taskcode", "codetodos", "codenotes", "codemap", "linestory"]],
    ["With your team", ["linecomments", "edittogether"]],
  ],
  [TEAMBOARD_APP]: [
    ["Making tasks", ["taskline", "tasksfromlist", "inboxbrief", "herealready", "comesround"]],
    ["Planning your work", ["plantoday", "weekboard", "taskseverywhere", "dueahead"]],
    ["Keeping the board in order", ["severaltasks", "columnroom", "quietcards", "sinceyou"]],
    ["With your team", ["walkboard", "whohasroom", "walkcheckin"]],
  ],
  [TERMINAL_APP]: [
    ["Typing commands", ["copilot", "termsay", "termdrop", "scripts", "runtime"]],
    ["When a command ends", ["afterfail", "afterpull", "openerrors", "repeatrun", "termcard"]],
    ["Finding your place", ["cmdlist", "stickycmd", "outputfilter", "coversecrets"]],
    ["Projects and notes", ["localsite", "termsetups", "sessionnote", "notesteps"]],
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
