// Labs: new ideas from the Mini design hub that are built but off until the person turns them on (Settings › Labs).
// Each lab has one switch. Shell-side labs are core settings (`labs.<id>`); a lab that lives inside an app (the Agent,
// the Browser) is that app's own manifest setting, so the app can read it without asking the shell. A switch is off
// by default unless its lab is marked `defaultOn` (fully working, nothing waiting on the host, and it never lets the
// Agent do more without asking); a missing or malformed value reads as that default, and the person can always turn
// it off in Settings › Labs.
import { labsKnown, labKin, labPoint, labPaper, labCustoms, labTouch, labBar, labPremended, labRecall, labSeams, labGravity, labTide, labTideSnooze, labCopyCall, labHyper, labCairn, labJournal, labPair, labTalkpoint, labReceipt, labMise, labMoving, labTape, labWipe, labLeash, labBackdrop, labA11yPreview, labSeasons, labGlance, labGlide, labTideLine, labAgentIds, labReel, labQuiet, labZoomOut, labRim, labRehearse, labFifteen, labIntentTile, labKind, labCables, labNextThing, labDoor, labDashWrite, labMaterials, labFocusDim, labLanes, labDeskHour, labSayIt, labGrow, labRecdo, labSurface, labFork, labPointLive, labTabletRooms, labSayLand, labBarAnswers, labChromeOnDemand, labRemoteHand, labCircleIt, labBaton, labDeskTab, labCommons, labPointerTail, labCueSheet, labDrift, labAttention, labIslandControls, labRunCard, labStreet, labPhoneShell, labLibBlocked, labAddonPerf, labEngineSites, labClosedTabs, labSiteCards, labLibRollBack, labTypedFields, labMolt, labUnfold, labProjects, labTilt, labFledge, labTabCards, labSitesWait, labWidgetGlance } from "./labSignals";
import { formatShortcut, isApplePlatform, keyClick, keyWord, platformKind, dockName } from "@mini/kit";
import { api } from "../api/client";
import type { LabGuestApp, LabPart } from "./labPlaces";
import { hyperKeys, osOf } from "./shortcutsModel";
import { appById, appInventoryRefresh, boot, eventTaps, isAuxiliaryWindow, readSetting } from "./store";

export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "edittogether" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "bring";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "plannednext" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "comparefiles" | "foldernote" | "tidyfolder" | "filetree" | "sharedfiles" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "comparefiles" | "foldernote" | "tidyfolder" | "filetree" | "sharedfiles" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "saidanddone" | "nexttotasks" | "dayparts" | "notetodos";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "fittasks";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "weekboard" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "comparefiles" | "foldernote" | "tidyfolder" | "filetree" | "sharedfiles" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "plandayhours";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagechecks" | "pagemarkup" | "pageguide" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "sessionnote" | "scripts" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "comparesources" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "jsonview" | "logview" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "runerrors" | "codeleftoff" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "siteswait" | "plannednext" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "noteconnections" | "followup" | "notetables" | "asknotes" | "notetemplates" | "notepictures" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "editpicture" | "morekinds" | "filefinder" | "picturesready" | "zipfiles" | "cleanpapers" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "filesgit" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "player" | "translate" | "comparepages" | "plannednext" | "saidanddone" | "nexttotasks" | "dayparts" | "notetodos" | "newsshort" | "plandayhours" | "fittasks" | "widgetglance" | "repeatweek" | "weekwent";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "plannednext" | "focusgoal" | "saidanddone" | "nexttotasks" | "fittasks" | "plantoday" | "plandayhours" | "pdfreviewmarks" | "teammarks" | "pageguide" | "scripts" | "jsonview" | "logview" | "runerrors" | "codeleftoff" | "siteswait" | "noteconnections" | "asknotes" | "notetemplates" | "picturesready" | "zipfiles" | "cleanpapers" | "filesgit" | "player" | "translate" | "comparepages" | "newsshort" | "pagechecks" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "editpicture" | "morekinds" | "filefinder" | "widgetglance" | "repeatweek" | "weekwent";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "pagewatch" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagechecks" | "pagemarkup" | "pageguide" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "sessionnote" | "scripts" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "comparesources" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "jsonview" | "logview" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "runerrors" | "codeleftoff" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "siteswait" | "plannednext" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "noteconnections" | "followup" | "notetables" | "asknotes" | "notetemplates" | "notepictures" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "editpicture" | "morekinds" | "filefinder" | "picturesready" | "zipfiles" | "cleanpapers" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "filesgit" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "player" | "translate" | "comparepages" | "plannednext" | "saidanddone" | "nexttotasks" | "dayparts" | "notetodos" | "newsshort" | "plandayhours" | "fittasks" | "widgetglance" | "repeatweek" | "weekwent";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "pagewatch" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "sessionnote" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "comparesources" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "plannednext" | "focusgoal" | "saidanddone" | "nexttotasks" | "fittasks" | "plantoday" | "plandayhours" | "pdfreviewmarks" | "teammarks" | "pageguide" | "scripts" | "repeatrun" | "jsonview" | "logview" | "runerrors" | "codeleftoff" | "siteswait" | "noteconnections" | "asknotes" | "notetemplates" | "picturesready" | "zipfiles" | "cleanpapers" | "filesgit" | "player" | "translate" | "comparepages" | "newsshort" | "pagechecks" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "editpicture" | "morekinds" | "filefinder" | "widgetglance" | "repeatweek" | "weekwent";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "pagewatch" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "sessionnote" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "comparesources" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "plannednext" | "focusgoal" | "saidanddone" | "nexttotasks" | "fittasks" | "plantoday" | "plandayhours" | "pdfreviewmarks" | "teammarks" | "pageguide" | "scripts" | "repeatrun" | "jsonview" | "logview" | "runerrors" | "codeleftoff" | "siteswait" | "noteconnections" | "asknotes" | "notetemplates" | "picturesready" | "zipfiles" | "cleanpapers" | "filesgit" | "player" | "translate" | "comparepages" | "newsshort" | "pagechecks" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "editpicture" | "morekinds" | "filefinder" | "widgetglance" | "repeatweek" | "weekwent" | "printnote" | "teamnote" | "foldercheckpoint";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "comparefiles" | "foldernote" | "tidyfolder" | "filetree" | "sharedfiles" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "plandayhours" | "fillhours";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "scripts" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "runerrors" | "codeleftoff" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "plannednext" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "noteconnections" | "followup" | "notetables" | "asknotes" | "notetemplates" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "filesgit" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "player" | "translate" | "comparepages" | "plannednext" | "saidanddone" | "nexttotasks" | "dayparts" | "notetodos" | "newsshort" | "plandayhours" | "fittasks";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagechecks" | "pagemarkup" | "pageguide" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "scripts" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "jsonview" | "logview" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "runerrors" | "codeleftoff" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "siteswait" | "plannednext" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "noteconnections" | "followup" | "notetables" | "asknotes" | "notetemplates" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "picturesready" | "zipfiles" | "cleanpapers" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "filesgit" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "player" | "translate" | "comparepages" | "plannednext" | "saidanddone" | "nexttotasks" | "dayparts" | "notetodos" | "newsshort" | "plandayhours" | "fittasks" | "widgetglance" | "repeatweek" | "weekwent";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagechecks" | "pagemarkup" | "pageguide" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "scripts" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "jsonview" | "logview" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "runerrors" | "codeleftoff" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "siteswait" | "plannednext" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "noteconnections" | "followup" | "notetables" | "asknotes" | "notetemplates" | "notepictures" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "editpicture" | "morekinds" | "filefinder" | "picturesready" | "zipfiles" | "cleanpapers" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "filesgit" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "player" | "translate" | "comparepages" | "plannednext" | "saidanddone" | "nexttotasks" | "dayparts" | "notetodos" | "newsshort" | "plandayhours" | "fittasks" | "widgetglance" | "repeatweek" | "weekwent";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "plannednext" | "focusgoal" | "saidanddone" | "nexttotasks" | "fittasks" | "plantoday" | "plandayhours" | "pdfreviewmarks" | "teammarks" | "pageguide" | "scripts" | "jsonview" | "logview" | "runerrors" | "codeleftoff" | "siteswait" | "noteconnections" | "asknotes" | "notetemplates" | "picturesready" | "zipfiles" | "cleanpapers" | "filesgit" | "player" | "translate" | "comparepages" | "newsshort" | "pagechecks" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "editpicture" | "morekinds" | "filefinder" | "widgetglance" | "repeatweek" | "weekwent";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "pagewatch" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagechecks" | "pagemarkup" | "pageguide" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "sessionnote" | "scripts" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "comparesources" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "jsonview" | "logview" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "runerrors" | "codeleftoff" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "siteswait" | "plannednext" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "noteconnections" | "followup" | "notetables" | "asknotes" | "notetemplates" | "notepictures" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "editpicture" | "morekinds" | "filefinder" | "picturesready" | "zipfiles" | "cleanpapers" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "filesgit" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "player" | "translate" | "comparepages" | "plannednext" | "saidanddone" | "nexttotasks" | "dayparts" | "notetodos" | "newsshort" | "plandayhours" | "fittasks" | "widgetglance" | "repeatweek" | "weekwent";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "recipeshere" | "pagewatch" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagemarkup" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "sessionnote" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "comparesources" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "followup" | "notetables" | "notepictures" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "plannednext" | "focusgoal" | "saidanddone" | "nexttotasks" | "fittasks" | "plantoday" | "plandayhours" | "pdfreviewmarks" | "teammarks" | "pageguide" | "scripts" | "repeatrun" | "jsonview" | "logview" | "runerrors" | "codeleftoff" | "siteswait" | "noteconnections" | "asknotes" | "notetemplates" | "picturesready" | "zipfiles" | "cleanpapers" | "filesgit" | "player" | "translate" | "comparepages" | "newsshort" | "pagechecks" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "editpicture" | "morekinds" | "filefinder" | "widgetglance" | "repeatweek" | "weekwent" | "printnote" | "teamnote" | "foldercheckpoint";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagechecks" | "pagemarkup" | "pageguide" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "sessionnote" | "scripts" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "comparesources" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "jsonview" | "logview" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "runerrors" | "codeleftoff" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "siteswait" | "plannednext" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "noteconnections" | "followup" | "notetables" | "asknotes" | "notetemplates" | "notepictures" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "editpicture" | "morekinds" | "filefinder" | "picturesready" | "zipfiles" | "cleanpapers" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "filesgit" | "linecomments" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "dayparts" | "notetodos" | "player" | "translate" | "comparepages" | "saidanddone" | "nexttotasks" | "newsshort" | "plandayhours" | "fittasks" | "widgetglance" | "repeatweek" | "weekwent" | "pagewatch" | "focusgoal" | "repeatrun" | "printnote" | "teamnote" | "foldercheckpoint" | "recipeshere";
export type LabId = "stain" | "hands" | "kin" | "point" | "paper" | "customs" | "touch" | "bar" | "premended" | "lookagain" | "recall" | "seams" | "gravity" | "askwhere" | "replay" | "tide" | "tidesnooze" | "copycall" | "hyper" | "cairn" | "journal" | "pair" | "stream" | "gathered" | "talkpoint" | "receipt" | "mise" | "moving" | "tape" | "shades" | "tagbots" | "crew" | "helperstory" | "annotate" | "wipe" | "review" | "diagram" | "boardtalk" | "flow" | "lantern" | "ports" | "loops" | "tallies" | "gaps" | "sprout" | "turn" | "borrow" | "cursorchat" | "laser" | "edgemarks" | "follow" | "spotlight" | "rollcall" | "framehop" | "mapfaces" | "cheer" | "peek" | "boardtimer" | "measure" | "focusframe" | "dotvote" | "tidyup" | "boardfind" | "listnotes" | "speakernotes" | "porthole" | "leash" | "desktop" | "backdrop" | "setuptalk" | "a11ypreview" | "downloads" | "seasons" | "glance" | "glide" | "nocode" | "firstlook" | "tideline" | "agentids" | "reel" | "zoom" | "readerzoom" | "quiet" | "zoomout" | "rim" | "typeset" | "rehearse" | "doorway" | "doorwaycreative" | "invite" | "lightup" | "catchmeup" | "catchup" | "pins" | "reactions" | "stacks" | "marks" | "round" | "play" | "occasions" | "helper" | "holdmove" | "together" | "lanelife" | "thumbreach" | "pour" | "pourcreative" | "pourbuilder" | "fifteen" | "intenttile" | "policyread" | "kind" | "xray" | "cables" | "nextthing" | "copilot" | "capitalwords" | "river" | "notebook" | "door" | "dashwrite" | "materials" | "focusdim" | "pond" | "lanes" | "deskhour" | "sayit" | "grow" | "floor" | "recdo" | "routineweek" | "rundetail" | "recipefile" | "stepfails" | "recipeideas" | "recipeshere" | "pagewatch" | "sentenceapp" | "surface" | "moldtalk" | "rewrite" | "fork" | "wakelater" | "pointlive" | "tabletrooms" | "sayland" | "pocket" | "nightcrew" | "worktreeseed" | "baranswers" | "chromeond" | "remotehand" | "circleit" | "baton" | "desktab" | "commons" | "pointertail" | "cuesheet" | "drift" | "attention" | "exthole" | "designpick" | "practice" | "pagechecks" | "pagemarkup" | "pageguide" | "islandcc" | "runcard" | "street" | "phoneshell" | "termdrop" | "cmdlist" | "openerrors" | "afterfail" | "stickycmd" | "localsite" | "outputfilter" | "coversecrets" | "termsetups" | "sessionnote" | "scripts" | "repeatrun" | "termsay" | "libblocked" | "addonperf" | "enginesites" | "genui" | "comparesources" | "rapid" | "pointat" | "compare" | "words" | "look" | "ideas" | "another" | "apppics" | "appnotes" | "otherways" | "versions" | "askabout" | "allsizes" | "lineup" | "wherechanged" | "watchwork" | "plansteps" | "timesplit" | "planactual" | "costsplit" | "awayrecap" | "spendpace" | "liveboard" | "outsideboards" | "boardkits" | "projects" | "closedtabs" | "sitecards" | "stepnarrate" | "librollback" | "typedfields" | "framerefused" | "droplet" | "fanout" | "fanoutcreative" | "togetherbuilder" | "molt" | "trailcanvas" | "trailcreative" | "trailbuilder" | "unfold" | "tabcards" | "tilt" | "fledge" | "study" | "studyreview" | "pdfchanges" | "keyfacts" | "termsexplained" | "pagebeside" | "copytable" | "pdfreferences" | "pdfreviewmarks" | "teammarks" | "jsonview" | "logview" | "liveahead" | "findtime" | "holdfocus" | "secondclock" | "focustasks" | "parkthought" | "besthours" | "walkboard" | "whohasroom" | "quietcards" | "leftoff" | "blockersstay" | "healthweeks" | "todos" | "todaynote" | "quickinsert" | "outline" | "filepreviews" | "filetables" | "pickseveral" | "filespace" | "grid" | "parts" | "bothviews" | "filechanges" | "gitchanges" | "runerrors" | "codeleftoff" | "roundup" | "whosin" | "sayitshort" | "nextstep" | "blockplan" | "quietdial" | "siteswait" | "plannednext" | "focusgoal" | "typeevent" | "dayload" | "endearly" | "wrapup" | "lookcloser" | "calmboard" | "sinceyou" | "tasksfromlist" | "columnroom" | "severaltasks" | "dueahead" | "plantoday" | "inboxbrief" | "messagesbrief" | "findnote" | "relatednotes" | "noteconnections" | "followup" | "notetables" | "asknotes" | "notetemplates" | "notepictures" | "picknotes" | "tidytags" | "noteparts" | "noteformat" | "comparefiles" | "foldernote" | "tidyfolder" | "filenames" | "clearcopies" | "filetree" | "sharedfiles" | "askfolder" | "editpicture" | "morekinds" | "filefinder" | "picturesready" | "zipfiles" | "cleanpapers" | "twofiles" | "fileproblems" | "replacefiles" | "filelines" | "filesgit" | "linecomments" | "edittogether" | "codeguides" | "commitfiles" | "runandfix" | "findnames" | "sharefree" | "everyonesday" | "whatholds" | "saidanddone" | "nexttotasks" | "dayparts" | "notetodos" | "newsshort" | "player" | "translate" | "comparepages" | "plandayhours" | "fillhours" | "fittasks" | "widgetglance" | "repeatweek" | "weekwent" | "printnote" | "teamnote" | "foldercheckpoint" | "bring";

export type LabSwitch =
  | { kind: "core"; key: string }
  | { kind: "app"; app: LabApp; key: string };

export interface Lab {
  id: LabId;
  /** What it is, in plain words. The design hub's own name for it stays a search word (pages/settings/search.ts). */
  name: string;
  /** One sentence: what turning it on does. */
  sentence: string;
  /** Where to look once it is on. */
  where: string;
  switch: LabSwitch;
  /**
   * The group it sits in on the Labs page: an app, or a part of Mini (state/labPlaces.ts). A lab with a core switch says it;
   * a lab kept in an app's settings is in that app's group without saying so, and says it only to sit somewhere else.
   */
  place?: LabPlace;
  /** On until the person turns it off. */
  defaultOn?: boolean;
  /**
   * Another lab of the same app that brings this one: it follows that one until the person moves this switch, and keeps their
   * choice from then on. The app reads it the same way, and its manifest gives the setting no default.
   */
  comesWith?: LabId;
  /** Another lab this one builds on, in Mini or in another app: it does nothing until that one is on too, and Labs says so and offers to turn it on. */
  alsoNeeds?: LabId;
  /** Another lab that does as well as `alsoNeeds`: with either one on, this lab works. */
  orNeeds?: LabId;
  /** When only part of this lab builds on `alsoNeeds`, that part ("arrows and scribbles"): Labs says only it waits, and the rest works. */
  alsoNeedsFor?: string;
}

export const AGENT_APP = "dev.mini.agent";
export const BROWSER_APP = "dev.mini.browser";
export const CANVAS_APP = "dev.mini.canvas";
export const BUILDER_APP = "dev.mini.builder";
export const CREATIVE_APP = "dev.mini.creative";
export const PORTAL_APP = "dev.mini.portal";
export const TERMINAL_APP = "dev.mini.terminal";
export const CAPITAL_APP = "dev.mini.capital";
export const SCHEDULE_APP = "dev.mini.schedule";
export const SYSMON_APP = "dev.mini.sysmon";
export const MOLDABLE_APP = "dev.mini.moldable";
export const REMOTE_APP = "dev.mini.remote";
export const VOICE_APP = "dev.mini.voice";
export const READER_APP = "dev.mini.reader";
export const RECIPES_APP = "dev.mini.recipes";
export const ARTICLES_APP = "dev.mini.articles";
export const EDITOR_APP = "dev.mini.editor";
export const FILES_APP = "dev.mini.files";
export const NOTES_APP = "dev.mini.notes";
export const FOCUS_APP = "dev.mini.focus";
export const TEAMBOARD_APP = "dev.mini.teamboard";
export const CHECKIN_APP = "dev.mini.checkin";
export const DASHBOARD_APP = "dev.mini.dashboard";

// The keys in a lab's words, as the platform writes them: a Mac reads what it always did, everyone else reads "Ctrl+Shift+D".
const MAC = isApplePlatform();

/** Builder's id under the name First look uses (FirstLook.tsx). */
export const BUILDER_LAB_APP = BUILDER_APP;

/**
 * The apps that own a lab switch, by the name Mini shows them under. A lab's switch can only name an app listed here
 * (`LabApp`), so a lab in a new app does not compile until the app has a name to show.
 */
export const LAB_APP_NAMES = { [AGENT_APP]: "Agent", [BROWSER_APP]: "Browser", [CANVAS_APP]: "Canvas", [BUILDER_APP]: "Builder", [CREATIVE_APP]: "Creative", [MOLDABLE_APP]: "Moldable", [PORTAL_APP]: "Portal", [TERMINAL_APP]: "Terminal", [CAPITAL_APP]: "Capital", [SCHEDULE_APP]: "Schedule", [SYSMON_APP]: "System Monitor", [REMOTE_APP]: "Remote", [VOICE_APP]: "Voice", [READER_APP]: "Reader", [EDITOR_APP]: "Editor", [FILES_APP]: "Files", [NOTES_APP]: "Notes", [FOCUS_APP]: "Focus", [TEAMBOARD_APP]: "Board", [CHECKIN_APP]: "Check-ins", [DASHBOARD_APP]: "Dashboard", [RECIPES_APP]: "Recipes", [ARTICLES_APP]: "Articles" } as const;
export type LabApp = keyof typeof LAB_APP_NAMES;

/** A group on the Labs page: a part of Mini itself, or an app. */
export type LabPlace = LabPart | LabApp | LabGuestApp;
/** Where a lab sits on the Labs page. Undefined only for a core lab that forgot to say (the page still lists it; a test fails). */
export const labPlaceOf = (lab: Lab): LabPlace | undefined => lab.place ?? (lab.switch.kind === "app" ? lab.switch.app : undefined);

/**
 * The app a lab needs that is not installed here, by name, or null. An app lab keeps its switch in that app's settings,
 * so without the app there is nothing to read or turn on. `installed` is null while the app list has not loaded.
 */
export function labNeeds(lab: Lab, installed: ReadonlySet<string> | null): string | null {
  if (lab.switch.kind !== "app" || !installed || installed.has(lab.switch.app)) return null;
  return LAB_APP_NAMES[lab.switch.app];
}

/** In the order of the hub's final ranking (CRITIQUE.md §8.3). */
/** The most labs that may be on by default; docs/design/default-surface.md publishes the same number and a test pins both. */
export const DEFAULT_ON_LAB_CAP = 10;

export const LABS: readonly Lab[] = [
  {
    id: "stain",
    name: "Warn before web text is sent",
    sentence: "Text the Agent read on a web page keeps a mark, and a request that would send that text somewhere says so before you answer it.",
    where: "Agent requests",
    switch: { kind: "app", app: AGENT_APP, key: "labsStain" },
  },
  {
    id: "hands",
    name: "Pause the Agent's pointer",
    sentence: "Press the Agent's cursor in the Browser to pause it, and see a short trail of where it just pointed.",
    where: "Browser, while the Agent works a page",
    switch: { kind: "app", app: BROWSER_APP, key: "labsHands" },
  },
  {
    id: "kin",
    name: "Related tabs",
    sentence: "Tabs remember the tab that opened them, so you can pull the thread, see where a page came from and open a relative beside it.",
    where: "Sidebar, Rooms layout",
    defaultOn: true,
    switch: { kind: "core", key: "labs.kin" },
    place: "sidebar",
  },
  {
    id: "point",
    name: "Change it by pointing",
    sentence: "Point at a part of Mini to see and change the settings that style it.",
    where: "Command bar: \"Change it by pointing\"",
    switch: { kind: "core", key: "labs.point" },
    place: "look",
    defaultOn: true,
  },
  // Change it by pointing, in place: its own switch, off, because it changes an app's settings from a new place and has not
  // been seen working in a running Mini yet (frame/layoutEdit/pointAppControls.ts). Needs "Change it by pointing" on.
  {
    id: "pointlive",
    name: "Change app settings by pointing",
    sentence: "When you point at a part inside an app, or at what shows in the top bar, a plain on/off or list setting changes right in the panel, with Undo; without this, the panel opens the settings page. The Agent's settings always only open their page.",
    where: "The pointing panel on a part inside an app (needs \"Change it by pointing\")",
    switch: { kind: "core", key: "labs.pointlive" },
    place: "look",
    alsoNeeds: "point",
  },
  {
    id: "paper",
    name: "Lend or copy a pane",
    sentence: "Lend, give or copy a pane to someone, see what crossed, and end a lend at any time.",
    where: "A pane's View options: \"Pass this pane\" (under More… when the menu is long)",
    switch: { kind: "core", key: "labs.paper" },
    place: "panes",
  },
  {
    id: "customs",
    name: "Keep each room's memory apart",
    sentence: "What the Agent remembers in one room stays in that room, so a run in another room cannot read it.",
    where: "Agent memory, in Rooms",
    switch: { kind: "core", key: "labs.customs" },
    place: AGENT_APP,
  },
  {
    id: "touch",
    name: "What an app can reach",
    sentence: "Before you install an app, see a map of what it can reach, with anything sensitive lit in amber. Settings, Privacy and data shows the same map for every app you have, with Revoke where it can be undone.",
    where: "Installing an app, and Settings, Privacy and data",
    switch: { kind: "core", key: "labs.touch" },
    place: "privacy",
    defaultOn: true,
  },
  {
    id: "bar",
    name: "App commands first in the command bar",
    sentence: "The command bar opens over the pane you are working in and lists that app's own commands first.",
    get where() { return `Command bar (${formatShortcut("Mod+K")})`; },
    switch: { kind: "core", key: "labs.bar" },
    place: "commands",
    defaultOn: true,
  },
  // Round twenty-one: a read-only action's answer stays under the app's commands in the bar. Off until it has been
  // seen working in a running Mini (frame/palette/barAnswers.ts). Needs "The bar knows the pane" on.
  {
    id: "baranswers",
    name: "Recent answers in the bar",
    sentence: "Keep eligible answers under the app's commands for half an hour, in memory only, so you can copy them or ask again. Browser commands still show their immediate result but aren't saved here.",
    where: "The bar over a focused pane (needs \"The bar knows the pane\")",
    switch: { kind: "core", key: "labs.baranswers" },
    place: "commands",
    alsoNeeds: "bar",
  },
  {
    id: "premended",
    name: "Errors in plain words",
    sentence: "When something goes wrong, Mini says what happened, what is still safe, and the one thing to do next.",
    where: "Error messages across Mini",
    switch: { kind: "core", key: "labs.premended" },
    place: "notices",
    defaultOn: true,
  },
  {
    id: "lookagain",
    name: "What changed on a page",
    sentence: "The Browser keeps the text of pages you visit on this device for 30 days, so it can show what changed since you last looked.",
    where: "Browser, on a page you have seen before",
    switch: { kind: "app", app: BROWSER_APP, key: "labsLookAgain" },
  },
  {
    id: "recall",
    name: "Find an earlier layout",
    sentence: "Mini keeps a dated record of your pane layouts on this device, so you can find a setup you half remember.",
    where: "Search: \"Layouts I had\"",
    switch: { kind: "core", key: "labs.recall" },
    place: "history",
  },
  {
    id: "seams",
    name: "Remember what moved between panes",
    sentence: "When you move something from one pane to another, Mini remembers the seam between them for the session.",
    where: "Between panes",
    switch: { kind: "core", key: "labs.seams" },
    place: "panes",
  },
  {
    id: "gravity",
    name: "Sort tabs by how much you use them",
    sentence: "The Tabs list can put the tabs you use most first.",
    where: "Sidebar, Tabs list",
    switch: { kind: "core", key: "labs.gravity" },
    place: "sidebar",
    defaultOn: true,
  },
  {
    id: "askwhere",
    name: "Answer a site under its address",
    sentence: "When a site asks for a permission, answer under its address: allow once, allow for this task, or don't allow.",
    where: "Browser permission prompts",
    switch: { kind: "app", app: BROWSER_APP, key: "labsAskWhere" },
  },
  {
    id: "replay",
    name: "Rewind an Agent chat",
    sentence: "Rewind an Agent conversation to an earlier message, taking back the file changes made after it, with an undo.",
    where: "Agent chat: a message's \"Rewind to here\"",
    switch: { kind: "app", app: AGENT_APP, key: "labsReplay" },
  },
  {
    id: "tide",
    name: "Notices that wait while you read",
    sentence: "Notices pause while you point at or focus them, show how long they will stay, and keep their undo open a little longer.",
    where: "Notices",
    defaultOn: true,
    switch: { kind: "core", key: "labs.tide" },
    place: "notices",
  },
  // Round twenty-two: a request's toast under Tide can only be answered or snoozed, with its wait shown. It takes away
  // the close button, so it is off until it has been seen in a running Mini (state/requestSnooze.ts). Needs Tide on.
  {
    id: "tidesnooze",
    name: "Requests wait for an answer",
    sentence: "A request that needs your OK can't be swiped or closed away: you answer it or snooze it for 10 minutes, and it says how long it has waited. Snoozing never answers it.",
    where: "Request notices (needs \"Tide\")",
    switch: { kind: "core", key: "labs.tidesnooze" },
    place: "notices",
    alsoNeeds: "tide",
  },
  {
    id: "tideline",
    name: "Missed notices",
    sentence: "Notices that run out while you are away collect in a thin line at the bottom of the window, so you can catch up on them.",
    where: "Bottom edge of the window",
    switch: { kind: "core", key: "labs.tideline" },
    place: "notices",
  },
  {
    id: "copycall",
    name: "See the command behind an action",
    get sentence() { return `${isApplePlatform() ? "Hold Option in the command bar or over an app's top-bar actions, or press" : "Press"} Show calls in the command bar's footer${isApplePlatform() ? "," : ` (${formatShortcut("Mod+Shift+.")})`} to see the command line behind each one, ready to copy.`; },
    get where() { return `Command bar (${formatShortcut("Mod+K")}) and top-bar actions, ${isApplePlatform() ? "holding Option or with" : "with"} Show calls`; },
    switch: { kind: "core", key: "labs.copycall" },
    place: "commands",
  },
  {
    id: "hyper",
    name: "Hyper key",
    get sentence() { return `A layer of Hyper chords (${hyperKeys(osOf(platformKind()))} held together, or Caps Lock), and a map of the window that lights every Hyper chord while you hold it.`; },
    where: "Settings › Shortcuts",
    switch: { kind: "core", key: "labs.hyper" },
    place: "commands",
  },
  {
    id: "cairn",
    name: "A note when you leave a pane",
    sentence: "When you leave a pane, Mini drafts a two line stone of where you were and what you were about to do. It stays on this computer, and reopening it puts you back.",
    where: "Command bar: \"Stones\", and Settings › Hand-off",
    switch: { kind: "core", key: "labs.cairn" },
    place: "history",
  },
  {
    id: "journal",
    name: "A diary of your day",
    sentence: "Mini drafts a short diary of your day from rooms, titles and times, on this device only. Each line can put that moment back, and drafts dissolve at midnight unless you keep them.",
    where: "Sidebar menu: Journal layout",
    switch: { kind: "core", key: "labs.journal" },
    place: "sidebar",
  },
  {
    id: "receipt",
    name: "What Mini keeps on this device",
    sentence: "A plain receipt of what Mini keeps on this device today, each line with how many, where, for how long and a Forget button.",
    where: "Settings › Privacy and data, and the command bar: \"Show today's data receipt\"",
    switch: { kind: "core", key: "labs.receipt" },
    place: "privacy",
    defaultOn: true,
  },
  // Not from the hub's ranking: a design post's gesture (drag onto the tab in front to split, tap to go back to one pane).
  {
    id: "pair",
    name: "Drag two apps together",
    sentence: "Drag an app's icon onto another app's icon, or a tab onto another tab, to open the two side by side; tap the one in front to give it the whole window.",
    where: "Sidebar: drag an icon onto another icon",
    switch: { kind: "core", key: "labs.pair" },
    place: "sidebar",
  },
  {
    id: "stream",
    name: "Notes as one timeline",
    sentence: "Everything you jot down in Notes shows as one timeline with your #tags as lists; read-only companions reply under an entry and link back to what you wrote before, and any entry can come back to you later.",
    where: "Agent › Stream",
    switch: { kind: "app", app: AGENT_APP, key: "labsStream" },
  },
  {
    id: "gathered",
    name: "Gathered highlights",
    sentence: "Mark passages while you read in Reader and add a thought to any of them. They gather beside the article and across everything you read, to copy, send to Notes, ask the Agent about or jump back to.",
    where: "Browser, in Reader",
    switch: { kind: "app", app: BROWSER_APP, key: "labsGathered" },
  },
  {
    id: "talkpoint",
    name: "Talk and point",
    sentence: "While you talk to Mini, click to pin things and draw around them, and the Agent gets your words with the marks.",
    where: "Voice, while it listens",
    switch: { kind: "core", key: "labs.talkpoint" },
    place: VOICE_APP,
  },
  {
    id: "mise",
    name: "Get panes ready for a meeting",
    sentence: "Before a meeting on your Schedule, or at an hour you usually open a room, an empty pane offers the desk for it with the reason. Set it up arranges panes in one step and one undo puts them back; nothing is sent or run.",
    where: "An empty pane, and the command bar: \"Set the desk for\"",
    switch: { kind: "core", key: "labs.mise" },
    place: "history",
  },
  {
    id: "moving",
    name: "Move in from another browser",
    sentence: "Move in from another browser as labelled boxes you choose one by one. Bookmarks from an exported file move today, with an undo; history, passwords and cookies wait for Mini's desktop app to read other browsers.",
    where: "Settings › General: \"Move in from another browser\"",
    switch: { kind: "core", key: "labs.moving" },
    place: "start",
  },
  {
    id: "tape",
    name: "Rewind the desk",
    sentence: "Mini keeps a film of your desk on this device for 30 days: which panes stood where and each page's address, never what was in them. Rewind the desk and put it back like it was.",
    where: "Command bar: \"Rewind the desk\", and the time ribbon at the sidebar foot",
    switch: { kind: "core", key: "labs.tape" },
    place: "history",
  },
  // Not from the hub's ranking: a design post's "50 shades of composer" (one message box that changes shape with the run).
  {
    id: "shades",
    name: "Message box that shows the run",
    sentence: "The Agent's message box changes with the run: a live line of what it is doing and how it ended, a request or short question waiting for you docked on top, dictation, and your tools as chips.",
    where: "Agent, the message box",
    switch: { kind: "app", app: AGENT_APP, key: "labsShades" },
  },
  // Not from the hub's ranking: a post about agents that subscribe to a board and answer when tagged in a comment.
  {
    id: "tagbots",
    name: "Tag a bot on the board",
    sentence: "Add your own bots to a canvas and tag one with @ in a frame comment: it reads the thread and what is in the frame, and answers there, for everyone on the board to read. Only comments you write start your bots.",
    where: "Canvas › Comments",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTagBots" },
  },
  {
    id: "crew",
    name: "See the Agent's helpers",
    sentence: "When the Agent splits a task across sub-agents, you see its plan, a live card for each sub-agent and the merged summary with the time running them at once saved, and you choose how many run at once.",
    where: "Agent, when a reply runs sub-agents side by side",
    switch: { kind: "app", app: AGENT_APP, key: "labsCrew" },
  },
  // Not from the hub's ranking: a post showing one helper of an agent session as a calm page (docs/design/agent-helper-story.md).
  // Off: an opened sub-agent is its pills, raw steps and report, and the strip keeps chips for working ones only.
  {
    id: "helperstory",
    name: "A helper's work, told in order",
    sentence: "Open one of the Agent's helpers and read its work as a story: what it looked at, what it did, then its answer. Press a figure in the answer to see the line it was read from; one that is in nothing the helper read says so. When it suggests steps, leave some out and send the rest to the chat as your message.",
    where: "Agent: a helper opened in the Agents list, and the row of helpers over the message box",
    switch: { kind: "app", app: AGENT_APP, key: "labsHelperStory" },
  },
  // Not from the hub's ranking: a design canvas's gesture (a comment pinned on an element goes straight to the agent).
  {
    id: "annotate",
    name: "Comments to the Agent",
    sentence: "Comment on a shape in Canvas and send it to the Agent now, queue it with others to send together, or add it to the Agent's chat. A picture of that part of the board goes with it, and the answer comes back to a pin on the shape.",
    where: "Canvas toolbar: \"Comment for the Agent\"",
    switch: { kind: "app", app: CANVAS_APP, key: "labsAnnotate" },
  },
  // Not from the hub's ranking: a design post's before-and-after line that sweeps a redesign in (state/themeWipe.ts).
  {
    id: "wipe",
    name: "Theme wipe",
    sentence: "Changing the theme sweeps a line across the window that wipes in the new one, for light and dark and for every theme pack, your own and installed ones too. A pack can choose how it arrives. Hold both Shift keys to bring back the theme you used before, and keep holding to go further back; let go before the line lands to stay where you are.",
    where: "Settings › Appearance, the Themes gallery, the Look panel, or both Shift keys held",
    switch: { kind: "core", key: "labs.wipe" },
    place: "look",
  },
  // Not from the hub's ranking: a post about a team reviewing a live prototype together on one canvas.
  {
    id: "review",
    name: "Inspect and comment on shapes",
    sentence: "Review a board together like a live prototype: edit any shape right on the canvas, and pin comments to the exact shape they are about.",
    where: "Canvas › Inspect",
    switch: { kind: "app", app: CANVAS_APP, key: "labsReviewRound" },
  },
  // Not from the hub's ranking: a whiteboard that drafts a flowchart or mind map from a description.
  {
    id: "diagram",
    name: "Describe a diagram",
    sentence: "Describe a flowchart or mind map and the model you chose in Settings › Models drafts it; you preview it, then insert it as ordinary shapes. Select a diagram to refine it in place, or one shape to suggest ideas under it.",
    where: "Canvas, the toolbar or the command menu",
    switch: { kind: "app", app: CANVAS_APP, key: "labsDiagram" },
  },
  // The live board's small pill (BoardDock.tsx), on any board: the person's own model answers and does small jobs with the
  // notes (apps/canvas/src/boardAsk.ts). Off: no box, and nothing on a board is sent to a model by it.
  {
    id: "boardtalk",
    name: "Talk to the board",
    sentence: "A small face at the foot of the board opens into a box when you hover over it or tab to it: ask about your notes, or say what to do with them, and the model you chose in Settings › Models answers and does it. It never deletes, and each change is one Undo.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsBoardTalk" },
  },
  // A diagram you can follow: select a shape and its arrows carry it forward, step by step (marked.dev, a triage graph).
  {
    id: "flow",
    name: "Follow the flow",
    sentence: "Select a shape in a diagram to see where it leads: dots travel down its arrows for a few seconds, each shape it reaches shows how many steps away it is, and the lines that lead in show quieter dots.",
    where: "Canvas, select a shape that has arrows",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFlow" },
  },
  // The board's dot grid wakes where people work: around your pointer, and around each collaborator (Dribbble, infinite canvases).
  {
    id: "lantern",
    name: "See where everyone points",
    sentence: "The board's dots brighten softly around your pointer, and in each collaborator's colour around where they are pointing or what they have selected, so you can see where everyone is working.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsLantern" },
  },
  {
    id: "ports",
    name: "Attach a line to a side",
    sentence: "While you draw a line, the shapes near your pointer show a dot on each side; aim at one and the line lands on that side and stays there.",
    where: "Canvas, drawing lines",
    switch: { kind: "app", app: CANVAS_APP, key: "labsPorts" },
  },
  {
    id: "loops",
    name: "Lines that go back",
    sentence: "In a diagram, a line that goes back to an earlier step is drawn dashed and quieter with a small turning arrow, so the forward path reads first.",
    where: "Canvas, diagrams",
    switch: { kind: "app", app: CANVAS_APP, key: "labsLoops" },
  },
  {
    id: "tallies",
    name: "Frame tallies",
    sentence: "Each frame's name shows how many things it holds, with a thin bar of their colours, so a column of done and doing notes reads as progress at a glance.",
    where: "Canvas, frames",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTallies" },
  },
  {
    id: "gaps",
    name: "Even gaps",
    sentence: "While you move a shape, see how far it is from the nearest ones. In a row or a column it settles where the spaces are equal, and marks them. On unless you turn it off.",
    where: "Canvas, moving shapes",
    switch: { kind: "app", app: CANVAS_APP, key: "labsGaps" },
  },
  {
    id: "sprout",
    name: "Add the next shape",
    sentence: "One selected shape shows a + on each side; point at one to see the next shape, click to add it joined by an arrow.",
    where: "Canvas, selected shape",
    switch: { kind: "app", app: CANVAS_APP, key: "labsSprout" },
  },
  {
    id: "turn",
    name: "Turn by a corner",
    sentence: "Drag just outside a corner of a selected shape to turn it, with the angle shown as you go; Shift turns it in 15 degree steps.",
    where: "Canvas, selected shape",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTurn" },
  },
  {
    id: "borrow",
    name: "Borrow a look",
    sentence: "Hold Alt over another shape to see your selection wearing its colours and line style; click to keep it.",
    where: "Canvas, selected shapes",
    switch: { kind: "app", app: CANVAS_APP, key: "labsBorrow" },
  },
  {
    id: "cursorchat",
    name: "Cursor chat",
    sentence: "Press ' on a shared board to type a short bubble beside your pointer that everyone sees as you type; Mod+Enter keeps it as a sticky note.",
    where: "Canvas, shared boards",
    switch: { kind: "app", app: CANVAS_APP, key: "labsCursorChat" },
  },
  {
    id: "laser",
    name: "Laser",
    sentence: "Press K and drag to point with a fading trail everyone on the board sees, even on a board they can only read; draw a loop to make shapes glow.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsLaser" },
  },
  {
    id: "edgemarks",
    name: "Edge marks",
    sentence: "A teammate out of your view shows as a tab in their colour on the edge of the board; press it to glide to them.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsEdgeMarks" },
  },
  {
    id: "follow",
    name: "Follow along",
    sentence: "After Edge marks takes you to a teammate, follow them: your view moves with theirs until you move the board.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFollow" },
    alsoNeeds: "edgemarks",
    orNeeds: "rollcall",
  },
  {
    id: "spotlight",
    name: "Spotlight",
    sentence: "Ask everyone on a board to follow you; each person chooses Follow or Not now.",
    where: "Canvas, the command menu",
    switch: { kind: "app", app: CANVAS_APP, key: "labsSpotlight" },
  },
  {
    id: "rollcall",
    name: "Roll call",
    sentence: "Press the faces on a shared board to see who is here, what each is doing and where, and go to them.",
    where: "Canvas, the top of the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsRollCall" },
  },
  {
    id: "framehop",
    name: "Frame hop",
    sentence: "Put a shape in or out of a frame from the keyboard: nudge it over the frame and press Enter.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFrameHop" },
  },
  {
    id: "mapfaces",
    name: "People on the overview",
    sentence: "See where everyone is on the board's small map, and click a person to glide there.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsMapFaces" },
  },
  {
    id: "cheer",
    name: "Quick reactions",
    sentence: "Press E on a shared board and pick a reaction; it rises from your pointer for everyone and fades.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsCheer" },
  },
  {
    id: "peek",
    name: "Board peek",
    sentence: "Hold Z to see the whole board, point where to go, and let go to land there.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsPeek" },
  },
  {
    id: "boardtimer",
    name: "Board timer",
    sentence: "Start a short timer from the command menu; a clock counts down in the board's corner for everyone.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTimer" },
  },
  {
    id: "measure",
    name: "Measure spacing",
    sentence: "Hold Alt with shapes selected to see the space to their neighbours and frame; matching sides turn green.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsMeasure" },
  },
  {
    id: "focusframe",
    name: "Focus a frame",
    sentence: "Press Shift+F on a frame to settle the view on it and fade the rest of the board; Escape steps back out.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFocus" },
  },
  {
    id: "dotvote",
    name: "Dot vote",
    sentence: "Start a dot vote and everyone clicks notes to give them dots, hidden until the starter shows them all at once.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsVote" },
  },
  {
    id: "tidyup",
    name: "Line up",
    sentence: "After Tidy up, a small note offers colour columns or most votes first, or puts everything back.",
    where: "Canvas, Arrange",
    switch: { kind: "app", app: CANVAS_APP, key: "labsLineUp" },
  },
  {
    id: "boardfind",
    name: "Find on the board",
    sentence: "Press Mod+F, type a word, and every note that holds it lights up while the view glides from one to the next.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsFind" },
  },
  {
    id: "listnotes",
    name: "Notes from a list",
    sentence: "Paste a list or spreadsheet cells onto the board and each line becomes a sticky note, grouped the way you wrote them.",
    where: "Canvas, the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsListNotes" },
  },
  {
    id: "speakernotes",
    name: "Speaker notes",
    sentence: "Write what to say over each slide, and read it while you present, with the next slide and your pace beside it.",
    where: "Canvas, presenting",
    switch: { kind: "app", app: CANVAS_APP, key: "labsSpeakerNotes" },
  },
  // Not from the hub's ranking: a reference of an agent's background task shown as a card in chat.
  {
    id: "porthole",
    name: "A card for each run",
    sentence: "The live preview in the chat follows an Agent run through every app it opens, keeps the places it has been, and stays a while after the run ends.",
    where: "Agent, in the chat with the run",
    switch: { kind: "app", app: AGENT_APP, key: "labsPorthole" },
  },
  // TRUST-SPEC.md 6.12 (step 9c). The host reads the core setting `labs.leash` and only then offers proposals; shortening
  // (a rewind, Not now, an end) works whether it is on or off. Off by default: it is the one lab that can widen a yes.
  {
    id: "leash",
    name: "Suggest more room for the Agent",
    sentence: "Mini may suggest giving a yes more room after it has run cleanly. Nothing widens unless you accept.",
    where: "Settings › Agent › Access, under Trust, and Requests",
    switch: { kind: "core", key: "labs.leash" },
    place: AGENT_APP,
  },
  // host.desktop (crates/mini-desktop/src/desktop.rs, crates/mini-host/src/desktop_gate.rs): an app that declares the
  // programs it wants may read one of their windows through accessibility and press a control or set a field's text. The
  // host reads this switch itself and answers `lab_off` while it is off; a press or a typed value asks every time and
  // "always" is refused. Off by default: it is the first capability that reaches outside Mini's own windows.
  {
    id: "desktop",
    name: "Use other programs, with your OK",
    sentence: "Apps you allow can read a window of another program and press its buttons, asking you each time.",
    where: "App requests",
    switch: { kind: "core", key: "labs.desktop" },
    place: "privacy",
  },
  // Not from the hub's ranking: a design post of glowing grain lit by a moving light, parting round a logomark.
  {
    id: "backdrop",
    name: "Theme backdrop",
    sentence: "Setup draws a moving background in your theme: fine particles lit by a slow light, with a shadow passing over, that move away from your pointer. Pick your look on setup's first screen and the background turns into it. Each theme pack sets its own, and you can change it.",
    where: "Setup, and Settings › Appearance › Theme pack › Background",
    switch: { kind: "core", key: "labs.backdrop" },
    place: "look",
  },
  // Not from the hub's ranking: a design post's "Set up with Agent" (a chat that fills a live, editable form beside it).
  {
    id: "setuptalk",
    name: "Set up by talking",
    sentence: "Start a new app in Builder with a short conversation: it asks one thing at a time, a card beside it fills in as you answer and every field stays yours to change, and nothing changes until you press Create app.",
    where: "Builder: \"Set up by talking\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsSetupTalk" },
  },
  {
    id: "a11ypreview",
    name: "Try accessibility settings first",
    sentence: "Text size, motion, transparency, contrast, bigger targets, greyscale and colour-blind checks first redraw the real Mini, with the numbers that changed beside them; Apply keeps a choice, and one step puts it back.",
    where: "Settings › Appearance › Accessibility",
    switch: { kind: "core", key: "labs.a11ypreview" },
    place: "look",
    defaultOn: true,
  },
  {
    id: "downloads",
    name: "A card for finished downloads",
    sentence: "A finished download lands as a card at the bottom of the Browser pane that started it: drag it into another pane or app, open a PDF in Reader, or copy its location. A shelf keeps recent ones.",
    where: "Browser, under the page when a download finishes",
    switch: { kind: "app", app: BROWSER_APP, key: "labsDownloads" },
  },
  {
    id: "seasons",
    name: "Seasons",
    sentence: "Name a few seasons of your week, like Work and Weekend. Each brings its own room, the rooms at the top of your list, a start page and Do Not Disturb, and Mini changes season on your schedule or when you say, always saying which is on and why, with Go back. It stays on this device.",
    where: "The season chip in the top bar, and Settings › General: \"Seasons\"",
    switch: { kind: "core", key: "labs.seasons" },
    place: "topbar",
  },
  // Hub: "One glance, four audiences" (command.html#glance) with "Glance-safe lock" (shell.html#glance-lock) as one of its surfaces.
  {
    id: "glance",
    name: "Hide details when others can see",
    sentence: "Tell Mini who might be looking (just you, someone beside you, sharing, or away) and notices, requests, sidebar titles and thumbnails show only a short line while anyone else could see. Mini notices by itself when it is locked, when Presenting is on and when its window has had no input for a while; someone beside you, and another app sharing your screen, are yours to set with one tap. Nothing leaves this device.",
    where: "The chip at the top of the window, the command bar (\"Who's looking\") and Settings › Privacy and data",
    switch: { kind: "core", key: "labs.glance" },
    place: "privacy",
  },
  // Not from the hub's ranking: a post about a window manager whose windows stand on one canvas you glide across.
  {
    id: "glide",
    name: "Glide between apps",
    get sentence() { return `Hold ${keyWord("Ctrl")} and tap Tab to pull back from the app you are in: your open views stand on one canvas, the camera glides to the next on a spring, and letting go of ${keyWord("Ctrl")} lands you there.`; },
    get where() { return `${isApplePlatform() ? "Control-Tab (Ctrl+Tab off a Mac)" : "Ctrl+Tab"}, or the command bar: "Glide between apps"`; },
    switch: { kind: "core", key: "labs.glide" },
    place: "panes",
  },
  // Not from the hub's ranking: a post of a "New" callout an app shows once; here an app published to the organisation introduces itself.
  {
    id: "nocode",
    name: "No-code view",
    sentence: "Make an app by describing it, with the chat beside the live app, and change it by hand: select a part, edit its text or try another style.",
    where: "Builder: Start, and No-code in the studio",
    switch: { kind: "app", app: BUILDER_LAB_APP, key: "labsNoCode" },
    defaultOn: true,
  },
  {
    id: "firstlook",
    name: "A note with a new app version",
    sentence: "Apps your organisation publishes can introduce themselves with a short note the first time you open each new version, and Builder lets you write one.",
    where: "Opening a new app; Builder › Ship and Workshop",
    switch: { kind: "app", app: BUILDER_LAB_APP, key: "labsFirstLook" },
  },
  // Not from the hub's ranking: Workload Authorization Grants (an open OAuth profile Anthropic co-authored).
  {
    id: "agentids",
    name: "Agent IDs",
    sentence: "Each agent signs in to an MCP server with its own short-lived ID that Mini signs, instead of one shared key, so the server can see which agent is calling and grant it only what it needs.",
    where: "Settings › Agent › Tools for the agent",
    switch: { kind: "core", key: "labs.agentids" },
    place: AGENT_APP,
  },
  // Not from the hub's ranking: a motion post (a search line whose one word rolls to pick where to look).
  {
    id: "reel",
    name: "Choose where to search",
    get sentence() { return `In the command bar, roll the first word to choose where to look (Tabs, Notes, Files, Chats…), see the search as it runs, and get what it finds as cards that name the app each came from. Roll it to Themes and Mini tries each theme on as you move through them; ${keyWord("Enter")} keeps one.`; },
    get where() { return `Command bar (${formatShortcut("Mod+K")}): ${formatShortcut("Alt+ArrowUp")} or ${formatShortcut("Alt+ArrowDown")}, or roll the word`; },
    switch: { kind: "core", key: "labs.reel" },
    place: "commands",
  },
  // Not from the hub's ranking: a design post where a pinch shrinks a long text in place (semantic zoom). Both use the
  // host's `condense/text`, which only shortens text for display; one switch per app, as each app reads its own.
  {
    id: "zoom",
    name: "Pinch to shorten",
    sentence: "Pinch the Agent's chat and its long replies shorten in place with your model while the steps fold away; pinch again for one line each, spread to read it all. Code stays word for word, and nothing in the chat is changed.",
    where: "Agent, pinch the chat or the length switch at its top",
    switch: { kind: "app", app: AGENT_APP, key: "labsZoom" },
  },
  {
    id: "readerzoom",
    name: "Pinch to shorten in Reader",
    sentence: "Pinch an article in Reader and it shortens in place with your model, then to one line; your highlights stay word for word. A private tab asks first.",
    where: "Browser, in Reader",
    switch: { kind: "app", app: BROWSER_APP, key: "labsZoom" },
  },
  // Study (apps/reader/src/study/; docs/design/reader-study.md), after MarginNote: excerpts of a PDF become cards beside it,
  // under its chapters, and a mind map in Canvas whose nodes go back to their passage.
  {
    id: "study",
    name: "Study",
    sentence: "Select words on a PDF's page and keep them as an excerpt: they stay softly lit on the page and become a card beside it, under their chapter, for your own words. Map it in Canvas turns the cards into a mind map whose nodes open their passage again. Send excerpts to Notes or the Agent, search the ones from all your PDFs, and find them in Notes under Excerpts. Kept on this device.",
    where: "Reader, the Excerpt button beside selected words, and More › Study this PDF",
    switch: { kind: "app", app: READER_APP, key: "labsStudy" },
  },
  // Study review (apps/reader/src/study/recall.ts): MarginNote's flashcards, done on the page. Needs Study.
  {
    id: "studyreview",
    name: "Study review",
    sentence: "Review your Study excerpts on spaced days, on their own page: each passage is covered where you read it, your own words are the cue, and you say how well you recalled it. Margin dots show what is held, fading or due. Needs Study; kept on this device.",
    where: "Reader, Review in the Study panel",
    switch: { kind: "app", app: READER_APP, key: "labsRecall" },
    alsoNeeds: "study",
  },
  {
    id: "pdfchanges",
    name: "What changed between two PDFs",
    sentence: "Compare the PDF you have open with another version of it and read what changed as a list: what was reworded, added or taken out. Press a change to go to its place on the page. Both files stay on this device.",
    where: "Reader, More › Compare with another version…",
    switch: { kind: "app", app: READER_APP, key: "labsCompare" },
  },
  {
    id: "keyfacts",
    name: "Dates, amounts and duties",
    sentence: "See the dates and deadlines, amounts, duties and contacts in a PDF as short lists, each one press from its sentence. Copy a list into a spreadsheet or save it to Notes. Found by rules on this device, so it can miss some.",
    where: "Reader, More › Dates, amounts and duties",
    switch: { kind: "app", app: READER_APP, key: "labsKeyFacts" },
  },
  {
    id: "termsexplained",
    name: "Terms explained",
    sentence: "Rest on a term a PDF defines, or a short form such as SLA, to see the PDF's own words for it, the page they are on and the way back.",
    where: "Reader, point at a term, and More › Terms in this PDF",
    switch: { kind: "app", app: READER_APP, key: "labsTerms" },
  },
  {
    id: "pagebeside",
    name: "Keep a page beside",
    sentence: "Keep one page of a PDF in view, such as definitions or a price table, while you read on. Swap goes to the kept page and keeps the one you were on.",
    where: "Reader, More › Keep this page beside",
    switch: { kind: "app", app: READER_APP, key: "labsPageBeside" },
  },
  {
    id: "copytable",
    name: "Copy a table as cells",
    sentence: "Look over the cells of a table in a PDF, then copy them into a spreadsheet or save them as a CSV file. It says so when it had to guess the columns.",
    where: "Reader, point at a table, and More › Tables in this PDF",
    switch: { kind: "app", app: READER_APP, key: "labsCopyTable" },
  },
  {
    id: "pdfreferences",
    name: "See what a reference points to",
    sentence: "Rest on a reference in a PDF, such as Table 3, Section 4.2 or [12], to see what it points to, then go there and come back.",
    where: "Reader, point at a reference, or press an underlined one in the reading view",
    switch: { kind: "app", app: READER_APP, key: "labsReferences" },
  },
  {
    id: "pdfreviewmarks",
    name: "Review notes on the page",
    sentence: "With a review open, the passages people wrote about are underlined on the page, with a numbered marker in the margin. Press one to open the comment, or press a comment to see its place.",
    where: "Reader, with a review open: a marker in the margin, or a comment in the panel",
    switch: { kind: "app", app: READER_APP, key: "labsReviewMarks" },
  },
  {
    id: "teammarks",
    name: "Team highlights",
    sentence: "Share the passages you highlight in a PDF, and your notes, with teammates who have the same file. You see each other's on the page and in the reading view, and can reply.",
    where: "Reader, with a PDF open in a team workspace: More, \"Share highlights with …\"",
    switch: { kind: "app", app: READER_APP, key: "labsTeamMarks" },
  },
  // Frontier (frontier.html#quiet-hour): a timed Do Not Disturb with an honest account at the end.
  {
    id: "quiet",
    name: "Quiet hour",
    sentence: "For a set time Mini holds back notices, missed notices and agent requests that can wait, and when it ends tells you exactly what it held, from whom, and what it let through and why. Nothing is answered for you.",
    where: "Top bar: Controls › Quiet hour, or the command bar",
    switch: { kind: "core", key: "labs.quiet" },
    place: "topbar",
  },
  // The shell hub's "Zoom out to the desk" (shell.html#zoom-desk), built on Rooms.
  {
    id: "zoomout",
    name: "Zoom out to the desk",
    sentence: "One key zooms the window out to a desk with every room of this workspace laid out on it, so you can see them all, drag a pane from one room to another (one undo puts it back) and zoom into any room. The room on screen shows pictures of its pages where Mini can take them (a picture taken as you zoom out, never live, never kept after Mini quits); other rooms show the picture from when you were last there, or a labelled card with the app and the tab it held.",
    get where() { return `Command bar: "Zoom out to the desk", or ${isApplePlatform() ? "⌘⇧D (Ctrl+Shift+D)" : formatShortcut("Mod+Shift+D")}`; },
    switch: { kind: "core", key: "labs.zoomout" },
    place: "panes",
  },
  // Hub: "Ambient rim" (command.html#ambient). Per pane, in the shell's chrome around it, never over the page.
  {
    id: "rim",
    name: "Light on busy panes",
    sentence: "A soft light along the top edge of the pane where something is happening, so you can tell which pane is busy without reading: orange and slow while it works, blue and steady while it waits on you, green and quick while it listens, each with its own small mark. It goes out while Presenting, sharing or away, and keeps still when motion is reduced.",
    where: "Pane headers, or the top bar when one view fills the window; the command bar: \"Ambient rim\"",
    switch: { kind: "core", key: "labs.rim" },
    place: "panes",
  },
  // Browse hub: Typeset Reader (browse.html#typeset-reader), built on the Browser's Reader and its kept highlights.
  {
    id: "typeset",
    name: "Typeset Reader",
    sentence: "Reader sets an article as a typeset page: a comfortable measure, one rhythm, a real type scale, the article's footnotes moved into the margin beside the passage, its figures kept, and your highlights and margin notes beside the text, kept on this device. Read it as one scroll or, if you choose, as numbered pages, two side by side like a book in a wide pane.",
    where: "Browser, in Reader",
    switch: { kind: "app", app: BROWSER_APP, key: "labsTypeset" },
  },
  // Not from the hub's ranking: a post of a getting-started list whose steps play a clip of the step already done. Here Mini
  // rehearses each step on your own screen instead of in a clip (frame/Rehearse.tsx).
  {
    id: "rehearse",
    name: "Getting started list",
    sentence: "A short getting-started list at the foot of the sidebar. Point at a step and Mini rehearses it on your own screen: a ghost hand walks to the real control and a see-through ghost of the result stands where it will land, in your theme, then fades with nothing changed. Steps tick themselves when you do them, and a theme your company publishes can choose the steps.",
    where: "Foot of the sidebar, or the command bar: \"Getting started\"",
    switch: { kind: "core", key: "labs.rehearse" },
    place: "start",
  },
  // Not from the hub's ranking: a motion post (a team card whose people unfold, slide in and roll the count). Both use the
  // kit's doorway.tsx on the shared springs; one switch per app, as each app reads its own.
  {
    id: "doorway",
    name: "People arriving and leaving",
    sentence: "Teammates joining and leaving a board move like people: they step in a beat apart with a ring in their colour, their pointer flies out of their chip onto the board and back when they go, a dropped connection that comes back is a return, and what changed while you were away is told when you look again.",
    where: "Canvas, the people at the top of a shared board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsDoorway" },
  },
  {
    id: "doorwaycreative",
    name: "People arriving and leaving in Creative",
    sentence: "People joining and leaving a session unfold into the people list, step in a beat apart, stay a moment as \"left\" before the list closes up, and move to their new place when a hand goes up or the host changes.",
    where: "Creative, the people at the top of a session and the People list",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsDoorway" },
  },
  // Creative: Invite people (apps/creative/src/invite.ts).
  {
    id: "invite",
    name: "Invite people to a session",
    sentence: "An Invite button in a shared Creative session gives a link and a QR code that bring someone straight into that session, a message to paste into a chat, and a Show to the room card for a shared screen. The link names only the session and its workspace, so it opens for people who are already in that workspace. Knock first asks people who arrive later to knock, and you let them in.",
    where: "Creative, the Invite button at the top of a shared session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsInvite" },
  },
  // Creative: Light up (apps/creative/src/lightUp.ts).
  {
    id: "lightup",
    name: "Cards light up with votes",
    sentence: "Cards on a Creative board glow in the session's colour as they gather votes, the most-voted card brightest, with the faces of the people who voted pressed onto the card's edge. Dim cards without votes, in the session's More menu, lets the lit ones stand out on your screen only.",
    where: "Creative, the cards of a session and its More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLightUp" },
  },
  // Creative: Catch me up (apps/creative/src/catchMeUp.ts), from the "catch up" on the home of Vinny's "Apps made
  // together" prototype. Worked out on this device; nothing is sent.
  {
    id: "catchmeup",
    name: "Catch me up",
    sentence: "Walk into a Creative session that is already under way, or look away from one for a few minutes, and a short story tells you what you missed: who got it going, what came in and where, what was decided, who came and went, and where everyone is now. Replay plays the missed minutes back on the board in a few seconds, and Take me there brings the group's place into view.",
    where: "Creative, the top of a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCatchMeUp" },
  },
  // Creative: Catch up on a session (apps/creative/src/catchUp.ts); when you were last here is kept on this device only.
  {
    id: "catchup",
    name: "Catch up on a session",
    sentence: "Opening a Creative session you have been in before says in one line what other people added since you were last here, and from whom, marks those cards, and walks you through them one at a time with Show me.",
    where: "Creative, the top of a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCatchUp" },
  },
  // "Apps made together" (Vinny's live-building prototype): comment pins on the board, taken further for Creative: pins on a
  // card follow it, close pins gather into one bubble, replies wiggle a pin, and resolving lets it go (pins.ts in Creative).
  {
    id: "pins",
    name: "Comment pins",
    sentence: "Pin a comment on a Creative card or on a spot in a lane, and everyone in the session sees it drop in. Reply in a short thread, mention someone with @, and resolve it when it is done. Pins close together gather into one bubble, and the Comment pill lists them all.",
    where: "Creative, on a session's board (press C or Comment)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPins" },
  },
  // Creative: Card reactions (reactions.ts in the Creative app), from a marked.dev reference of reaction pills.
  {
    id: "reactions",
    name: "Card reactions",
    sentence: "Each Creative card can take a quick reaction, apart from the votes: the same five marks as a live session's reactions, counted on small pills that say who reacted. While the votes are hidden, so are other people's reactions.",
    where: "Creative, under each card's text",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsReactions" },
  },
  // Creative: Card stacks (stacks.ts in the Creative app), from Dribbble shots of affinity mapping, where like notes pile up
  // into themes.
  {
    id: "stacks",
    name: "Card stacks",
    sentence: "Similar Creative cards can sit in a pile under one card, so a crowded lane reads as a few themes. Drag a card onto another, or use Stack onto in its menu; the top card counts what is under it and opens to show the pile.",
    where: "Creative, on each lane's cards",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsStacks" },
  },
  // Creative: Session marks (marks.ts in the Creative app), from vibrant.design's "ASCII Glow Focus Cards", whose generated
  // glyph art glows on each card.
  {
    id: "marks",
    name: "Session marks",
    sentence: "Each Creative session gets a small mark of its own, a field of glyphs in its kind's colour. One glyph lights for each card, so an empty session is an outline and a busy one glows; a live session's mark twinkles and one still to come is faint.",
    where: "Creative, on the list of sessions and beside a session's title",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsMarks" },
  },
  // vibrant.design's "Letterfield Lamp-Lit Writing" (Anirudh Pareek), taken further for a group: a timed round of quiet writing
  // in which other people's cards wait face down and turn over together at the end.
  {
    id: "round",
    name: "Writing round",
    sentence: "Whoever runs a Creative session can start a few quiet minutes of writing. Other people's new cards wait face down at the foot of their lane, the lane you write in is lit warm, and when the time is up the cards turn over one after another.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsRound" },
  },
  // "Apps made together" (Vinny's live-building prototype): waves, reactions that fly up, a room that feels alive, taken
  // further for Creative: reactions from where each person is, combos, a chorus when the room agrees, and waves back.
  {
    id: "play",
    name: "Playful sessions",
    sentence: "In a live Creative session, reactions rise from the card each person is looking at, each kind moving its own way, and quick repeats count up on one mark. When several people send the same reaction together it becomes a chorus. You can wave at everyone or say a short line at the card you are on, two waves that answer each other are a high five, and the board celebrates when everyone has added a card or voted.",
    where: "Creative, in a live session (More › Wave at everyone, Say something, Play sounds)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPlay" },
  },
  // "Apps made together" again: a room that marks the moments it gets to. Taken further for Creative: a few days in the year
  // that belong to everyone, where the decoration is the people in the room (a bulb each), and moments the board did not
  // mark before, all on Playful sessions' one moment line rather than a second one (occasions.ts).
  {
    id: "occasions",
    name: "Lights on special days",
    sentence: "On a few days of the year that belong to everyone (the year's last sessions, a new year, the longest night and the longest day, the first days of spring and autumn) a string of lights hangs across a Creative board, one bulb for each person there in their colour, and it ripples when the group gets somewhere. The board also marks when every lane has a card, when everyone picked the same card, the first card of a new year, and midnight on New Year's Eve if you are together.",
    where: "Creative, at the top of a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsOccasions" },
  },
  // The helper beside the builders in Vinny's "Apps made together" prototype, taken into a Creative session as a bot the
  // group invites: it works on each device from the cards alone, with no model and no new permission (helper.ts).
  {
    id: "helper",
    name: "Session helper",
    sentence: "Invite a helper into a Creative session, plainly marked as a bot. Ask it to find cards that say the same thing and name the theme, sum up where the session stands, argue the other side of a card with a few questions, or give the room a prompt. Riding along, it offers a prompt when the room goes quiet and sums up when a part of the session ends. It works from the cards on your device and sends nothing anywhere.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHelper" },
  },
  // Narrow windows and touch: HTML drag and drop does nothing under a finger, so on a touch screen Creative's cards could
  // not be moved at all. Holding one now lifts it into a ghost that follows the finger (holdMove.ts, HoldMove.tsx).
  {
    id: "holdmove",
    name: "Move cards by holding them",
    sentence: "On a touch screen, rest a finger on a card in a Creative session and it lifts, leans as you carry it, and drops into the lane you let go over. With one lane shown at a time, hold it over another lane's name, or at the side of the screen, and that lane opens under your finger. Over the middle of another card it joins that card's stack when Card stacks is on. Let go in its own lane to put it back.",
    where: "Creative, holding a card in a session on a touch screen",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHoldMove" },
  },
  // Narrow windows and touch, part two: with one lane at a time the other lanes are out of sight, and so is what happens
  // in them. Their tabs say it instead (laneLife.ts, LaneLifeWatch.tsx).
  {
    id: "lanelife",
    name: "Who is on each lane",
    sentence: "When a narrow window shows one Creative lane at a time, each hidden lane's tab shows small faces of the people in the live session who are on a card there, and how many cards others added there since you last opened it (+2). Opening the lane clears the count, and a screen reader hears new cards once.",
    where: "Creative, the lane tabs of a session in a narrow window",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLaneLife" },
  },
  {
    id: "thumbreach",
    name: "Buttons at the bottom on a phone",
    sentence: "When a narrow window shows one Creative lane at a time, a small dock at the foot of the screen holds the lane before and after, Add a card for the lane shown, a dot per lane, and Raise hand once the live session has started, where a thumb can reach them.",
    where: "Creative, the foot of a session in a narrow window",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsThumbReach" },
  },
  // "Apps made together" (Vinny's live-building prototype), taken further: the group votes on what to build, one person steers
  // at a time, one person's Builder builds it live for everyone (planned steps, the part being changed, the screen growing)
  // over the work.together link (docs/design/creative-build-together.md).
  {
    id: "together",
    name: "Build an app together",
    sentence: "In a Creative build session, one person's Builder builds one app for everyone. One person at a time steers, sending the most-voted card (or their own words) to be built, and the turn passes on after each build. Nothing builds until the person whose Builder it is presses Build it. Everyone watches the planned steps, the part being changed and the app's screen grow, and Finish shows who made it together. Builder's own Build together from Creative switch has to be on too.",
    where: "Creative build sessions, above the lanes (More › Build an app together)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTogether" },
    alsoNeeds: "togetherbuilder",
  },
  // Not from the hub's ranking: a browser's hovering "+ Add" pill whose new panes pour out of it (Dia's Splits). One menu
  // in the kit (pour.tsx), built on the shared springs; one switch per app, as each app reads its own.
  {
    id: "pour",
    name: "Quick Add on a board",
    sentence: "A small Add pill rests at the top of the board and wakes as you near it. Its sheet holds the shapes you add most; a new shape pours out of the pill into the middle of the view, and shapes dragged onto the pill are kept in its pocket to pour back later.",
    where: "Canvas, the top of the board (or Alt+A)",
    switch: { kind: "app", app: CANVAS_APP, key: "labsPour" },
  },
  {
    id: "pourcreative",
    name: "Quick Add in Creative",
    sentence: "A small Add pill rests at the top of a session's board. Pick a lane and its Add box pours out of the pill, ready to type; cards dragged onto the pill are kept in its pocket to pour back as new cards.",
    where: "Creative, the top of a session's board (or Alt+A)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPour" },
  },
  {
    id: "pourbuilder",
    name: "Quick Add in Builder",
    sentence: "A small Add pill rests at the top of the visual studio. Its sheet holds the blocks for what you are making; a new block pours out of the pill onto the artboard, and blocks dragged onto the pill are kept in its pocket to pour back later.",
    where: "Builder, the top of the visual studio (or Alt+A)",
    switch: { kind: "app", app: BUILDER_APP, key: "labsPour" },
  },
  // Start hub: Fifteen seconds (start.html#fifteen), built on setup's Quick start, Rooms and Seasons.
  {
    id: "fifteen",
    name: "Set up from one sentence",
    sentence: "Setup's first screen asks one sentence: what you mostly use Mini for, what the agent does before acting, and when your day starts. Mini turns it into a first room, a start page, quiet hours and a starting leash that is never looser than today's default, each shown as a plain sentence you can undo before anything is kept. Nothing leaves this device.",
    where: "Setup's first screen: \"Or say it in one sentence\"",
    switch: { kind: "core", key: "labs.fifteen" },
    place: "start",
  },
  // Shell hub: Intent tiling (shell.html#intent-tiling). A small rule-based reader of your words, on this device.
  {
    id: "intenttile",
    name: "Arrange panes by describing",
    sentence: "Type what you are about to do, like \"compare these two flights\" or \"write the reply while reading the thread\", and Mini arranges the panes for it, shows a because line for every choice before you press Arrange, and puts it all back with one undo. A small set of word rules on this device reads your words and the views you have open: no model is called, nothing leaves the device, and nothing is closed or run.",
    where: "Arrange in the top bar: \"Describe what you're about to do\"; the command bar: \"Arrange for\"",
    switch: { kind: "core", key: "labs.intenttile" },
    place: "panes",
  },
  // Portal hub: Policy you can read (portal.html#policy). Lives in the Portal app, so the switch is the Portal's own setting.
  {
    id: "policyread",
    name: "Policy you can read",
    sentence: "Your organisation's policy for Mini reads as plain sentences, each saying what it changes for you, where it comes from and who enforces it; admins see the same sentences rewrite themselves as they edit a policy, marked where the draft would be tighter or looser. It only reads: nothing is saved, published or sent.",
    where: "Portal › Home, and Portal › Policies for admins",
    switch: { kind: "app", app: PORTAL_APP, key: "labsPolicyRead" },
  },
  // Settings hub: Kind failures, the copy rules under Pre-mended (settings.html#kind). One catalogue of plain sentences
  // (pages/common/kindFailures.ts) for the shell's error toasts (`failToast` in store.ts) and its error cards (ErrorState).
  {
    id: "kind",
    name: "Errors with a fix you can press",
    sentence: "When something fails, Mini says in plain words what happened, what is still safe and the one thing to do, with a button for the fix it can make itself: try again, reload the window, or open the right settings. The error code moves behind Details.",
    where: "Error notices and error cards across Mini",
    switch: { kind: "core", key: "labs.kind" },
    place: "notices",
  },
  // Browse hub: X-ray, first step. The engine counts the other origins a page's own requests reached, per document and in
  // memory only (CONTRACT origins); the Browser groups them by site in Site information.
  {
    id: "xray",
    name: "Other sites a page contacts",
    get sentence() { return `Site information lists the other sites a page sent requests to since it loaded, with a count for each and what kind of things it fetched, and can outline on the page itself what each one put there, or hold ${keyWord("Alt")} on a page to see the outlines while held. Only sites and counts are kept, in memory, and they go when the page closes.`; },
    get where() { return `Browser, in Site information, or hold ${keyWord("Alt")} on a page`; },
    switch: { kind: "app", app: BROWSER_APP, key: "labsXray" },
  },
  // Frontier hub: Patch cables (frontier.html#patch-cables), the Wild form of Living seams. The shell carries what one pane
  // shows into another pane on this device while the person keeps a cable plugged in (state/cables.ts, cablesStore.ts).
  {
    id: "cables",
    name: "Connect two panes",
    sentence: "Drag a cable from one pane's output to another pane's input, and while it stays plugged in what you select in a pane, or Schedule's next event, crosses into Notes as a new line or into the Agent's message box as a draft, each crossing shown on the cable and listed so you can undo it or unplug. Only you plug a cable, it moves things between apps on this device and nowhere else, and the Agent only ever gets a draft it never sends.",
    where: "The plug buttons in a pane's header when two or more panes are open; the cable's count opens its list",
    switch: { kind: "core", key: "labs.cables" },
    place: "panes",
  },
  // Start hub: The next thing (start.html#mise, superseded there by Mise en place; built as its own lab). One suggestion on
  // the start page, the single next thing you are likely to want, computed on this device from what Mini already keeps.
  {
    id: "nextthing",
    name: "The next thing",
    sentence: "An empty pane shows one suggestion, the single next thing you are likely to want (the meeting about to start and its notes, the draft you left, the room you open at this hour), with a line saying why and one press to open it. It only opens and arranges; nothing is sent or run, and Not now is remembered on this device.",
    where: "An empty pane, and the command bar: \"The next thing\"",
    switch: { kind: "core", key: "labs.nextthing" },
    place: "history",
  },
  // Browse hub: Co-pilot terminal (browse.html#copilot-terminal). Lives in the Terminal app (copilot.ts), so the switch is
  // Terminal's own setting. Built locally: history and a small catalogue, no network, no model; it never runs anything.
  {
    id: "copilot",
    name: "Finish commands as you type",
    sentence: "As you type in Terminal, a grey suggestion completes the command from your own history there or a short built-in list, and a plain line says what it will do, with a warning on destructive commands such as rm -rf or a force push. The right arrow fills it in; nothing runs until you press Enter, and nothing leaves this computer.",
    where: "Terminal, at the prompt",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsCopilot" },
  },
  // Apps hub: Capital in plain sentences (apps.html#capital-sentences). Lives in the Capital app (sentences.ts), so the switch is
  // Capital's own setting. Fixed rules and templates over the weekly patterns Capital already counts on this device: no network, no
  // model; it only reads, never changes a record, and states facts rather than advice. The Sentences / Numbers switch, the narrow
  // fold and the sentence-to-row links live in Capital too (wordsView.ts, PatternsView.tsx, PlainSentences.tsx).
  {
    id: "capitalwords",
    name: "Capital in plain sentences",
    sentence: "Above the numbers on Capital's 7-day patterns, a few plain sentences say what changed since the week before and what stands out, such as which category grew or which day was fullest. Tap a number to see the figure it rests on, or Show rows to light every row a sentence was built from. Show both, the sentences alone or the numbers alone (remembered on this computer); in a narrow pane the numbers fold under the sentences. Worked out on this computer; it only reads and gives no advice.",
    where: "Capital, 7-day patterns",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsCapitalWords" },
  },
  // Lives in Capital (planDay.ts, PlanDayPanel.tsx). The Board is only read, and only once the panel is open.
  {
    id: "plandayhours",
    name: "Plan the day in one go",
    sentence: "Tick what today is for, from your Board tasks, your open backlog, yesterday or the same weekday last week, and Capital lays it into your free hours between 8 AM and 6 PM, one hour each. Shift the hours, then plan them all with one press; one Undo takes them back.",
    where: "Capital, Today: Plan the day",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsPlanDayHours" },
  },
  // Lives in Capital (fillDay.ts, FillHours.tsx, useDayTook.ts). Schedule, Focus and the Board are only read, and only with the switch on.
  {
    id: "fillhours",
    name: "Fill in hours from your day",
    sentence: "A quiet line on Capital's Today says which hours are not here yet, from the meetings on your Schedule, the blocks Focus kept and the tasks you finished on the Board; in the morning it says so for yesterday. It opens a short list, an hour to a line: tick, change or leave out, give a value if you like, then add them with one press and one Undo. Private events come without their name and stay out unless you tick them. Nothing is added without your press.",
    where: "Capital, Today: Fill them in",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsFillHours" },
  },
  // Apps hub: The day as a river (apps.html, "The day as a river"). Lives entirely in Schedule (river.ts, RiverView.tsx), so the
  // switch is Schedule's own setting. It reads only Schedule's events and the Team board tasks Schedule already shows, and a
  // planned block is an Only me event on this device: nobody is invited, told or emailed, and events with guests are never changed.
  {
    id: "river",
    name: "The day at a glance",
    sentence: "Schedule shows a day as one river, running down or across as you choose: events are stones, short check-ins float on it as buoys, Team board tasks due that day stand on the bank as flags at their due time, free time is open water labelled in plain words such as \"45 minutes free before Design review\", overlaps show as a narrowing, a narrow pane and the Up next widget (and its preview in the Widget Gallery) show the next two islands and the water between them, and you can drop a Team board task into open water to plan it as a block that stays on this device (an Only me block where the schedule is shared), with an undo.",
    where: "Schedule, the River view",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsRiver" },
  },
  {
    id: "wrapup",
    name: "Wrap up the day",
    sentence: "From 4 PM until midnight, a card shows what your apps recorded as finished today, what is still open and what is first on Schedule tomorrow, with one line you can write for the next day.",
    where: "The top of the Dashboard, from 4 PM",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsWrapup" },
  },
  {
    id: "lookcloser",
    name: "Look closer",
    sentence: "Widgets that hold more than fits get a Look closer button that opens them large, with every row, a bigger chart and its values, Refresh and a way to their app.",
    where: "On a Dashboard widget, the magnifier beside Refresh",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsLookcloser" },
  },
  {
    id: "calmboard",
    name: "Only what changed",
    sentence: "Adds an Only what changed button that softens widgets saying the same as when you last looked today and marks the others with the word Changed.",
    where: "The Dashboard's bar, beside Refresh",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsCalmboard" },
  },
  {
    id: "dayparts",
    name: "A dashboard for each part of the day",
    sentence: "Lets you mark widgets to show only in the morning, the daytime or the evening, so the Dashboard is shorter and fits the moment.",
    where: "Dashboard: Edit, then a widget's Edit widget menu",
    switch: { kind: "app", app: DASHBOARD_APP, key: "labsDayparts" },
  },
  {
    id: "leftoff",
    name: "Pick up where you left off",
    sentence: "The Up next and Blockers lines of your own last check-in wait above the form, so you can mark each one done, still going or dropped as you write the new one.",
    where: "Check-ins, above the form",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsLeftOff" },
  },
  {
    id: "blockersstay",
    name: "Blockers that stay",
    sentence: "Gathers the blockers from each person's latest check-in in one list, with who wrote each, since when, and for how many check-ins in a row.",
    where: "Check-ins, above Recent check-ins",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsBlockersStay" },
  },
  {
    id: "healthweeks",
    name: "How it is going, week by week",
    sentence: "Shows the health your check-ins gave in each of the last 8 weeks, with one plain sentence about it. Press a week to see only its check-ins.",
    where: "Check-ins, under Recent check-ins, once two weeks have a check-in",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsHealthWeeks" },
  },
  {
    id: "roundup",
    name: "Weekly round-up",
    sentence: "Adds a Round-up button that gathers one week's check-ins from everyone into a single page, by person or by section, to read or copy.",
    where: "Check-ins, beside Recent check-ins",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsRoundUp" },
  },
  {
    id: "whosin",
    name: "Who has checked in",
    sentence: "In a shared project, a quiet line says how many people have checked in today or this week and who has not yet.",
    where: "Check-ins in a shared project, under Recent check-ins",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsWhosIn" },
  },
  {
    id: "sayitshort",
    name: "Read it at a glance",
    sentence: "Shows each check-in as short lists of what is completed, up next and blocking, with counts, and folds long lists until you press Show all.",
    where: "Check-ins, under Recent check-ins",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsAtAGlance" },
  },
  {
    id: "whatholds",
    name: "What is holding the release",
    sentence: "Under the readiness counts in Release gates, a list names the blocked, overdue and unapproved high-risk tasks and the open sign-offs behind them. Press a task to open it on the Board.",
    where: "Check-ins, Release gates, under the readiness counts",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsWhatHolds" },
  },
  {
    id: "saidanddone",
    name: "What you said, what happened",
    sentence: "Above the check-in form, one line says what became of the Up next lines of your own last check-in: done, under way, blocked, not started, or not on the board. Open it to see each line, open its task, or carry what is not done into this one.",
    where: "Check-ins, above the form",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsSaidAndDone" },
  },
  {
    id: "nexttotasks",
    name: "Up next into tasks",
    sentence: "After you post a check-in, one quiet line offers to put its Up next lines that match no open task on the board. Choose which, give any a due date, and each is added once, assigned to you.",
    where: "Check-ins, under the form, after you post",
    switch: { kind: "app", app: CHECKIN_APP, key: "labsNextToTasks" },
  },
  {
    id: "walkboard",
    name: "Walk the board",
    sentence: "Runs a stand-up from the board, one person at a time: what is in progress, blocked or overdue, done recently and next, with a quiet clock and a summary to copy. It changes no task and tells nobody.",
    where: "Board: More, Walk the board",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsWalkBoard" },
  },
  {
    id: "whohasroom",
    name: "Who has room",
    sentence: "Shows how the board's open tasks are spread, person by person and in no ranking, with the tasks nobody has at the top, ready to hand to someone with an undo.",
    where: "An organisation's Board: More, Who has room",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsWhoHasRoom" },
  },
  {
    id: "quietcards",
    name: "Cards gone quiet",
    sentence: "A started card that nobody has edited or moved for a while says so, such as No change in 9 days, and Filters gets a Gone quiet chip while there is one. You choose 3, 5, 7 or 14 days.",
    where: "Board, on the cards and under Filters",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsQuietCards" },
  },
  {
    id: "sinceyou",
    name: "Since you last looked",
    sentence: "When you come back to a board after half an hour or more, one line says what changed since this device last had it open, and Show them keeps only those cards on screen.",
    where: "At the top of a board you come back to",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsSinceYou" },
  },
  {
    id: "tasksfromlist",
    name: "Tasks from a list",
    sentence: "Paste or type several lines, check them as tasks, and add up to 50 at a time to a column you choose, with @name and due Fri at the end of a line read as who and when.",
    where: "On a board you can change: More, then Add from a list",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsTasksFromList" },
  },
  {
    id: "columnroom",
    name: "Room in a column",
    sentence: "Say how many cards a column should hold at once, and its header says when it holds more. Nothing is blocked, and the number is yours alone on this device.",
    where: "On the board, press the number beside a column's name",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsColumnRoom" },
  },
  {
    id: "severaltasks",
    name: "Change several tasks",
    sentence: "Select more than one task, then move them, hand them to someone or change their due date in one go. Tasks that need a review or wait for unfinished work are left alone and named.",
    where: "Board, point at a card and tick its box, or More, then Select tasks",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsSeveralTasks" },
  },
  {
    id: "dueahead",
    name: "Due dates ahead",
    sentence: "A slim strip shows how many open tasks are due on each of the next 14 days, tasks past their date first. Press a day to see only its tasks.",
    where: "Board, above the columns",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsDueAhead" },
  },
  {
    id: "plantoday",
    name: "Plan today",
    sentence: "Pick the few tasks you mean to do today, in order, and see whether they fit in the time you have left. Tasks that slipped are added or given a new date in one press. What you pick stays on this device.",
    where: "Board, More menu: Plan today, or press T",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsPlanToday" },
  },
  {
    id: "weekboard",
    name: "The week on the board",
    sentence: "See the board's tasks by the day they are due, and drag a card to a day to give it that date. Tasks that slipped can be spread over the week: you see where each would go before anything changes, and one undo takes it back.",
    where: "Board, the view named Week",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsWeekBoard" },
  },
  {
    id: "inboxbrief",
    name: "Conversations as briefs",
    sentence: "The Inbox says whose turn each conversation is. Opening one shows what is still asked, the dates it names and what was agreed, and you can answer one question right beside it. Put one aside until a day it names, and undo what you just sent.",
    where: "Board: Inbox",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsInboxBrief" },
  },
  {
    id: "messagesbrief",
    name: "Portal messages as briefs",
    sentence: "Portal's Messages read the way Board's Inbox does: whose turn it is, what is still asked, and an answer beside its question. Put one aside until later, and undo what you just sent.",
    where: "Portal: Messages",
    switch: { kind: "app", app: PORTAL_APP, key: "labsMessagesBrief" },
  },
  {
    id: "focustasks",
    name: "Start from your tasks",
    sentence: "Before a block starts, Focus lists your own open tasks from the Team board, due soon first. Press one to use it as the intention, and open it again when the block completes.",
    where: "Focus, under the Start button",
    switch: { kind: "app", app: FOCUS_APP, key: "labsFocusTasks" },
  },
  {
    id: "parkthought",
    name: "Park a thought",
    sentence: "While a block runs, a small field under the timer puts a line aside so you can carry on. When the block ends, make each one a task or a note, copy it or clear it.",
    where: "Focus, under the timer while a block runs",
    switch: { kind: "app", app: FOCUS_APP, key: "labsParkThought" },
  },
  {
    id: "besthours",
    name: "When you focus best",
    sentence: "Focus adds up your finished blocks from the last 60 days by hour and by weekday, and says in one plain sentence when most of them ran.",
    where: "Focus, below Recent focus, once you have 8 finished blocks on 4 days",
    switch: { kind: "app", app: FOCUS_APP, key: "labsBestHours" },
  },
  {
    id: "nextstep",
    name: "Leave yourself a next step",
    sentence: "When a focus block ends, one optional line asks what comes next, and that step is offered the next time you open Focus or set up the same thing.",
    where: "Focus, under a block that has just ended",
    switch: { kind: "app", app: FOCUS_APP, key: "labsNextStep" },
  },
  {
    id: "blockplan",
    name: "Plan a few blocks",
    sentence: "Line up two to five focus blocks with short breaks and see when each would start and end. Each next one is offered when a block ends; nothing starts by itself.",
    where: "Focus, Plan a few blocks under the Start button",
    switch: { kind: "app", app: FOCUS_APP, key: "labsBlockPlan" },
  },
  {
    id: "quietdial",
    name: "A calmer timer",
    sentence: "While a focus block runs, choose what the dial and the window title show: the full clock, minutes only, or just the ring. The exact time shows when you point at the dial or press it.",
    where: "Focus, the small menu under the dial while a block runs",
    switch: { kind: "app", app: FOCUS_APP, key: "labsQuietDial" },
  },
  // Two apps share it, so the switch is Mini's own: the shell tells both (frame/sitesWait.ts).
  {
    id: "siteswait",
    name: "Sites that wait while you focus",
    sentence: "Choose sites in Focus. While a block runs, a page on one of them is kept for later: a calm card stands in its place, with a way back and a way to open it anyway for 5 minutes. When the block ends, Focus lists what it kept. Everything stays on this device.",
    where: "Focus, under the Start button, and the Browser, in place of the page",
    switch: { kind: "core", key: "labs.siteswait" },
    place: FOCUS_APP,
  },
  {
    id: "plannednext",
    name: "Start what you planned",
    sentence: "Before a block starts, one card shows what is planned for now or next, from Schedule or the tasks you picked for today. Start uses its title and length, and ends the block before anything else on your schedule.",
    where: "Focus, one card under the Start button",
    switch: { kind: "app", app: FOCUS_APP, key: "labsPlannedNext" },
  },
  {
    id: "focusgoal",
    name: "A focus goal for the week",
    sentence: "Set how many hours you want to focus this week, and hours for up to three things. One quiet line under the timer says how much is done and what it takes from here, and pressing it opens the week by day.",
    where: "Focus, one line under the Start button",
    switch: { kind: "app", app: FOCUS_APP, key: "labsFocusGoal" },
  },
  {
    id: "findtime",
    name: "Find a time",
    sentence: "When an event has people on it, the form offers the next working hours when nobody on it is busy on this schedule, and says who is busy at the time you chose.",
    where: "Schedule, in the event form, once you add people",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsFindTime" },
  },
  {
    id: "holdfocus",
    name: "Hold focus time",
    sentence: "One line says how many open stretches of 90 minutes or more are left in the week, and a press holds one as an Only me event on this device, with an undo.",
    where: "Schedule, above the hours in Week and Day",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsHoldFocus" },
  },
  {
    id: "secondclock",
    name: "Second clock",
    sentence: "Shows one more city's time beside each hour in Week and Day, and under an event's start and end, with the day when it is another one there.",
    where: "Schedule, Week or Day: the clock button above the hours",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsSecondClock" },
  },
  {
    id: "typeevent",
    name: "Type an event",
    sentence: "New event first shows one line that turns plain English, such as “Design review Tue 3pm 45 min with Asha”, into a filled event form to look at before you save.",
    where: "Schedule, press New event",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsTypeEvent" },
  },
  {
    id: "dayload",
    name: "How full each day is",
    sentence: "In the Week view, each weekday shows a slim bar and a few words for how much of its working hours your events cover.",
    where: "Schedule, Week view, under each day's name",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsDayLoad" },
  },
  {
    id: "endearly",
    name: "End a little early",
    sentence: "A new event whose length you have not chosen starts out a little shorter (an hour becomes 50 minutes), with one press for the full length.",
    where: "Schedule, in the New event form, under the times",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsEndEarly" },
  },
  {
    id: "sharefree",
    name: "Share when you are free",
    sentence: "Copy my free times lists your open times in working hours over the next 3, 5 or 10 working days. Leave some out, then copy a short text with days and times only.",
    where: "Schedule, More menu: Copy my free times",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsShareFree" },
  },
  {
    id: "everyonesday",
    name: "Everyone's day",
    sentence: "In Day, shows one narrow column for each person named on this schedule, yours first, and marks where nobody shown is busy. Press an open time to start an event with them.",
    where: "Schedule, Day view, More menu: Everyone's day",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsEveryonesDay" },
  },
  {
    id: "notetodos",
    name: "To-dos from your notes",
    sentence: "An open checkbox in a note that names a date, like \"Send the photos 12 Jan\", shows on that day beside your events. Press it to open the note at that line. Only you see it, and Notes is only read.",
    where: "Schedule, the all-day row; More menu: To-dos from Notes",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsNoteTodos" },
  },
  // Articles (docs/design/articles.md, "The short version"): one `condense` call for each post, on a press, never several posts in one.
  {
    id: "newsshort",
    name: "The short version",
    sentence: "Puts each new post in one line, by site, with posts about the same thing from several sites in one line. Press a line to read the post. Your model writes the lines when you press, one post at a time, and can miss things; without a model you see each post's own first sentence.",
    where: "Articles, New: \"The short version\", when three or more posts are new",
    switch: { kind: "app", app: ARTICLES_APP, key: "labsShort" },
  },
  {
    id: "fittasks",
    name: "Fit my tasks into the week",
    sentence: "Tick your open Board tasks and get a time for each, in working hours, around your events and before it is due. Move a time or leave one out, then add them all as Only me blocks, with one Undo.",
    where: "Schedule, Week and Day, More menu: Fit my tasks",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsFitTasks" },
  },
  {
    id: "repeatweek",
    name: "Repeat a week",
    sentence: "Repeat a week lists the single events of a week that you host or are on, and makes the ones you tick again in another week at the same times, with one undo.",
    where: "Schedule, More menu: Repeat a week…",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsRepeatWeek" },
  },
  {
    id: "weekwent",
    name: "Where the week went",
    sentence: "Where the week went says how many hours of the week shown were in events you host or are on, how that compares with the week before, the longest open stretch, and what took the most time.",
    where: "Schedule, Week view, More menu: Where the week went…",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsWeekWent" },
  },
  {
    id: "bring",
    name: "Have things ready for a meeting",
    sentence: "Put notes, files, pages and apps on an event and open them all with one press when it starts. Only you see the list, also on a team's event. For a repeating event, a thing can come every time.",
    where: "Schedule, in an event: \"Have ready\"",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsBring" },
  },
  {
    id: "todos",
    name: "To-dos in one place",
    sentence: "Every open checkbox from all your notes on one page, grouped by the date in the line. Tick one there and it is ticked in its note, with Undo for a few seconds; press its words to open the note at that line.",
    where: "Notes list: \"To-dos\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsTodos" },
  },
  {
    id: "todaynote",
    name: "A note for today",
    sentence: "Today opens a note titled with today's date, made the first time you press it. To-dos left open in your last daily note come over in one press, with Undo, and arrows walk between the days. For notes on this device.",
    where: "Notes list: \"Today\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsToday" },
  },
  {
    id: "quickinsert",
    name: "Type / to add",
    sentence: "Type / in a note for a small menu that adds a heading, to-do, list, table, date and more, or [[ to link another note. Pasted spreadsheet cells become a table, and an address pasted over words makes a link.",
    where: "Notes, in a note's text: type \"/\" or \"[[\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsQuickInsert" },
  },
  {
    id: "outline",
    name: "Outline of a long note",
    sentence: "A note with three or more headings gets an outline beside its text, or behind one button in a narrow pane. It marks where you are, shows to-dos done under each heading, and takes you to the one you press.",
    where: "Notes, a note with three or more headings: \"Outline\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsOutline" },
  },
  {
    id: "findnote",
    name: "Find and replace in a note",
    get sentence() { return `Press ${formatShortcut("Mod+F")} in an open note for a bar that marks and counts every match. Enter goes to the next one, and Replace changes one or all of them, each with one Undo.`; },
    get where() { return `Open note: ${formatShortcut("Mod+F")}, or More, "Find in this note"`; },
    switch: { kind: "app", app: NOTES_APP, key: "labsFindInNote" },
  },
  {
    id: "relatednotes",
    name: "Notes that belong together",
    sentence: "Under the open note, up to three other notes that share its unusual words or tags and are not linked yet, each with what they share. Open one, or press Link to add it at the end, with Undo. Worked out on this device; no model is called.",
    where: "Open note: \"Related notes\" under the text",
    switch: { kind: "app", app: NOTES_APP, key: "labsRelated" },
  },
  {
    id: "noteconnections",
    name: "How your notes connect",
    sentence: "Shows one note with the notes that link to it and the notes it links to, each with the sentence the link is in. To tidy lists links that lead nowhere and notes with the same title, each fixed in one press with Undo. After a title changes, it offers to update the links to it.",
    where: "Notes list: \"Connections\"; open note: More, \"Show connections\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsConnections" },
  },
  {
    id: "followup",
    name: "A follow-up from meeting notes",
    sentence: "Makes a message ready to copy from a note's own lines: what was decided, who does what, and what is still open. Edit it, choose which lines go in, then copy it or save it as a note. Nothing is sent, and no model is called.",
    where: "Open note: More, \"Write a follow-up…\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsFollowUp" },
  },
  {
    id: "notetables",
    name: "Tables that are easy to fill in",
    sentence: "With the caret in a table, a small bar adds a row or a column, lines the columns up, or deletes one. Tab moves from cell to cell and makes a new row at the end. Each step has one Undo.",
    where: "Open note: a small bar when the caret is in a table",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteTables" },
  },
  {
    id: "asknotes",
    name: "Ask your notes",
    sentence: "Ask a question in the search box and get an answer made only from your notes, each sentence beside the line it came from. When they don't say, it says so. Your question and the lines that may answer it go to the model you chose in Settings › Models, only when you ask.",
    get where() { return `Notes list: type in the search box, then "Ask your notes" or ${formatShortcut("Mod+Enter")}`; },
    switch: { kind: "app", app: NOTES_APP, key: "labsAsk" },
  },
  {
    id: "notetemplates",
    name: "Your own templates",
    sentence: "Make a template out of a note you already have. Mini marks what changes each time by comparing it with your other notes like it, fills in today's date, and Tab goes from blank to blank. Your templates stay on this device.",
    where: "Open note: More, \"Make a template…\", then \"Start from\" in a new note",
    switch: { kind: "app", app: NOTES_APP, key: "labsTemplates" },
  },
  {
    id: "notepictures",
    name: "Pictures in notes",
    sentence: "Paste a screenshot or drop a photo into a note and it shows there. The picture is kept in your Pictures folder, and the note stays plain text with a line that names it. Press a picture to see it large. Pictures on the web stay links.",
    where: "Open note: paste or drop a picture; it shows in Preview and in a row under the text",
    switch: { kind: "app", app: NOTES_APP, key: "labsPictures" },
  },
  {
    id: "picknotes",
    name: "Pick several notes",
    sentence: "Pick several notes in the list, then pin them, add or take off a tag, join them into one, save them as files or move them to Trash together. One Undo takes the whole job back.",
    where: "Notes list: the tick box on a row",
    switch: { kind: "app", app: NOTES_APP, key: "labsPickNotes" },
  },
  {
    id: "tidytags",
    name: "Tidy your tags",
    sentence: "See every tag you use and how often. Rename one everywhere, join two that mean the same, or take one off all its notes. Notes points out tags that differ by a letter. One Undo puts a change back.",
    where: "Notes list: \"Tags\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsTags" },
  },
  {
    id: "noteparts",
    name: "Move and split parts of a note",
    sentence: "A note with headings can be put in order by its parts. Move a part up or down, fold the ones you are not reading, or make a part its own note and leave a link where it was. One Undo takes back each step.",
    where: "Open note with headings: More, \"Arrange the parts…\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteParts" },
  },
  {
    id: "noteformat",
    name: "Format the words you choose",
    sentence: "Choose some words in a note and a small bar offers bold, italic, a link, a list, a to-do or a heading. The usual keys work too. Press again to take it off, and Undo works as always.",
    where: "Open note: choose some words",
    switch: { kind: "app", app: NOTES_APP, key: "labsFormat" },
  },
  {
    id: "printnote",
    name: "Print a note",
    sentence: "Print the open note, or save it as a PDF from the print window. Headings, to-dos, tables and pictures come out in black on white, with a page number and none of Mini around them.",
    where: "Notes: a note's More, \"Print or save as PDF\", or Mod+P",
    switch: { kind: "app", app: NOTES_APP, key: "labsPrint" },
  },
  {
    id: "teamnote",
    name: "A team note for today",
    sentence: "Adds Today to a team's notes: everyone who presses it lands in the same note, titled with the date. Write my line puts your name at the end, ready to type, and arrows walk between the days.",
    where: "Notes in a team workspace or project, top of the list: \"Today\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsTeamToday" },
  },
  {
    id: "filepreviews",
    name: "See files, not just names",
    sentence: "Pictures show as pictures in the preview, Markdown is laid out as a page with its raw text one press away, and a folder that holds pictures can show them as a grid. Nothing in your files changes.",
    where: "Files: pick a picture or a Markdown file, or \"Pictures\" above the list",
    switch: { kind: "app", app: FILES_APP, key: "labsPreviews" },
  },
  {
    id: "filetables",
    name: "Sort and add up a table",
    sentence: "A CSV or TSV file opens as a table you can work with: press a heading to sort, type to keep only the rows you want, and read the total, average, lowest and highest of each number column under it. The file never changes.",
    where: "Files: pick a CSV or TSV file",
    switch: { kind: "app", app: FILES_APP, key: "labsTables" },
  },
  {
    id: "pickseveral",
    name: "Pick several files",
    sentence: "Pick several files and folders at once, then move, copy, rename or move them all to Trash. It shows how far it is, can be stopped, and one Undo takes the whole job back.",
    get where() { return `Files list: the tick box on a row, or ${keyClick("Mod")}`; },
    switch: { kind: "app", app: FILES_APP, key: "labsPick" },
  },
  {
    id: "filespace",
    name: "Where the space goes",
    sentence: "Adds \"What takes up space\" to the More menu in Files: the folder on screen by size, its biggest files, and files kept more than once, each to open or move to Trash.",
    where: "Files, More: \"What takes up space\"",
    switch: { kind: "app", app: FILES_APP, key: "labsSpace" },
  },
  {
    id: "comparefiles",
    name: "Compare two files",
    sentence: "Puts two files side by side: which one is newer, which words changed, which rows of a table differ, or two pictures together. Nothing is changed.",
    where: "Files: a file's More, \"Compare with…\", or \"Compare\" with two picked",
    switch: { kind: "app", app: FILES_APP, key: "labsCompare" },
  },
  {
    id: "foldernote",
    name: "A folder's own notes",
    sentence: "Open a folder and its README is laid out beside the list until you choose a file. A folder with none offers to add one, so the next person knows what is where.",
    where: "Files: the preview, before you choose a file",
    switch: { kind: "app", app: FILES_APP, key: "labsFolderNote" },
  },
  {
    id: "tidyfolder",
    name: "Tidy a folder",
    sentence: "Groups a messy folder's loose files into folders by kind, by month or by name. You see the plan first, rename a group or leave files out, and one Undo puts everything back.",
    where: "Files: the folder's More, \"Tidy this folder…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsTidy" },
  },
  {
    id: "filenames",
    name: "Names from what is inside",
    sentence: "Files called scan0012 or IMG_2034 get a name from their heading, first line, email subject or the date a photo was taken, written like the other names there. You check every one first, and one Undo puts the old names back.",
    where: "Files: More in a folder with such names, \"Suggest better names…\", or Rename with several picked",
    switch: { kind: "app", app: FILES_APP, key: "labsNames" },
  },
  {
    id: "filetree",
    name: "The whole folder tree",
    sentence: "Shows folders with an arrow that opens them in place, so files deep down are one look away. Arrow keys walk it, and Mini remembers which folders you left open.",
    where: "Files: the folder's More, \"Show as a tree\"",
    switch: { kind: "app", app: FILES_APP, key: "labsTree" },
  },
  {
    id: "filesgit",
    name: "What changed since your last commit",
    sentence: "For a folder kept in git: the list says which files are new or changed and how many a folder holds. \"Changed\" shows them together, deleted ones too, each opened at what changed, and a file's history is one press away. It only reads git.",
    where: "Files: the word at the end of a row, and \"Changed\" over the list",
    switch: { kind: "app", app: FILES_APP, key: "labsGitMarks" },
  },
  {
    id: "sharedfiles",
    name: "Shared files",
    sentence: "Put a copy of a file where your team can look at it, comment on it and save their own copy. Your file stays where it is, nothing is shared until you press Share, and you can stop sharing at any time. You can also ask teammates for a file, and share several picked files at once.",
    where: "Files, in a team workspace: a file's More, \"Share with …\"; the folder's More, \"Shared files\", with \"Ask for a file…\" in it; and \"Share with …\" under the list with several files picked",
    switch: { kind: "app", app: FILES_APP, key: "labsShelf" },
  },
  {
    id: "clearcopies",
    name: "Clear out copies",
    sentence: "Finds files kept more than once and pictures that look alike. It marks the one to keep and says why, like a note that links to it. One button moves the rest to Trash, with one Undo.",
    where: "Files: the folder's More, \"Find copies…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsCopies" },
  },
  {
    id: "askfolder",
    name: "Ask this folder",
    sentence: "Ask a question and Files shows where your text files talk about it, on this device. Then the Agent can answer from those passages alone, with a number for each source that opens the file at its place.",
    where: "Files: the folder's More, \"Ask this folder…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsAskFolder" },
  },
  {
    id: "editpicture",
    name: "Crop and resize a picture",
    sentence: "Crop, turn or resize a picture, or save it as another kind, and see how big the new file will be. It is saved as a copy beside the first one, without the place where a photo was taken.",
    where: "Files: pick a picture, then \"Edit picture…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsPictureEdit" },
  },
  {
    id: "morekinds",
    name: "See Word, Excel, sound and video",
    sentence: "Word documents, Excel sheets and PowerPoint slides show their words in the preview, and sound and video play there. Files are only read, on this device, so you can check one before you open it elsewhere.",
    where: "Files: pick a Word, Excel, PowerPoint, sound or video file",
    switch: { kind: "app", app: FILES_APP, key: "labsKinds" },
  },
  {
    id: "filefinder",
    name: "Find a file you half remember",
    sentence: "Say what you still know: the kind of file, when it changed, how big it was, or a word inside it. Files looks through every folder and shows what fits, newest first. Keep a search to run it again.",
    where: "Files: the folder's More, \"Find a file…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsFinder" },
  },
  {
    id: "foldercheckpoint",
    name: "Keep a folder as it is now",
    sentence: "Keep a copy of a whole folder, pictures and subfolders too. Later see which files changed, are gone or are new, and put back the ones you tick. What they replace goes to Trash, and one Undo takes it all back.",
    where: "Files: More, \"Keep or put back this folder…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsFolderCheckpoint" },
  },
  {
    id: "picturesready",
    name: "Pictures ready to send",
    sentence: "Makes copies of your photos that are small enough for a message or a form, and takes out what they say about you, like where they were taken. You see each copy beside the original, which stays as it is.",
    where: "Files: a picture's More, \"Get ready to send…\", and the folder's More for all of its pictures",
    switch: { kind: "app", app: FILES_APP, key: "labsSendReady" },
  },
  {
    id: "zipfiles",
    name: "Look inside a zip",
    sentence: "Press a .zip to see what it holds and look at a file in it without unpacking. Files says what you already have from it, unpacks only what is new if you like, and makes zips too.",
    where: "Files: press a .zip file; \"Make a zip\" in a file's or folder's menu",
    switch: { kind: "app", app: FILES_APP, key: "labsZip" },
  },
  {
    id: "cleanpapers",
    name: "Photos of papers to a PDF",
    sentence: "Turns photos of a contract, a form or receipts into one PDF, on this device. Each paper is found, straightened and cleaned of shadows. You set the order and the name, and the photos stay.",
    where: "Files: a photo's or a folder's More, \"Make a PDF from photos…\", or \"Make a PDF…\" with photos picked",
    switch: { kind: "app", app: FILES_APP, key: "labsPapers" },
  },
  {
    id: "grid",
    name: "Tables as a grid",
    sentence: "Opens .csv and .tsv files as a table: edit cells, add rows and columns, copy to and from a spreadsheet, and sort or filter without changing the file's order. Edit still shows the text.",
    where: "Editor, a .csv or .tsv file: \"Table\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsGrid" },
  },
  {
    id: "parts",
    name: "Go to a part of the file",
    get sentence() { return `Adds a list of the open file's headings, functions, selectors, keys or columns. Press ${formatShortcut("Mod+Shift+O")}, type to filter, and see each place as you move through the list.`; },
    get where() { return `Editor: ${formatShortcut("Mod+Shift+O")}, or More: "Go to a part"`; },
    switch: { kind: "app", app: EDITOR_APP, key: "labsParts" },
  },
  {
    id: "bothviews",
    name: "Write beside the preview",
    sentence: "Markdown files gain Both next to Edit and Preview: your text on the left, the laid-out page on the right. The page follows as you type, the two scroll together, and ticking a task on the page ticks it in the text.",
    where: "Editor, a Markdown file in a wide pane: \"Both\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsBeside" },
  },
  {
    id: "filechanges",
    name: "See what you changed",
    sentence: "Thin marks in the editor's margin show lines you added, changed or removed since you opened the file, even after you save. Press a mark to see what was there before, put it back or copy it.",
    where: "Editor: marks in the margin, and \"3 changes\" in the status bar",
    switch: { kind: "app", app: EDITOR_APP, key: "labsChanges" },
  },
  {
    id: "gitchanges",
    name: "Changes since your last commit",
    sentence: "For a folder kept in git: a list of the files that changed since your last commit, each opened at its first change. Marks in the margin and Diff compare with that commit, and one button takes the changes to the Agent to review. Review goes through the files one after another, where you tick what looks fine and write notes for the Agent. Earlier versions compares a file with an older commit and can put that text back. It only reads git.",
    get where() { return `Editor: ${formatShortcut("Shift+Alt+G")}, or More: "Changed files"`; },
    switch: { kind: "app", app: EDITOR_APP, key: "labsGitChanges" },
  },
  {
    id: "codeleftoff",
    name: "Where you left off in the code",
    sentence: "After a few hours away or on a new day, a small card says where you stopped: the line you edited last, files not committed or not saved, and your pins. Carry on takes you to that line, and one button prepares a question for the Agent to catch you up. At most once a day.",
    where: "Editor, when you come back to it after a break",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCodeLeftOff" },
  },
  {
    id: "runerrors",
    name: "Errors from your last run, in the code",
    sentence: "When a command in Terminal fails and names lines in your files, those lines are marked in the Editor and the status bar counts them. Go from one to the next with a key, also across files, and see what is left after the next run. Commands are never run from the Editor.",
    get where() { return `Editor status bar: "Last run: 2 errors", or ${formatShortcut("F8")}`; },
    switch: { kind: "app", app: EDITOR_APP, key: "labsRunErrors" },
  },
  {
    id: "twofiles",
    name: "Keep a second file in view",
    sentence: "Puts one file beside the file you write in, to read while you work. It follows edits to it as they happen, and Swap trades the two places. The second file is read only.",
    where: "Editor: More, \"Keep this file beside\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsTwoFiles" },
  },
  {
    id: "fileproblems",
    name: "Say what is wrong in this file",
    sentence: "When JSON, a table or a settings block has a mistake, the status bar says so. Press it to go to the place and read what is wrong in plain words, with a repair button where there is only one right answer.",
    where: "Editor status bar: \"1 problem\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsProblems" },
  },
  {
    id: "replacefiles",
    name: "Replace in every file",
    sentence: "Find in files gains Replace. Each match shows as it is and as it will be, and you leave out the ones you don't want. One button changes the rest, files that changed meanwhile are left alone and named, and Undo puts everything back.",
    get where() { return `Editor: Find in files (${formatShortcut("Mod+Shift+F")}), "Replace"`; },
    switch: { kind: "app", app: EDITOR_APP, key: "labsReplaceFiles" },
  },
  {
    id: "jsonview",
    name: "Read JSON as an outline",
    sentence: "JSON files gain Outline next to Edit. Rows fold and say what is inside, you can find any name or value, copy its path, and read a list of similar items as a table. It only shows the file; Go to line leads back to the text.",
    where: "Editor, a .json file: \"Outline\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsJsonView" },
  },
  {
    id: "logview",
    name: "Read a log file",
    sentence: "Log files open at their newest lines, however large they are. A strip shows when errors and warnings came: drag across it to see only that stretch. Problems gathers like errors into one row each, with how often and since when. New lines come in as they are written. It only reads the file.",
    where: "Editor, a .log file: \"Lines\" and \"Problems\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsLogView" },
  },
  {
    id: "filelines",
    name: "Lines you can work with",
    sentence: "Sort lines, number them, join them, change capitals, or remove repeated lines, empty lines and stray spaces. You see how the lines will read before you choose, and one Undo takes it back.",
    where: "Editor: More, \"Sort and tidy lines\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsLines" },
  },
  {
    id: "linecomments",
    name: "Comments on a line",
    sentence: "Leave a comment on a line of a file for your team, or suggest a change to it. A mark in the margin shows where one is, and the comment stays with its line as the file changes. A teammate can put a suggested change into their own copy, and undo it. The file itself is not sent, only the lines you see in the box. While a file has comments, teammates can see its name and that you have it open.",
    where: "Editor, in a team workspace: More, \"Comment on this line\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsComments" },
  },
  {
    id: "edittogether",
    name: "Edit together",
    sentence: "Let teammates open the text file you have in front and type in it with you, each with a named cursor. They get its name and all of its text until you stop. Only you save the file.",
    where: "Editor, in a team workspace: More, \"Edit together…\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsTogether" },
  },
  {
    id: "codeguides",
    name: "See how code is nested",
    sentence: "Faint lines show each step of indentation, a little stronger for the block you are in. Inside a long function, its name and the class around it stay at the top, and a press takes you there. Stray spaces and mixed tabs are marked only on lines you are on or have changed.",
    where: "Editor: behind the code, and at its top as you scroll",
    switch: { kind: "app", app: EDITOR_APP, key: "labsGuides" },
  },
  {
    id: "commitfiles",
    name: "Review and commit",
    sentence: "In a folder that is a git repository, the status bar says the branch and how many files changed. Press it to read each change, tick what goes in, write a message and commit. You can put a file back as it was, with Undo. Commits go to GitHub only when you press Send. With Changes since your last commit on too, both share this one list, and it says what you looked at.",
    where: "Editor status bar: \"main, 3 changed\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCommit" },
  },
  {
    id: "runandfix",
    name: "Run and fix",
    sentence: "Run your project's tests or any of its commands without leaving the file. When something fails, the errors are listed under your text and marked on their lines, one key goes from one to the next, and you can hand any of them to the agent. It runs in a Terminal tab you can open, and nothing runs until you press it.",
    get where() { return `Editor status bar: "Run…" (${formatShortcut("Shift+F9")})`; },
    switch: { kind: "app", app: EDITOR_APP, key: "labsRun" },
  },
  {
    id: "findnames",
    name: "Go to where a name is defined",
    get sentence() { return `Press F12, or ${keyClick("Mod")} a name in your code, to go to where it is defined, in this file or another one. Back in the status bar returns you. You can also see everywhere a name is used, give it a new name in the file, and find any function, type or heading of the folder by name.`; },
    get where() { return `Editor: F12 on a name; Quick open (${formatShortcut("Mod+P")}), then "@" and a name`; },
    switch: { kind: "app", app: EDITOR_APP, key: "labsNames" },
  },
  // Agent hub: Memory as a notebook (agent.html). Lives in the Agent app (core/memory/notebook.ts, ui/Notebook.tsx), so the
  // switch is the Agent's own setting. It only narrows: lines whose words came from outside you wait until you keep them.
  {
    id: "notebook",
    name: "Memory as a notebook",
    sentence: "What the Agent remembers about you reads as a plain notebook: each line says whether you said it or the agent inferred it, which chat it came from and when, and you can edit, strike out or forget it, or see which lines the last answer used. A line whose words came from a web page, a file or another tool, or that reads like an instruction, waits for you and is not used until you keep it.",
    where: "Agent › Memory, the Notebook tab",
    switch: { kind: "app", app: AGENT_APP, key: "labsNotebook" },
  },
  // Start hub: The door (start.html#door). Joining an organisation by invite shows the door first: the organisation, who
  // invited you, and what it can manage, see and never see, from the invite preview and Portal's role matrix. Nothing is
  // joined until the person presses Accept, which runs the same join as the old button (state/door.ts, pages/settings/Door.tsx).
  {
    id: "door",
    name: "See an organisation before you join",
    sentence: "Before you join an organisation from an invite, Mini shows its door: the organisation's name, who invited you, your role, and three equal lists of what it will be able to manage, see and never see, taken from the invite and Portal's own role matrix, with anything Mini cannot know said plainly. Nothing changes until you press Accept and step inside; then a lobby shows what is being set up.",
    where: "Settings › Accounts › Connect a portal › I have an invite, and the Join step of setup",
    switch: { kind: "core", key: "labs.door" },
    place: "start",
  },
  // Apps hub: Dashboard that writes itself (apps.html, CRITIQUE row "apps | Dashboard that writes itself"). The shell notices,
  // on this device, which apps you open and when, the rooms you enter, what is on Schedule and the tabs Gravity says you
  // return to (state/dashWrite.ts, dashWriteStore.ts); the Dashboard turns that into ghost widgets with a because line and
  // Add / Not now, and offers to remove a widget nobody has pressed in weeks (apps/dashboard/src/core/dashWrite.ts); each line
  // behind a suggestion is a switch, and the suggestion is reworked from the lines left on. It needs
  // both sides, so it is a core switch. Nothing is added, removed or moved until the person presses.
  {
    id: "dashwrite",
    name: "Widgets suggested from your use",
    sentence: "The Dashboard proposes widgets from how you use Mini on this device (the apps you open and when, the rooms you enter, what is on Schedule, the tabs you keep going back to), each as a ghost widget with a line saying why and Why? listing what it noticed as switches: switch off anything that should not count and the suggestion is worked out again from the rest, or set aside, until you count everything again. Nothing changes until you press Add, an added widget can be undone, Not now is remembered, and it may offer to remove a widget you have not pressed in weeks. It is all worked out on this device, with no network and no model.",
    where: "Dashboard, the \"Written for you\" row above your widgets",
    switch: { kind: "core", key: "labs.dashwrite" },
    place: "dev.mini.dashboard",
  },
  // Settings hub: Materials, not themes (settings.html#materials). Quick Style gets a tray of swatches (Paper, Slate, Linen) that
  // colour the shell's chrome (sidebar, top band, pane heads) as a second axis beside Light and Dark, by press or by dragging
  // a swatch onto the window, with Undo; and Theme from a photo, read on this device only, every text pair checked for
  // contrast before it can apply (state/materials.ts, materialsStore.ts, frame/MaterialTray.tsx). The same tray sits next to Look in
  // Settings › Appearance, and runtime and pop-out windows wear the material on their bar (frame/PopWindow.tsx).
  {
    id: "materials",
    name: "Paper, slate and linen colours",
    sentence: "Quick Style and Settings › Appearance get a tray of materials, Paper, Slate and Linen, that colour Mini's sidebar, top band, pane heads and the bar of every window of its own, while apps keep their own colours. Press one or drag it onto the window, with Undo. Or pick a photo: it is read on this device and never uploaded, and Mini only applies the colours it takes from it once every text on them passes a contrast check.",
    get where() { return `Quick Style (${isApplePlatform() ? "⌘⇧L, Ctrl+Shift+L elsewhere" : formatShortcut("Mod+Shift+L")}) › Material, or Settings › Appearance › Material`; },
    switch: { kind: "core", key: "labs.materials" },
    place: "look",
  },
  // Apps hub: Focus dims the world (apps.html#focus-dim; CRITIQUE: it owns the notification hold, Quiet focus is its "one pane lit"
  // setting). A shell scrim over every pane but the one you chose, and a hold on notices that ends in a digest. Local only: nothing
  // tells anyone you are heads-down, and nothing held is ever answered for you (state/focusDim.ts, frame/FocusDim.tsx).
  {
    id: "focusdim",
    name: "Dim everything but your focus",
    sentence: "Starting a focus block dims every pane but the one you chose (as dark as you like, or one pane lit with the sidebar dimmed too) and holds notices until the block ends, then shows one digest of what waited, each a press away. Mentions of you and approvals waiting for you show only as a soft dot, never a banner. Nothing is answered for you and nobody is told.",
    where: "Top bar: Controls › Focus block, the command bar, or starting a block in the Focus app",
    switch: { kind: "core", key: "labs.focusdim" },
    place: "topbar",
  },
  // Apps hub: System Monitor as a pond (apps.html, "System Monitor as a pond"; CRITIQUE row 3/1/4). Lives entirely in System
  // Monitor (core/pond.ts, ui/Pond.tsx), so the switch is its own setting. It only reads the process groups host.metrics
  // already reports; no network, no model, and no new way to stop or quit anything.
  {
    id: "pond",
    name: "See what is heavy in Mini",
    sentence: "System Monitor's Diagnostics opens on a pond: each part of Mini is a creature whose size is its memory and whose ripples are its processor use. A part using more than Mini expects sinks and glows warm, and a plain sentence leads with what it is using and why it might be heavy. Press a creature for its numbers; List says the same as text, and Numbers is the usual page.",
    where: "System Monitor › Diagnostics",
    switch: { kind: "app", app: SYSMON_APP, key: "labsPond" },
  },
  // Sidebar hub: Lanes (sidebar.html#lanes; CRITIQUE: "Lanes should be a Rooms state"). Built as a way to show the room you
  // are in, not a second sidebar: its tabs, notes and runs sorted into a few named horizontal lanes you drag between, saved
  // with the room on this device. Opening a lane puts its items side by side. Nothing opens or closes (state/lanes.ts,
  // state/lanesStore.ts, frame/sidebar/Lanes.tsx).
  {
    id: "lanes",
    name: "A room in lanes",
    sentence: "The room you are in can be shown as lanes: its tabs, notes and runs sorted into a few named lanes, like Reading, Doing and Waiting, that you drag them between, or drop a hallway tab straight onto one. Open a lane to put its items side by side. Another room's lanes can be looked at, read only, and the collapsed sidebar shows the lanes too. Lanes only change how the room is arranged, are kept with the room on this device, and every change has an Undo.",
    where: "Sidebar, Rooms layout: Lanes beside the room's name; Show its lanes in another room's menu",
    switch: { kind: "core", key: "labs.lanes" },
    place: "sidebar",
  },
  // Start hub: The desk at this hour (start.html#desk; CRITIQUE: "the desk scene is a skin of The next thing"). The home page
  // (the first empty pane, frame/Home.tsx) in the light of this device's clock, with the day's list: today's next Schedule events,
  // the pane the rim lights, a break, a kept Cairn stone, the season (state/deskHour.ts, deskHourStore.ts, frame/DeskHour.tsx).
  // Nothing is loaded or run. It was a drawn desk first; docs/design/home.md says why it is not one now.
  {
    id: "deskhour",
    name: "Start page that follows the day",
    sentence: "The home page takes on the light of the hour from this device's clock, with the sun or the moon on its way across beside the greeting, and lists your day: the next event on Schedule (and the rest of today), the pane that is waiting on you, a break when one is due after a long stretch or a focus block, something you kept with \"A note when you leave a pane\", and the season on now. Each opens with one press, and the next thing shows as a card. Nothing runs on its own and nothing is loaded from the network; with reduced motion the light stays still.",
    where: "The home page (the first empty pane)",
    switch: { kind: "core", key: "labs.deskhour" },
    place: "history",
  },
  {
    id: "sayit",
    name: "Speak a command",
    get sentence() { return `Speak a command to the command bar: your words appear as you talk, and the bar shows what Mini understood as one action ("Open Notes beside Browser", "Start a 25-minute focus block"), the parts it filled in highlighted and yours to change. Nothing runs until you say "do it" or press ${keyWord("Enter")}, and anything that would send, delete, spend or have the Agent send something only opens its review or a draft. Words are matched on this device against Mini's own commands, using the speech recognition Voice already uses. For 10 minutes after a plan runs you can undo it, from the bar (its Undo, or ${formatShortcut("Mod+Z")}, while that shows), the command bar ("Undo what I said") or by saying "undo that": a pane it opened is closed and an app's change is taken back by the app's own undo, and Mini says which steps can't be undone.`; },
    where: "The command bar's microphone, or the command bar: \"Say a command\" and \"Undo what I said\" (needs the Voice app)",
    switch: { kind: "core", key: "labs.sayit" },
    place: "commands",
  },
  // Portal hub: Apps that grow (portal.html "Apps that grow"; CRITIQUE row 2/2/4). Library › Installed shows each app as a tile
  // whose size follows how often it is opened and how long it has your focus on this device, fading after two unused weeks and
  // wilting after six, each with a sentence saying why (state/grow.ts, growStore.ts, pages/library/Garden.tsx). A wilted app offers
  // "Remove it?", which only opens its own Uninstall and confirmation. Nothing is removed, disabled or hidden on its own, and usage
  // stays on this device (the hub's org-wide admin view is not built).
  {
    id: "grow",
    name: "Apps sized by use",
    sentence: "Library › Installed shows your apps as tiles that grow with how often you open them, how long you use them and, a little, how often you use their widgets, and fade, then wilt, when you stop: each tile says in one sentence why it is the size it is. A \"Weeks from now\" slider previews how the tiles would look if you keep using your apps as you do now, and changes nothing. An app you haven't opened in six weeks may ask \"Remove it?\", and only your press opens its Uninstall and the usual confirmation; nothing is removed, turned off or hidden on its own. The sidebar's app buttons carry a tiny size mark. What Mini notes (opens, minutes and widget uses per app) stays on this device and is never sent, not even to your organisation.",
    where: "Library › Installed (Garden), and the sidebar's app buttons",
    switch: { kind: "core", key: "labs.grow" },
    place: "library",
  },
  // Portal hub: The org at a glance (portal.html#floor; CRITIQUE row 3/2/2). Lives in the Portal app (apps/portal/src/floor.ts,
  // sections/Floor.tsx), so the switch is the Portal's own setting. A read-only view over data Portal already loads, each part
  // only where the viewer's role may already see it; pressing anything opens its existing Portal section. The draft-rule tray
  // (floorDryRun.ts, sections/FloorTray.tsx) dry-runs only; nothing in it saves, publishes or applies a rule.
  {
    id: "floor",
    name: "Your organisation as a floor plan",
    sentence: "Portal shows your organisation as a floor plan: teams as rooms, members in them, agents as small figures, shared compute and the AI Gateway along the wall. Who has a request waiting, which agent run is going and which team is over its AI budget are drawn on it, and pressing anything opens it in Portal. It only shows what your role already sees there, with a list that says the same in words. Admins who may edit policies also get a tray of draft agent rules to drop on a team (by dragging, or by picking the team from a list) for a dry run; Portal cannot replay a rule against one team's past yet, so the dry run says what is missing, and it never saves, publishes or applies the rule. Nothing is changed or sent.",
    where: "Portal › Overview for admins and approvers; Portal › Home for everyone else",
    switch: { kind: "app", app: PORTAL_APP, key: "labsFloor" },
  },
  // Agent hub: Recipes by doing (agent.html#recipes-by-doing; CRITIQUE row 2/4/2: Chrome DevTools Recorder, Automator's record).
  // Core, because recording happens in the shell across apps; saving goes through the Recipes app's own recipes.save.v1 and a
  // saved recipe runs through Recipes' ordinary run and approval path (state/recdo.ts, recdoStore.ts, frame/Recdo.tsx). Apps describe
  // actions done in their own screen with `mini.actions.did` (@mini/types/actionDid; recdoStore.ts `noteAppDid`).
  {
    id: "recdo",
    name: "Make a recipe by doing it",
    sentence: "Press Record, do a task once in Mini as usual, and press Stop: Mini shows what it understood as a draft recipe, one card per step, with the values it thinks should change each time highlighted. Tap a value to make it fixed or an input, take out a card you don't want, and save it as an ordinary recipe. A red Recording pill shows the whole time. It records the app actions you run from the command bar or the top bar's action buttons, and those you do inside an app that tells Mini (Create note in Notes, Start in Focus), the pages you open in Browser and the apps you open, never a private tab, a password, card or code field; a step you confirmed when you did it, or one done inside an app that sends, deletes or approves, asks you again each time the recipe runs. Nothing is sent anywhere, and nothing runs until you run the saved recipe from Recipes.",
    where: "Command bar: \"Record a recipe\" (needs the Recipes app and the classic top bar)",
    switch: { kind: "core", key: "labs.recdo" },
    place: "commands",
  },
  {
    id: "routineweek",
    name: "Your week of routines",
    sentence: "See the next seven days of routines at a glance, with what ran today and how it ended, and which ones start together.",
    where: "Recipes, Routines: Week",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRoutineWeek" },
  },
  {
    id: "rundetail",
    name: "What this run found",
    sentence: "Open one of a routine's runs to see what each step returned, and what is new, gone or different since the last run that worked.",
    where: "Recipes, Routines: open a routine and press a run",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRunDetail" },
  },
  {
    id: "recipefile",
    name: "Share a recipe as a file",
    sentence: "Save a recipe as a file, and look over one from someone else step by step before you add it. A file never runs or schedules anything, and it never brings Full mode.",
    where: "Recipes, open a recipe: More, and More in the header › Open a recipe file…",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRecipeFile" },
  },
  {
    id: "stepfails",
    name: "When a step fails",
    sentence: "Choose for each step of a recipe whether a run stops, tries again or carries on without it. Only steps that just read are tried again, so nothing is done twice.",
    where: "Recipes, edit a recipe: under each step",
    switch: { kind: "app", app: RECIPES_APP, key: "labsStepRetry" },
  },
  {
    id: "recipeideas",
    name: "Ideas from what you repeat",
    sentence: "Recipes notices the actions you do again and again, and offers them as a recipe to look over. It reads only which actions you used, on this device, and nothing is saved until you press Save.",
    where: "Recipes, a fold above the recipes when something repeats",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRecipeIdeas" },
  },
  {
    id: "recipeshere",
    name: "Recipes for the app you're in",
    sentence: "Open the command bar over an app and pick from the recipes that use it, yours and ready-made.",
    where: "Command bar over an app such as Browser or Notes, Recipes for Browser",
    switch: { kind: "app", app: RECIPES_APP, key: "labsRecipesHere" },
  },
  {
    id: "pagewatch",
    name: "Check a web page by itself",
    sentence: "Make “Watch a web page” a routine: it opens the page at the times you choose and tells you what changed. Browser has to be open. Not yet seen in Mini's own window.",
    where: "Recipes, Watch a web page: Make it a routine",
    switch: { kind: "app", app: RECIPES_APP, key: "labsPageWatch" },
  },
  // Hub: "From sentence to app" (portal.html#sentence). It lives entirely in Builder, so its switch is Builder's own setting.
  {
    id: "sentenceapp",
    name: "Start an app from a sentence",
    sentence: "Start an app in Builder from one sentence: the app forms beside it, each phrase lights the part of the app it made (hover a part and its words light), what Builder could not make is said plainly, and publishing is one review sheet of what it can touch and who gets it. Nothing is written or sent until you press Submit, and it goes to you only.",
    where: "Builder: \"From a sentence\"",
    switch: { kind: "app", app: BUILDER_LAB_APP, key: "labsSentenceApp" },
  },
  // Apps hub: One surface (apps.html "One surface"; CRITIQUE row 3/5/2). A note in Notes, a sticky on a Canvas board and a card
  // on the Team board's personal board are one object shown up to three ways: the shell keeps which items are the same object,
  // on this device (state/oneSurface.ts, oneSurfaceStore.ts), each app shows where else it lives, and any of them can be put in
  // the others from its own side.
  {
    id: "surface",
    name: "One note in several places",
    sentence: "Put a note on a canvas or on your personal Team board and it is the same note, not a copy: edit the note, the sticky or the card and the others follow, each says where else it lives (\"Also on: Notes, Launch canvas\") with a press to open it there, and \"Make a separate copy\" breaks the link. A sticky or a card can be put in Notes from its own side too. Deleting in one place says what happens to the others and never deletes anything elsewhere, and an Undo of deleting a sticky brings it back linked. Only notes and boards on this device are linked (a team's board is refused, so nothing reaches a team), the links are kept on this device and nothing is sent anywhere; turning this off forgets the links and leaves every note, sticky and card as it is.",
    where: "Notes: \"Put on a canvas\", \"Put on a board\", \"Also on\" above a note and the \"Also on…\" menu; Canvas: \"Also on\" and \"Put in Notes\" on a selected sticky; Team board: \"Also on\" on a card, in the Table and Timeline views and in its sheet, with \"Put in Notes\"",
    switch: { kind: "core", key: "labs.surface" },
    place: "dev.mini.notes",
  },
  // Apps hub: Moldable by talking (apps.html, CRITIQUE row 3/4/2). Lives entirely in Moldable (core/molds.ts, ui/MoldTalk.tsx),
  // so the switch is Moldable's own setting. A request about a saved table, list, bar chart or tree view becomes separate changes
  // from a few fixed local rules (no network, no model); each is shown before and after and kept only when the person accepts it, every kept change
  // has its own Undo, and a change is data on that one view: it never runs code or reaches another app.
  {
    id: "moldtalk",
    name: "Change a view by describing it",
    sentence: "In Moldable's Tools, say how a saved table, list, bar chart or tree view should change, such as \"put the due date first and make overdue rows red\", \"group by owner, largest groups first\", \"show amounts as bars\" or \"open two levels\". Moldable proposes each part as its own change, shown before and after, and nothing changes until you accept a part; every accepted change can be undone. It is worked out on this computer from a few fixed rules, with no network and no model, and it says plainly which words it did not understand.",
    where: "Moldable › Tools, under a view's preview: \"Say what to change\"",
    switch: { kind: "app", app: MOLDABLE_APP, key: "labsMoldTalk" },
  },
  // frontier.html#rewritten-web: Reader rewrites the article for you (shorter, plainer, or for a goal you type), every sentence
  // tied to the passage it came from, with what it left out listed and restorable (apps/browser/src/core/rewrite.ts).
  {
    id: "rewrite",
    name: "Rewrite an article for you",
    sentence: "In Reader, ask Mini to rewrite the article for you: shorter, plainer, or for a goal you type. Every sentence points to the passage it came from and lights it, \"What I dropped\" lists what it left out with a Restore for each, and anything Mini can't find in the page is not shown as fact. The original is one press away and nothing is saved over it. It uses your model the way Pinch to shorten does, or keeps the page's own sentences on this device when there is no model, and never rewrites a private tab.",
    where: "Browser, in Reader: \"Rewrite for me\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsRewrite" },
  },
  // Frontier hub: Fork the moment, desk scope (frontier.html#fork-moment, shell.html#rewind-desk; CRITIQUE "Time travel").
  // Built on Tape's record only: "Fork from here" in Rewind the desk opens a new Room laid out as the desk was, pages at
  // their address, everything else as it is now, with a note on each pane that could not be put back. The desk you are on
  // stays as it is; Rooms shows both side by side. No agent step is run and nothing is replayed (state/forkMoment.ts,
  // state/forkMomentStore.ts, frame/ForkBranch.tsx).
  {
    id: "fork",
    name: "Open an earlier moment as a room",
    sentence: "Rewind the desk gets \"Fork from here\": it opens a new room laid out as the desk was at that moment, while the desk you are on stays as it is. Pages reopen at their address and documents at their current saved version; a pane that could not be put back as it was says so, and private panes stay empty. Nothing the Agent did is run again. Rooms shows the fork beside the desk you left, to keep or close.",
    where: "Command bar: \"Rewind the desk\", then \"Fork from here\"; the fork in the Rooms sidebar",
    switch: { kind: "core", key: "labs.fork" },
    place: "history",
    alsoNeeds: "tape",
  },
  {
    id: "wakelater",
    name: "Wake me later",
    sentence: "A bot can set its own next run, with a note to itself, to follow up on something that is not ready yet. It runs under the same rules and limits as its schedules.",
    where: "Agent bots",
    switch: { kind: "app", app: AGENT_APP, key: "labsWakeLater" },
  },
  // Rooms on a tablet (mobile.html#tablet-rooms): at 640 to 1024 px, or on a touch-first device, Rooms work by touch. The
  // Rooms list opens as a bottom sheet of room cards, a two-finger or bottom-edge swipe moves between rooms, two panes
  // stand side by side and a third waits as a slide-over that can be pinned in, and controls grow to 44 px. Off: nothing
  // changes at any width (state/tabletRooms.ts, state/tabletRoomsStore.ts, frame/TabletRooms.tsx).
  {
    id: "tabletrooms",
    name: "Rooms on a tablet",
    sentence: "When the window is tablet-sized (640 to 1024 px wide) or the screen is touch-first, Rooms work by touch: the Rooms button opens your rooms as a sheet of cards drawn as the screens they make, a two-finger swipe or a swipe along the bottom edge moves to the next or previous room (over an app too, unless the app uses that swipe itself), two panes stand side by side and a third waits on the right as a slide-over you can pin in, and every control is at least 44 px. A wide window with a mouse stays as it is.",
    where: "The Rooms button in the top bar at tablet sizes; the command bar: \"Show rooms as cards\"",
    switch: { kind: "core", key: "labs.tabletrooms" },
    place: "sidebar",
  },
  // Mobile hub: Say it, land it (mobile.html#say-it-land-it; CRITIQUE row "Say it, land it"). It spans the phone Companion
  // (apps/remote: ui/Capture.tsx, ui/sayLandQueue.ts, src/sayland.ts) and the shell (state/saylandStore.ts), so one core
  // switch gates both: with it off the Mac publishes no Rooms digest, so the phone shows no Capture tab, and the shell ignores
  // any capture. Matching is word rules on the phone, no model and no network; a capture travels only over the existing Remote
  // link to the paired Mac; it lands as a line in Notes, or as a draft in the Agent's message box that is never sent.
  {
    id: "sayland",
    name: "Send a thought from your phone",
    sentence: "On your paired phone, Remote gets a Capture tab: say or type a thought and Mini works out which Room it belongs to and says why, with what it understood as chips. Anything it is unsure of is an amber chip you choose before \"Send to your computer\" wakes up. It lands in that Room's Notes as a new line, highlighted, or as a draft question in the Agent only if you said \"ask\" or \"compare\"; the Agent never sends it. A thought for another Room waits until you open that Room, and Undo takes it back. Offline, it waits on the phone and says so. To match on the phone, your computer shares your Room names and a few words from their recent items with your paired phone over the existing link; speech is used only where the phone recognises it itself, otherwise you type.",
    where: "Remote on your paired phone: the Capture tab; on your computer, the Room's Notes",
    switch: { kind: "core", key: "labs.sayland" },
    place: REMOTE_APP,
  },
  {
    id: "pocket",
    name: "Phone button for commands",
    sentence: "On a phone, one button under your thumb fans out the commands you most likely want next for the app Remote follows, on an arc, after your pins in the order you use them on this phone; while a run is live its Pause and Stop come first, and the last stop searches every command the bar offers. It mirrors for a left hand and can dock to the bar.",
    where: "Remote on a phone",
    switch: { kind: "app", app: REMOTE_APP, key: "labsPocket" },
  },
  // frontier.html#night-crew: three named colleagues (researcher, bookkeeper, scribe) work through a board of tasks on this
  // device when the person presses Run the night, within a token budget, and leave a standup with the questions that need
  // them at the top. Each only reads, within what the person already lets the Agent read; what needs a yes becomes a
  // question, and nothing is sent (apps/agent/src/core/nightcrew.ts, ui/NightCrew.tsx). Lives entirely in the Agent.
  {
    id: "nightcrew",
    name: "Overnight tasks for helpers",
    sentence: "Queue tasks on a board for three named colleagues (Wren researches, Tally checks figures, Ode drafts), set a budget in tokens and press Run the night. Each only reads what you already let the Agent read and stops at its share of the budget; anything that needs your yes is not done but waits at the top of the morning standup. Nothing is sent, nothing runs until you press, and Stop ends them all at once.",
    where: "Agent, the command menu: \"Open the night crew\"",
    switch: { kind: "app", app: AGENT_APP, key: "labsNightCrew" },
  },
  // A repository's own .mini/worktree.json (apps/agent/src/core/worktree-config.ts; host.git worktreeAdd `share` and
  // `copy`): what a new worktree thread should start with. Off by default because the file arrives with a clone: a linked
  // folder is shared with the main checkout and a copied file may hold secrets, so nothing in it acts unseen, and the
  // setup script needs its own yes for that exact text. Lives entirely in the Agent.
  {
    id: "worktreeseed",
    name: "Worktree setup file",
    sentence: "When you make a worktree thread in a repository that has a .mini/worktree.json file, Mini links the git-ignored folders it names from the main checkout (such as node_modules), copies the git-ignored files it names (such as .env.local) and offers to run its setup script in the new folder. The dialog shows all of it first, and a script runs only after you tick its box for that exact text. A linked folder is shared, so changes inside it reach the main checkout.",
    where: "Agent: New worktree thread",
    switch: { kind: "app", app: AGENT_APP, key: "labsWorktreeSeed" },
  },
  // Shell hub: Chrome on demand (shell.html#chrome-on-demand; CRITIQUE row "Chrome on demand", once parked because Snap Layouts
  // needs the maximize button and people who cannot hover lost the chrome). After sustained typing or reading in the focused
  // pane, at that pane's own pace (Never until the person sets one), the band's paint settles into a thin seam; the window's
  // buttons stay in a corner tab and the band stays whole in the accessibility tree. Four ways back, none needing hover. App
  // frames say only that the person is typing or reading (`shell.busy`), and only while this is on; the pace is kept on this
  // device; nothing leaves it (state/chromeOnDemand.ts, frame/ChromeSeam.tsx).
  {
    id: "chromeond",
    name: "Hide the top bar while you work",
    sentence: `Set a pane to let the top band step aside after 8 s, 20 s or a minute of typing or reading there, and the band settles into a thin seam that gives the room back to the pane. The window's own buttons stay in a small corner tab where the system expects them. Bring the band back with the grip, F6, ${MAC ? "a tap of Alt (Windows and Linux)" : "a tap of Alt"}, a swipe down on the grip, or the pointer at the top edge; it also comes back by itself when something there needs you. Every pane starts at Never, and screen readers always get the whole band.`,
    where: "A pane's View options › Band steps aside (under More… when the menu is long); the command bar: \"Band steps aside in this pane\"",
    switch: { kind: "core", key: "labs.chromeond" },
    place: "panes",
  },
  // Mobile hub: Phone as a remote hand (mobile.html#remote-hand; CRITIQUE row "Phone as a remote hand"). It spans the phone
  // Companion (apps/remote: ui/Hand.tsx, src/remotehand.ts) and the shell (state/remoteHandStore.ts, frame/RemoteHand.tsx), so one
  // core switch gates both: with it off the Mac publishes no hand state, the phone shows no Hand tab, and the shell ignores any move
  // or click. The cursor is the person's own (never a guest's, never the agent's). Before any remote click the shell checks the
  // target and refuses approval verbs (all but Don't allow) and anything that sends, pays, deletes, allows, grants, signs or submits
  // (@mini/types/remoteHand). Clicks reach only Mini's own window and panes; it goes over the existing Remote link only.
  {
    id: "remotehand",
    name: "Use your phone as a trackpad",
    sentence: "On your paired phone, Remote gets a Hand tab: a trackpad for your own second cursor inside Mini, drawn in your colour and labelled with the phone. Drag to point, tap to click or place a caret; or focus the pad and use the arrow keys and Enter. It is a pointer, not a key: it can press Don't allow, but it never presses Allow, Approve, or anything that sends, pays, deletes, grants, signs or submits, and says so on the phone. It works only inside Mini, never in other apps, and not while Mini is locked. Unpairing the phone stops it at once.",
    where: "Remote on your paired phone: the Hand tab; on your computer, the blue cursor labelled with your phone",
    switch: { kind: "core", key: "labs.remotehand" },
    place: REMOTE_APP,
  },
  // Mobile hub: Ink commands (mobile.html#ink-commands; CRITIQUE row "mobile#ink-commands"). With a pen (never a mouse or a
  // finger), a stroke over a pane is read as a command on the block under it: a loop picks a paragraph or list item in Notes,
  // a strike offers to cut it (with Undo), an arrow from a block into another pane offers to plug it in as a patch cable, and
  // a scribble across the seam offers to unplug the cable there. The reading is on this device and deterministic, and
  // nothing acts until the person presses Do it (state/circleit.ts, state/circleitStore.ts, frame/CircleIt.tsx; Notes'
  // src/ink.ts, the Editor's src/ink.ts; the SDK forwards pen points only, sdk/js/src/ink.ts). Arrows and scribbles need
  // Patch cables on. "Ask the Agent about this" only puts a draft in the Agent's message box (source "ink", never sent).
  {
    id: "circleit",
    name: "Pen strokes as commands",
    get sentence() { return `With a pen, a stroke over a pane is a command, not a drawing: circle a paragraph or list item in Notes (or a paragraph in the Editor) to pick it or to ask the Agent about it, strike through it to cut it, draw an arrow from a paragraph in Notes into another pane to plug it in there as a patch cable that follows the paragraph as you change it, or scribble across the seam between two panes to unplug the cable there. Mini says what it read first ("Cut this paragraph?") and does it only when you press Do it; asking the Agent only puts the paragraph in its message box, and nothing is sent. Every cut, plug and unplug has Undo, which stays a short while after (${formatShortcut("Mod+Z")} too, outside a text field). A stroke it cannot read does nothing. A mouse and a finger work as before, and each command is also in the command bar.`; },
    where: "Notes, the Editor and the seams between panes, with a pen; the command bar: \"Pick the paragraph at the cursor\", \"Cut the paragraph at the cursor\", \"Undo the last pen command\"",
    switch: { kind: "core", key: "labs.circleit" },
    place: "dev.mini.notes",
    alsoNeeds: "cables",
    alsoNeedsFor: "arrows and scribbles",
  },
  // Moonshots hub, the grounded set: Baton, one writer per pane with agent edits held and rebased (moonshots.html). Lives in
  // Notes (apps/notes/src/baton.ts, BatonPanel.tsx); the shell only tells Notes frames the switch (state/baton.ts). It holds
  // and orders what the Agent already writes through `notes.update.v1`; it lets the Agent do nothing new.
  {
    id: "baton",
    name: "Hold Agent edits while you type",
    sentence: "While you type in a note you hold the pen: an edit the Agent makes to that note waits beside it instead of landing under your cursor, and a marker says how many wait. When you stop for a moment, or press the marker, Mini lays them onto what you wrote since, word by word: the ones that still fit (even on a line you changed, if you changed different words) are listed to take one at a time or all at once, and the ones that change the same words you did are shown with both versions, never merged on their own. Waiting edits stay with the note on this device until you take or drop them, so a reload keeps them, and History marks the Agent's text as held. Hand the pen to the Agent with one press; typing takes it back. Notes on this device only; what the Agent wrote is always kept in the note's History.",
    where: "Notes: the line under a note's toolbar",
    switch: { kind: "core", key: "labs.baton" },
    place: "dev.mini.notes",
  },
  // Moonshots hub, the grounded set: Tab for the desk (moonshots.html, "Tab for the desk, finish what you just did across apps";
  // Excel Flash Fill and Cursor Tab are the same gesture). It reads only the shell's own record of what the person did (Recipes by
  // doing's action tap and desk watcher), keeps the session's last steps in memory, and never suggests or runs a step that sends,
  // posts, deletes or approves anything (state/deskTab.ts, state/deskTabStore.ts, frame/DeskTab.tsx).
  {
    id: "desktab",
    name: "Repeat your last move with Tab",
    get sentence() { return `When you have just done the same move twice, like running the same command or top-bar button with the next row, letter or weekday, or opening the next page of a list in the same pane, Mini shows the third one as a faint ghost where it would land. Tab does exactly one more, visibly, and stops; Esc ignores it. Right after, Undo (or ${formatShortcut("Mod+Z")}) takes that move back when every step of it can be, like closing the page it opened. It only repeats what you did yourself, in panes still on the desk, and never sends, deletes, posts or approves anything. Nothing is kept after the window closes.`; },
    where: "A ghost over the pane it would land in; the command bar: \"Finish the repeated move\", and \"Undo the repeated move\" right after",
    switch: { kind: "core", key: "labs.desktab" },
    place: "panes",
  },
  // Frontier hub: Standing in the Commons (frontier.html#standing-room), its flat fallback, which the hub's "Bets worth placing"
  // says to prove first. The panes on screen stand around you as cards on an Arc, a Ring or a Wall; you turn with a slider, the
  // arrow keys or a drag, and the card you face is the focused pane (the shell's one focus signal, `focusView`). The pane in
  // front is the real pane, live; the others are labelled cards (with Zoom out to the desk's last picture of the page, when it
  // took one), and a split pair turns together as one card. Its own key is ⌘⇧H. Nothing about the layout changes; how the cards
  // stand is kept per Room on this device only, and nothing leaves it; no headset (state/commons.ts, state/commonsStore.ts,
  // frame/Commons.tsx, frame/commonsCommands.ts).
  {
    id: "commons",
    name: "Panes standing around you",
    get sentence() { return `Press ${formatShortcut("Mod+Shift+H")} to see the panes on screen as cards standing around you, on an Arc, a Ring or a Wall, and turn with the slider, the arrow keys or a drag; the same key goes back, also while an app has the keyboard. The card you face is the focused pane, the one ${formatShortcut("Mod+K")} and everything that acts on the focused pane act on, and it stays live in front of you; the others are named cards, showing the last picture Zoom out to the desk took of their page when there is one. Two panes you opened side by side as a pair turn together as one card. How the cards stand and where you face are kept for each Room on this device, and Reset forgets them. Other windows of Mini in the same Room and your phone's cursor show as who else is here, when Mini already knows. Going back puts every pane where it was, with the one you last faced focused. This is the laptop version; there is no headset view.`; },
    get where() { return `Command bar: "Stand in the Commons", or ${formatShortcut("Mod+Shift+H")}`; },
    switch: { kind: "core", key: "labs.commons" },
    place: "panes",
  },
  // Command hub, "Pointer tail" with "One island (for an unfocused window)" (command.html#pointer-tail). The tail shows the
  // island's own list (state/pointerTail.ts, pointerTailStore.ts, frame/PointerTail.tsx); its Stop is the sidebar's run Stop and
  // its Steer the Agent's own `agent.run.steer.v1`, run as the person, so the usual rules and approvals apply. It approves
  // nothing: a waiting approval is a mark that opens the shell's approval card.
  {
    id: "pointertail",
    name: "Running work beside the pointer",
    sentence: "While the window is focused, what is running (an Agent run, a download, a timer, voice) follows your pointer as a small tail, or the text cursor while you type, and braids when several things run. Press and hold the tail, or press Shift+Esc, and it unfurls into each run's Stop and Steer. After 3 seconds of stillness it parks at the edge of the pane you are working in. A waiting approval is only a mark that opens the usual approval card. The tail names the app each thing belongs to, and Open lands in that app's pane or splits beside the one you are in. When the window is not focused, on touch and in tablet mode, the island shows the status as before and Shift+Esc stays with the app you are in.",
    where: "Everywhere in the window; the command bar: \"Unfurl the pointer tail\"",
    switch: { kind: "core", key: "labs.pointertail" },
    place: "look",
  },
  // Cue sheet (apps.html#cue-sheet): a meeting as a run of cues for your own desk, per Room. Next cue arranges the panes and
  // shows the cue's card, sticky or note; the scrub shows an earlier cue without moving the desk; minutes point at their
  // sources. The Agent is only handed a brief as a draft, or asked on a press to draft minutes in read mode; nothing else
  // (state/cueSheet.ts, state/cueSheetStore.ts, frame/CueSheet.tsx). No following other people's desks: that would send data.
  {
    id: "cuesheet",
    name: "Cue sheet",
    get sentence() { return `Run a meeting from a list of cues kept with the Room you are in. Each cue is an arrangement of your panes with the card, sticky or note it is about, and a brief for the Agent; Next cue and Previous cue set your desk to it in one undo step, and the sheet's own key (${formatShortcut("Mod+Shift+G")}) opens it and then steps to the next cue, also while an app has the keyboard, except the Terminal and the Editor, where it stays their Find. One slider shows the desk and the brief as they were at an earlier cue; another looks ahead at which panes each cue would open, keep and park before you go to it. Neither moves anything. Write minutes per cue that open the card, sticky or note they came from; on your press the Agent can draft lines, read only, for you to keep, edit or drop. Kept on this device and shared with no one; the Agent sees a cue only when you press.`; },
    get where() { return `Sidebar: the Cue sheet chip while you are in a Room, ${formatShortcut("Mod+Shift+G")}, or the command bar: "Open the cue sheet"`; },
    switch: { kind: "core", key: "labs.cuesheet" },
    place: "sidebar",
  },
  // Rooms spec, "Beyond v1: rooms that drift" (rooms-spec.html#later): the Room list ordered by Recency (today's order) or by
  // Pull. Rooms that need you (an approval, a run waiting on you, a reply, something due on Schedule that names the room) or
  // that you keep coming back to float up, and each row that moved says why. The order changes only when the list is opened
  // again or after you have been away from it (rows then slide to their places, or just appear there with motion reduced), placed rooms stay
  // put, and the reasons come only from what the shell already knows on this device: no model, nothing sent (state/drift.ts,
  // state/driftStore.ts, frame/sidebar/DriftOrder.tsx).
  {
    id: "drift",
    name: "Rooms that need you, first",
    sentence: "The Room list can be ordered by Pull instead of Recency: rooms that need you, with an approval, a run waiting on you, a reply or something due, and rooms you keep coming back to move up, and each row that moved says why in a short line. The order only changes when you open the list again or after you have been away from it, never under the pointer; when it does, the rows slide to their new places (they just appear there with motion reduced) and the room with the keyboard focus keeps it. Rooms you placed stay where they are, and Recency is one press away. The reasons come only from what Mini already knows on this device: no model is asked and nothing is sent.",
    where: "Sidebar, Rooms layout: Order by Recency or Pull above the rooms",
    switch: { kind: "core", key: "labs.drift" },
    place: "sidebar",
  },
  // What needs you, first (labs.attention): the Tabs and Stacks lists lift rows by what they ask of the person, in three steps:
  // waiting on you, finished or replied and not yet seen, still working. The unread dot is the shell's own latch here: an app
  // clears its unread when its tab becomes active even with the window behind another, so the shell keeps the mark until the
  // row was on screen with Mini's window in front and the person there. Off by default: it reorders the layout everyone sees,
  // and whether the window counts as in front while a native web view has the keyboard is not yet checked in the desktop
  // build (it fails toward "still unread"). On this device only: no model, nothing sent (state/attention.ts,
  // state/attentionStore.ts, frame/sidebar/attentionHold.ts).
  {
    id: "attention",
    name: "What needs you, first",
    sentence: "Rows waiting on you, then finished or replied rows you have not seen, then rows still working move to the top of the Tabs and Groups lists. The unread dot stays until the row was on screen with Mini's window in front and you were there. The order does not change under the pointer. Nothing is sent and no model is asked.",
    where: "Sidebar: the Tabs and Groups lists",
    switch: { kind: "core", key: "labs.attention" },
    place: "sidebar",
  },
  // Browse hub: Extensions, the extension-shaped hole (browse.html#extensions), v1 only. Lives entirely in the Browser, so it is the
  // Browser's own setting. Mini runs no extension code: on a store listing it reads the page already open, says what the extension
  // does, and points to the part of Mini that does the same job from a curated local table (apps/browser core/extHole.ts); no model.
  {
    id: "exthole",
    name: "What an extension would do in Mini",
    sentence: "Open a Chrome Web Store or Firefox Add-ons listing and a dashed piece appears in the Browser's toolbar: the hole that extension would fill. Press it to see, in one sentence, what the extension does and the part of Mini that does the same job, with Use this to open it. Mini reads only the listing page you already opened, never installs or runs extension code, and says so plainly when nothing in Mini matches or when the extension's job is to change prices or pay.",
    where: "Browser, the dashed piece in the toolbar on a store listing",
    switch: { kind: "app", app: BROWSER_APP, key: "labsExtHole" },
  },
  // Point it out to the Agent (design mode). Lives entirely in the Browser, so it is the Browser's own setting: with it on, the
  // Browser menu offers a pick of one part of the page, and the Agent gets the person's note with that part's HTML, styles,
  // nearby text and a picture as a draft to read before sending (apps/browser core/designPick.ts, designPick.ts,
  // ui/DesignPickDialog.tsx). Off, no menu entry is shown, no script is injected and nothing is read.
  {
    id: "designpick",
    name: "Point it out to the Agent",
    sentence: "In the Browser, pick a part of a page and write what you want changed. The Agent gets your note with that part's HTML, styles, nearby text and a picture of it, as a draft you can read before sending. You can add up to five parts. Private tabs are never read, and what you typed into the page is left out.",
    where: "Browser menu: \"Point out part of page to the Agent…\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsDesignPick" },
  },
  // Practice copy: the Browser's own setting too. A page's fields and buttons as an outline the person can use, to build an action
  // for the site and save it as a recipe (apps/browser core/practice.ts, practice.ts, ui/PracticeDialog.tsx). The site is asked
  // nothing. Off, no menu entry is shown and no page is read.
  {
    id: "practice",
    name: "Practice copy",
    sentence: "In the Browser, build an action for a website, like creating a ticket, on a copy of the page's fields and buttons. Nothing you do on the copy reaches the site. You say how the site might answer to see how the action would go, then save it as a recipe.",
    where: "Browser menu: \"Practice copy of this page…\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPractice" },
  },
  // Page checks: the Browser's own setting. What the person does on a page is recorded as steps and run again as a check, with no
  // model: a script in the page finds each element again, several ways, and says what was there instead when it can't
  // (apps/browser src/pagecheck). Off, no menu entry is shown, no page gets the script, and the three actions refuse.
  {
    id: "pagechecks",
    name: "Page checks",
    sentence: "In the Browser, record what you do on a page, like signing up or searching, and run it again whenever you like. Each run says pass or fail in one sentence, with a picture of the step that failed and what was on the page instead. When a button moved or was renamed, Mini offers to update the check. Passwords, cards and codes are never recorded, private tabs never are, and no model is used.",
    where: "Browser menu: \"Record a page check\" and \"Page checks\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPageChecks" },
  },
  // Compare pages (docs/design/compare-pages.md): the Browser's own setting (apps/browser compareOpen.ts, comparePages.ts, core/compare*.ts,
  // ui/ComparePages.tsx). Off, no menu row is offered, no page is read and nothing is kept.
  {
    id: "comparepages",
    name: "Compare pages",
    sentence: "Tick 2 to 6 open tabs and see what they say side by side: price, weight, check-in, with what differs first. Press a value to see its place on the page. A price that changes while you look says what it was. Pages are read on this device, with no model, and never from a private tab or an Agent's tab.",
    where: "Browser menu: \"Compare pages…\"; a tab group's menu, or several picked tabs, in the sidebar; the command bar",
    switch: { kind: "app", app: BROWSER_APP, key: "labsComparePages" },
  },
  {
    id: "pagemarkup",
    name: "Mark up a page",
    sentence: "Take a picture of a page, what shows or all of it, and number what you mean with arrows and boxes. Your remarks stay text, covers hide what is private, and it goes to the Agent, a note, a task or Files.",
    where: "Browser: the page menu, \"Take a picture of this page…\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsMarkup" },
  },
  // Lives entirely in the Browser (apps/browser src/guide/). Off, no menu entry is shown and no page is listened to.
  {
    id: "pageguide",
    name: "Make a how-to guide",
    sentence: "Do something on a website once, and Mini writes the guide: a sentence and a picture for each step, with a ring around what to press. What you type is never kept, and personal details are covered. Save it to Notes, or as a page to send. Turn on Pictures in notes too, to see the pictures in the note.",
    where: "Browser: the page menu, \"Make a how-to guide…\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsGuide" },
  },
  // Command hub, "One island (for an unfocused window)" (command.html#island): the island is a controller, not only a status
  // light. A click still opens the card; a press and hold (or a held Enter, with a visible hint) turns the island into a small
  // control centre in its own place in the band, so it never covers a pane header. Every control is a switch the shell already
  // has: voice capture, Mini's Do Not Disturb, the Presenting switch, and Pause all through the Agent's own
  // `agent.run.pause.v1`, run as the person. Resume all brings back exactly the runs paused here; nothing is approved
  // (state/islandControls.ts, state/islandControlsStore.ts, frame/IslandControls.tsx).
  {
    id: "islandcc",
    name: "Controls in the island",
    sentence: "Press and hold the island at the top of the window (the Island app's pill too), or hold Enter while it has focus, and it turns into a small control centre: Mic starts or stops voice, Do Not Disturb holds back alerts from apps, Presenting hides private details, and Pause all pauses every working Agent run. Resume all brings back exactly the runs paused there, never one paused somewhere else, and nothing is ever approved. A click still opens the card with every entry; each names its app, and Open lands in the pane that owns it or splits beside the one you are in.",
    where: "The island at the top of the window; the command bar: \"Open the island controls\"",
    switch: { kind: "core", key: "labs.islandcc" },
    place: "topbar",
  },
  // Widgets at a glance (state/widgetGlance.ts, frame/WidgetGlance.tsx): core, because the sidebar and the top bar are the shell's.
  // Off by default: it takes a key, in apps too, that Mini left alone until now.
  {
    id: "widgetglance",
    name: "Widgets at a glance",
    get sentence() { return `Press ${formatShortcut("Mod+Shift+'")} to see all the widgets from your sidebar and top bar as one sheet of cards over what you are doing, with their buttons working. Press Escape and everything is as it was.`; },
    get where() { return `${formatShortcut("Mod+Shift+'")}, or the command bar: "Widgets at a glance"`; },
    switch: { kind: "core", key: "labs.widgetglance" },
    place: "commands",
  },
  // Mobile hub: The run on the phone (mobile.html#live-run; CRITIQUE row "The run as a Live Activity"), the Companion's web version:
  // the native Live Activity and ongoing notification need a native host. It spans the shell (state/runCard.ts, runCardStore.ts)
  // and the phone (apps/remote: src/runcard.ts, ui/RunCards.tsx), so one core switch gates both: with it off the Mac publishes no
  // cards and takes no Stop or Steer from the phone. Cards carry the run's title, the pane or app, step titles and progress, over
  // the existing Remote link. Stop is the sidebar's own Stop; Steer sends a fixed chip's words through the Agent's own
  // `agent.run.steer.v1` as the person, so rules and approvals still apply; it approves nothing.
  {
    id: "runcard",
    name: "Agent runs on your phone",
    sentence: "While an Agent run is going, your paired phone pins a card for it at the top of Remote: the pane or app it works in, the plan's steps with the current one marked, and how far it is. Stop it with two presses (edits so far stay on your computer), or steer it with a chip: Skip this step, Slower, ask me first, or Wrap up now. Anything else, open Mini and steer in your own words. A steer goes through the Agent's usual rules, so if it needs your approval the phone says so and approves nothing. The card carries no page or file content, only titles and progress.",
    where: "Remote on your paired phone: the top of Controls",
    switch: { kind: "core", key: "labs.runcard" },
    place: REMOTE_APP,
  },
  // Portal hub: A street, not a store (portal.html "A street, not a store"). Core, not the Portal's own setting, because the Library
  // it changes is the shell's page (pages/library), like Apps that grow. A layout over the catalogue the Library already loads
  // (pages/library/street.ts, Street.tsx): Add is the Library's own Get, so the install review decides as it does today, and
  // nothing new is approved, requested or sent.
  {
    id: "street",
    name: "The Library as a street",
    sentence: "Library › Apps becomes a street of small shopfronts: the apps your organisation approved are the high street, each with a plaque saying who approved it and for where; other apps stand in their maker's lane; and a version your portal blocked is a boarded-up shop that says so. Press a shop, or walk to it with the arrow keys and press Enter, to see its door: who made it, what it can touch, and Add, which opens the usual install review. Esc steps back. Plain list is one press away and remembered on this device; nothing is approved, requested or sent from the street.",
    where: "Library › Apps: Walk the street or Plain list",
    switch: { kind: "core", key: "labs.street" },
    place: "library",
  },
  // The shell at phone widths (mobile.html#phone-shell, "Phone-sized shell: a Room is the unit"; with Pocket Mini's
  // one-thumb fan brought into the shell). Under 520 px (PHONE_BREAKPOINT) the shell shows one pane at a time, full width,
  // with a strip that says where you are; arrows or a swipe step through the room's panes; Rooms and the sidebar open as
  // sheets; and a fan under the thumb offers the focused pane's own commands and the bar, run through the palette's own
  // path (frame/paneRun.ts), so forms, the second press and refusals are the palette's. Off: nothing changes at any width
  // (state/phoneShell.ts, state/phoneShellStore.ts, frame/PhoneShell.tsx).
  {
    id: "phoneshell",
    name: "Mini in a phone-sized window",
    sentence: "When the window is narrower than a phone (under 520 px), Mini opens on your rooms as cards, each drawn as the screen it makes, with its panes by name and, with \"A note when you leave a pane\" on, its stones. Open one and you see its panes one at a time, full width, starting with the first, with a strip that says which pane you are in: the arrows beside it, or a swipe with two fingers or along the bottom edge (over an app too, unless the app uses that swipe itself), step to the next or previous pane, and Rooms or Escape go back to the cards. An app that needs a computer (a large screen and a keyboard) is left out of the steps, with a line saying so; a wider window shows it again. A request to approve shows the same card as a sheet over the pane. A round button under your thumb fans out the focused pane's own commands and the bar; a command that needs details asks for them first, and one that sends data out or deletes asks once more before it runs, as in the palette. It can sit on the left for a left hand. A wider window stays as it is.",
    where: "Any window under 520 px wide: the rooms' cards when it opens, the pane strip at the top and the commands button at the bottom corner",
    switch: { kind: "core", key: "labs.phoneshell" },
    place: "panes",
  },
  // Browse hub: Drop files to paste paths (APP-TERM-12, browse.html). Lives in the Terminal app (drop.ts), so the switch is
  // Terminal's own setting. Paths only: a dropped file's contents are never read, nothing is sent anywhere, and the paths go
  // in through Terminal's normal paste (bracketed paste, the multi-line question), never followed by Enter. Off by default:
  // where the engine gives a dropped file no path (WebKit on macOS, WebView2 on Windows) it needs the Rust host to hand the
  // path over, and a remote Terminal would get this computer's paths.
  {
    id: "termdrop",
    name: "Drop files to paste paths",
    sentence: "Drop files on a terminal and their paths are pasted at the prompt, each quoted for that shell (spaces, quotes and accents included) and separated by spaces, so you can edit the command or run it; nothing runs until you press Enter. Only the paths go in: the files are never read or sent anywhere. Dropped text goes in like a paste, with the usual question before several lines; an item with no file path on this computer pastes nothing and says so.",
    where: "Terminal, drop a file on the prompt",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsTermDrop" },
  },
  {
    id: "cmdlist",
    name: "Commands in this session",
    sentence: "See every command you ran in a terminal, how it ended and how long it took. Go back to any of them, copy what it printed, put it at the prompt again, or save several as a snippet. Kept in memory only, and lines that look like secrets are left out.",
    get where() { return `Terminal, More › Commands in this session, or ${formatShortcut("Mod+Shift+O")}`; },
    switch: { kind: "app", app: TERMINAL_APP, key: "labsCommandList" },
  },
  {
    id: "openerrors",
    name: "Errors you can open",
    sentence: "When a command fails, a button says how many errors it named. Press it for a list of the files and lines, and press one to open it in the Editor at that line.",
    where: "Terminal, the button beside the status pill after a command fails",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsOpenErrors" },
  },
  {
    id: "afterfail",
    name: "What to do after a command fails",
    sentence: "When a command fails, one line at the foot of the terminal opens the errors it named one by one, asks the Agent, or runs it again. Run it again and it says how many errors are left, or that it passes now. Nothing runs or is sent until you press it.",
    where: "Terminal, the foot of the pane after a command fails",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsAfterFail" },
  },
  {
    id: "stickycmd",
    name: "Keep the command in sight",
    sentence: "While you scroll back through long output, one line at the top says which command printed it and how it ended. Press it to go to where that command starts.",
    where: "Terminal, scroll back inside long output",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsStickyCommand" },
  },
  {
    id: "localsite",
    name: "Open what just started",
    sentence: "When a running command prints a web address on this computer, such as localhost:5173, a button opens it in Mini's Browser. Nothing opens until you press it, and the button goes when the command ends.",
    where: "Terminal, the button beside the status pill while a server runs",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsLocalSite" },
  },
  {
    id: "outputfilter",
    name: "Only the lines that match",
    sentence: "Read a long output through a filter, without running the command again. The lines that match are listed as you type, and pressing one goes to it in the terminal.",
    where: "Terminal, More › Filter the last output…",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsOutputFilter" },
  },
  {
    id: "coversecrets",
    name: "Cover secrets on screen",
    sentence: "When you share your screen, values in the terminal that look like keys, tokens or passwords are covered until you press them. It is a help and can miss some, and copying still copies the real text.",
    where: "The terminal itself, and More › Secrets covered",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsCoverSecrets" },
  },
  {
    id: "termsetups",
    name: "Project set-ups",
    sentence: "Save the tabs, splits and folders you have open under a name, and open them all again in one press. A saved command is put at the prompt and never run.",
    where: "Terminal, More › Save these tabs as a set-up… and Open a set-up…",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsSetups" },
  },
  {
    id: "sessionnote",
    name: "Save a session as a note",
    sentence: "Choose the commands to keep from a terminal session, see the exact text with values that look like secrets taken out, and open it in Notes to save.",
    where: "Terminal, More › Save this session as a note…",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsSessionNote" },
  },
  {
    id: "scripts",
    name: "Run a project's scripts",
    sentence: "See what your project can run (package.json scripts, make targets, just recipes, cargo commands and others) and run one with a press. Every row shows the exact command, and how it ended the last time. The files are read only when you open the list, and nothing leaves this computer.",
    get where() { return `Terminal, More › Run a script…, or ${formatShortcut("Mod+Shift+J")}`; },
    switch: { kind: "app", app: TERMINAL_APP, key: "labsScripts" },
  },
  // Terminal: one command again after each save (apps/terminal/src/repeat*.ts), from one press until Stop. The Editor says that a file
  // was saved (`editor.saved`), and the host's watch says it for other editors.
  {
    id: "repeatrun",
    name: "Run again when you save",
    sentence: "After a command ends, have it run again each time you save in the Editor or a file changes in its folder, so a check stays up to date while you type. It runs that one command in that one session until you press Stop, and it stops when you type there. Commands that delete, publish or reach other computers are not offered.",
    where: "Terminal, More › Run this again when files are saved, and a right-click in the terminal",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsRepeat" },
  },
  // Terminal: a command from plain words, and plain words for a failure (apps/terminal/src/sayit). What it finds in the person's own
  // commands, and its answers to common failures, need no model. The model is asked only by a press, after saying once what is sent.
  {
    id: "termsay",
    name: "Say what you want done",
    sentence: "Say what you want in your own words, such as find files bigger than 100 MB here, and get a command to read, with what each unusual part means. When a command fails, What went wrong? explains it in plain words. Your own commands and the common failures need no model; for the rest, the one you chose in Settings › Models is asked when you press. Nothing runs until you press Enter.",
    get where() { return `Terminal, More › Say what you want done…, or ${formatShortcut("Mod+Shift+I")}, and the button beside the status pill after a command fails`; },
    switch: { kind: "app", app: TERMINAL_APP, key: "labsSayIt" },
  },
  // Portal flow LIB-23: App blocked by an admin or yanked (portal.html, FLOWS.md LIB-23). Core, not the Portal's own setting,
  // because the card it changes is the shell's Library (pages/library). Words only: who blocked or yanked it and when, and a
  // plain line in place of Get saying what that means for an installed copy (pages/library/blockLine.ts). Off by default: only
  // the portal operator's version block reaches the shell today; an organisation's listing block and a yanked version need
  // fields the host does not send yet, and nothing stops or rolls back an installed copy on a block.
  {
    id: "libblocked",
    name: "Blocked or yanked, in words",
    sentence: "When your portal's operator or an organisation admin blocks an app, or a version is yanked, its Library card says Blocked or Yanked, who did it and when, and in place of Get a plain line says what that means for a copy you have: it keeps working, it can't be installed again, or an update moves you off it. The same words show in the app's detail sheet. Nothing is stopped, removed or sent; Mini only says what the catalogue reports.",
    where: "Library › Apps: the card and detail sheet of a blocked or yanked app",
    switch: { kind: "core", key: "labs.libblocked" },
    place: "library",
  },
  // Portal flow LIB-15: Add-on performance warning (portal.html, FLOWS.md LIB-15, DECISIONS D32). Core, because the pages it
  // changes are the shell's Library and an app's settings (pages/library/AddOnLoad.tsx). The count is the shell's own frame
  // registry (frame/bridge.ts `liveFrames`), nothing is measured or sent, and turning an add-on off is the app's usual
  // Enabled switch. Off by default: the shell does not mount add-on frames in a host's slots yet (AK21, which needs the host to
  // mint each add-on frame its own token), so today only an add-on's own settings page is ever a mounted add-on frame.
  {
    id: "addonperf",
    name: "Add-on performance warning",
    sentence: "When three or more add-on frames are open at once in one app, that app's settings and its page in the Library say how many are running there and that each one uses memory and processor time, with a link that opens System Monitor on those add-ons and a Turn off button for each one. Below three nothing shows. Mini counts only the frames it already keeps track of; nothing is measured anew or sent anywhere, and nothing is ever refused.",
    where: "Library: an app's detail sheet and its settings, under Add-ons",
    switch: { kind: "core", key: "labs.addonperf" },
    place: "library",
  },
  // Browse flow ENG-07: Engine per site, listed in Settings (browse.html, FLOWS.md ENG-07). Core, because the page is the shell's
  // Settings › Browser engine (pages/settings/engineSites.ts). Off by default: to share one store with the Browser's site menu,
  // Settings asks the host for a Browser token and reads and edits the Browser's own storage.kv as the Browser. That is the
  // person's own on-device data and nothing leaves the device, but it is a new pattern (the shell acting inside an app's private
  // storage), so it waits for a look before it ships on. The old-engine warning (ENG-08) is on for everyone.
  {
    id: "enginesites",
    name: "Engine per site, in Settings",
    sentence: "Settings › Browser engine lists every site you set to always open in one engine, from the Browser's site menu, with Remove beside each. Removing a rule sends that site back to your default engine, and open tabs follow at once. To show the list, Settings reads the Browser's own saved rules on this device; nothing is sent anywhere.",
    where: "Settings › Browser engine, under Engine per site",
    switch: { kind: "core", key: "labs.enginesites" },
    place: BROWSER_APP,
  },
  {
    id: "genui",
    name: "Answers you can press",
    sentence: "The Agent can put a small form, a set of choices or a short table in the chat, and what you press or fill in goes back to it as your answer. It is built only from Mini's own parts, so nothing in it can load or run anything.",
    where: "Agent chat",
    switch: { kind: "app", app: AGENT_APP, key: "labsGenUi" },
  },
  // Compare sources (docs/design/agent-compare-sources.md): a table over a message's attachments whose quotes are looked for
  // on the device. Off: nothing is offered and a message is only a message (apps/agent/src/core/compare.ts, src/ui/CompareCard.tsx).
  {
    id: "comparesources",
    name: "Compare sources",
    sentence: "Attach 2 to 6 pages, PDFs or notes to a message in the Agent and press Compare these. Your questions are answered in a table with a column for each source, and each answer shows the source's own words. Mini looks for those words in the source on this device: press them to open it there, and any that are not there say so.",
    where: "Agent: the message box, beside two or more attachments",
    switch: { kind: "app", app: AGENT_APP, key: "labsCompare" },
  },
  {
    id: "rapid",
    name: "Several takes at once",
    sentence: "Start an app in Builder from one sentence and get several takes on it side by side, each running in the preview. Builder makes them itself, without a model, so they appear at once; pick one to make it your draft, or ask for more like it.",
    where: "Builder: \"Rapid\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsRapid" },
  },
  // Point at your app (docs/design/builder-point.md): Builder's preview gets a Point button; a click on a part of the
  // app pins it to the next ask, with one-press changes for that kind of part. Off: no button, the preview loads no
  // pointer script and asks are sent as typed (apps/builder/src/core/point.ts).
  {
    id: "pointat",
    name: "Point at your app",
    sentence: "In Builder, point at a part of your app's preview (a button, a list, a heading) and ask for a change to just that part; Shift adds more, each comes with a few one-press changes, and the parts you pointed at glow once the new version shows.",
    where: "Builder: \"Point\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsPointAt" },
    comesWith: "nocode",
  },
  // Before and now (docs/design/builder-compare.md): a Compare button over Builder's preview lays the version before the last
  // change over the app, split by a line you drag. Off: no button and no second frame (apps/builder/src/core/compare.ts).
  {
    id: "compare",
    name: "Before and now",
    sentence: "In Builder, see what your last change did: the version before it lies over your app, split by a line you drag, before on the left and now on the right.",
    where: "Builder: \"Compare\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsCompare" },
    comesWith: "nocode",
  },
  // Edit text in place (docs/design/builder-words.md): click any text in your Builder app and type over it; the page changes
  // with no AI run, saved as its own step. Off: no Edit text button and no editor in the preview (apps/builder/src/core/words.ts).
  {
    id: "words",
    name: "Edit text in place",
    sentence: "In Builder, click any text in your app and type over it. It changes at once, with no wait for the AI, and Undo still works.",
    where: "Builder: \"Edit text\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsWords" },
    comesWith: "nocode",
  },
  // Quick style (docs/design/builder-look.md): try another accent colour or typeface on your Builder app, shown live, kept as one
  // step with no AI run. Off: no Style button and nothing in the preview to show a style with (apps/builder/src/core/look.ts).
  {
    id: "look",
    name: "Quick style",
    sentence: "In Builder, try another accent colour or typeface on your app and see it at once. Keep it, and it is saved as a step you can undo.",
    where: "Builder: \"Style\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsLook" },
    comesWith: "nocode",
  },
  // Ideas from your app (docs/design/builder-ideas.md): the asks offered under a finished Builder turn are read from the app
  // itself, each with why it was offered. Off: the fixed list of follow-ups (apps/builder/src/core/ideas.ts).
  {
    id: "ideas",
    name: "Ideas from your app",
    sentence: "In Builder, the ideas offered after each change come from what your app has and lacks, like a list with no search box, and each says why.",
    where: "Builder: under the latest change",
    switch: { kind: "app", app: BUILDER_APP, key: "labsIdeas" },
    comesWith: "nocode",
  },
  // Try another way (docs/design/builder-another.md): copy a Builder app from its current version, or any earlier one still kept,
  // into a new app with a direction to try, and the original stays as it was. Off: no such button (apps/builder/src/core/another.ts).
  {
    id: "another",
    name: "Try another way",
    sentence: "In Builder, make a copy of your app from any version to try a different direction, like calmer or bolder. The app you started from stays as it was.",
    where: "Builder: under the current change, and in What changed",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAnother" },
  },
  // App pictures (docs/design/builder-pictures.md): Start's "Your apps" shows each app's own first screen, small, drawn in a sealed
  // frame with its scripts taken out. Off: each app shows its first letter (apps/builder/src/core/pictures.ts).
  {
    id: "apppics",
    name: "App pictures",
    sentence: "In Builder, Your apps on the Start screen shows a small picture of each app's own first screen, so you find an app by how it looks.",
    where: "Builder: Start, under Your apps",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAppPictures" },
  },
  // App notes (docs/design/builder-notes.md): a few short lines kept with one Builder app that every change keeps in mind, named
  // above the box you type in. Off: no notes line and nothing extra goes to the model (apps/builder/src/core/appnotes.ts).
  {
    id: "appnotes",
    name: "App notes",
    sentence: "In Builder, keep a few notes with an app, like who it is for or colours to avoid, and every change keeps them in mind. When you ask for something from now on, Builder offers to keep it as a note.",
    where: "Builder: above the box you type changes in",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAppNotes" },
  },
  // Other ways kept together (docs/design/builder-ways.md): in Your apps, copies made with Try another way sit under the app they
  // came from behind one "2 other ways" button. Off: every copy is a card of its own (apps/builder/src/core/ways.ts).
  {
    id: "otherways",
    name: "Other ways kept together",
    sentence: "In Builder, the copies you make with Try another way sit under the app they came from in Your apps, so the list shows each idea once. Press \"2 other ways\" to see them.",
    where: "Builder: Start, under Your apps",
    switch: { kind: "app", app: BUILDER_APP, key: "labsOtherWays" },
  },
  // Versions in pictures (docs/design/builder-versions.md): above Builder's chat, a row of small pictures of each version of the
  // app; pressing one goes back (or forward) to it. Off: no row (apps/builder/src/core/versions.ts, src/ui/Versions.tsx).
  {
    id: "versions",
    name: "Versions in pictures",
    sentence: "In Builder, a row of small pictures above the chat shows every version of your app. Press one to go back to it; the later ones stay, faded, until you make a new change.",
    where: "Builder: above the chat",
    switch: { kind: "app", app: BUILDER_APP, key: "labsVersions" },
  },
  // Ask without changing (docs/design/builder-askabout.md): beside Send in Builder's chat, Ask sends the words as a question about
  // the app; the answer comes in plain words and nothing in the app changes. Off: no Ask button (apps/builder/src/core/askabout.ts).
  {
    id: "askabout",
    name: "Ask without changing",
    sentence: "In Builder, press Ask instead of Send to ask about your app, like \"why is the total wrong?\". You get a short answer and nothing in the app changes; a change that would help is one press from the box.",
    where: "Builder: beside Send in the chat",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAskAbout" },
    comesWith: "nocode",
  },
  // Every size at once (docs/design/builder-sizes.md): Builder's Device size switch gains All, which shows the app at phone,
  // tablet and wide side by side, says under each whether it fits, and offers a fix. Off: no All (apps/builder/src/core/sizes.ts).
  {
    id: "allsizes",
    name: "Every size at once",
    sentence: "In Builder, pick All on the Device size switch to see your app on a phone, a tablet and a wide screen side by side. Each size says whether it fits, outlines the part that runs off the side, and one press asks for a fix.",
    where: "Builder: the Device size switch above your app",
    switch: { kind: "app", app: BUILDER_APP, key: "labsAllSizes" },
  },
  // Line up changes (docs/design/builder-lineup.md): while Builder makes one change, Enter lines up the next ones under it; they
  // start by themselves, one turn each, and a change that fails or is stopped holds the rest. Off: Enter waits as before
  // (apps/builder/src/core/lineUp.ts).
  {
    id: "lineup",
    name: "Line up changes",
    sentence: "In Builder, keep typing while a change is being made: press Enter and the next change waits under it, then starts by itself. Each one is its own step you can undo. If one does not work, the rest wait until you say Go on.",
    where: "Builder: the chat, while a change is being made",
    switch: { kind: "app", app: BUILDER_APP, key: "labsLineUp" },
    comesWith: "nocode",
  },
  // Show where it changed (docs/design/builder-where.md): when a change is kept, Builder's own pointer walks the new version
  // through each new or changed part and rings it, then fades; moving the pointer in the app ends it. A quiet line under the
  // change counts the places and offers Show me. Off: the new version simply shows (apps/builder/src/core/whereChanged.ts).
  {
    id: "wherechanged",
    name: "Show where it changed",
    sentence: "In Builder, when a change is made, Builder's own pointer moves through your app to each part that is new or changed and rings it for a moment. Move your pointer and it steps aside. A line under the change says how many places changed, with Show me to see them again.",
    where: "Builder: your app, after a change",
    switch: { kind: "app", app: BUILDER_APP, key: "labsWhereChanged" },
  },
  {
    id: "watchwork",
    name: "Watch it work",
    sentence: "In Builder, while a change is being written, your app shows where each edit is about to land: a soft field of dots around that part, Builder's pointer with its name tag, and a line that says what it is changing. Leave it on any part keeps that part as it is. When the new version shows, each part says Changed or Kept, then the dots settle.",
    where: "Builder: your app, while a change is written",
    switch: { kind: "app", app: BUILDER_APP, key: "labsWatchWork" },
  },
  // Steps made for each build (docs/design/builder-plan-steps.md): the model plans each new app or change into its own short
  // steps (and a new app's name) and marks where each begins as it writes; the stage prints them out one by one, with Mini's
  // own Try it out last. Off: the three fixed steps (apps/builder/src/core/planSteps.ts, src/ui/Press.tsx).
  {
    id: "plansteps",
    name: "Steps made for each build",
    sentence: "In Builder, each new app or change is planned into its own short steps, named for what is being made, and they print out one by one as Builder really writes them, with the app's name as soon as it has one.",
    where: "Builder: while an app or a change is being made",
    switch: { kind: "app", app: BUILDER_APP, key: "labsPlanSteps" },
  },
  // Where the time went (docs/design/agent-time-split.md): a strip above a run's trace in the Agent, coloured by what the run
  // was doing at each moment (thinking, using tools, waiting for you), with one sentence that says where the time went. Off:
  // the trace is as it was (apps/agent/src/ui/timeSplitModel.ts, src/ui/TimeSplit.tsx).
  {
    id: "timesplit",
    name: "Where the time went",
    sentence: "Above each run's trace in the Agent, one strip shows what the run was doing from start to end: thinking, using tools or waiting for you. A sentence under it says how long each took, and while a run waits on your answer, it counts how long it has waited.",
    where: "Agent: a run's details, above the trace",
    switch: { kind: "app", app: AGENT_APP, key: "labsTimeSplit" },
  },
  // How the plan went (docs/design/agent-plan-actual.md): a run's checklist in the Agent shows what each item took, marks
  // the items added after the first plan, and says in one line how the plan went. Off: the checklist is as it was
  // (apps/agent/src/core/todoTimes.ts, src/ui/planActualModel.ts, src/ui/PlanActual.tsx).
  {
    id: "planactual",
    name: "How the plan went",
    sentence: "In a run's details in the Agent, each item on the plan's checklist shows how long it took, items added after the first plan are marked, and one line says how many steps the plan had, how many were added and which one took longest.",
    where: "Agent: a run's details, the checklist",
    switch: { kind: "app", app: AGENT_APP, key: "labsPlanActual" },
  },
  // Where the money went (docs/design/agent-cost-split.md): under the time strip in a run's details, a small waterfall of
  // the run's cost call by call, split by what it paid for (reading, reading from the cache, writing, helpers), and one
  // sentence on where it went. Off: nothing is drawn (apps/agent/src/ui/costSplitModel.ts, src/ui/CostSplit.tsx).
  {
    id: "costsplit",
    name: "Where the money went",
    sentence: "In a run's details in the Agent, a small chart shows the run's cost call by call, each one starting where spending stood before it, split into reading, reading from the cache, writing and helpers. A sentence says how it added up, whether each call read more as the conversation grew, and what the cache saved.",
    where: "Agent: a run's details, above the trace",
    switch: { kind: "app", app: AGENT_APP, key: "labsCostSplit" },
  },
  // While you were away (docs/design/agent-away-recap.md): when a live run's view comes back after it was hidden for a
  // while, one card says where the run stands now, the steps it took meanwhile and what else moved. "Got it" puts it away.
  // Off: nothing is drawn (apps/agent/src/ui/awayRecapModel.ts, src/ui/AwayRecap.tsx).
  {
    id: "awayrecap",
    name: "While you were away",
    sentence: "When you come back to a run in the Agent that kept going while you were somewhere else, a card says where it stands now, names the steps it took meanwhile and counts the checklist items done, files written and money spent.",
    where: "Agent: a run's details, near the top",
    switch: { kind: "app", app: AGENT_APP, key: "labsAwayRecap" },
  },
  // Where today's spending is heading (docs/design/agent-spend-pace.md): from affectUI's spend forecast. Under today's
  // background AI spend line, a sentence and a thin bar say where the day is heading at this pace (apps/agent/src/ui/spendPaceModel.ts).
  {
    id: "spendpace",
    name: "Where today's spending is heading",
    sentence: "Under today's background AI spend in the Agent, a sentence and a thin bar say where the day is heading at the pace so far: about how much by midnight, or around when it reaches your daily limit. It waits until an hour into the day.",
    where: "Agent: Issues, under today's background AI spend, and the Background AI settings page",
    switch: { kind: "app", app: AGENT_APP, key: "labsSpendPace" },
  },
  // Live board (docs/superpowers/specs/2026-12-11-live-board-design.md): while the Agent works on a task it draws the
  // task's flow on a Canvas board (the chat's own, on this device, unless a shared one is picked: D82), in a pane beside the chat, and takes edits made there as steering. Off: no board is
  // drawn and the Agent's view shows none of its controls (apps/agent/src/core/liveboard/, src/ui/BoardStrip.tsx).
  {
    id: "liveboard",
    name: "Live board",
    sentence: "The Agent thinks on a Canvas board while it works: its steps, ideas and what it noticed are drawn as it goes, with the parts, limits and checks of the work as cards you can change, and it weighs each change. Each chat has a board of its own that only you see, or you pick a shared one. A chat starts as a plain chat; the Chat or Canvas switch above the message box opens its board. The Agent's Live board setting can also start one for tasks with several steps, or for every task.",
    where: "Agent chats, with Canvas installed",
    switch: { kind: "app", app: AGENT_APP, key: "labsLiveBoard" },
  },
  // The same boards for agents that connect to Mini over MCP. A switch of Canvas's own: it answers them, and cannot read the Agent's settings
  // (apps/canvas/src/outside.ts).
  {
    id: "outsideboards",
    name: "Boards for outside agents",
    sentence: "Agents you connected to Mini, like Claude Code, Codex or Cursor, can draw their work on a board of their own in Canvas and hear what you change there. Only you see that board, and on a team's shared board they draw only when it is open.",
    where: "Canvas, when a connected agent draws",
    switch: { kind: "app", app: CANVAS_APP, key: "labsOutsideBoards" },
  },
  // Making the objects, colours, words and starting boards those boards are drawn with. A switch of Builder's own
  // (docs/superpowers/specs/2026-12-24-board-kits-design.md).
  {
    id: "boardkits",
    name: "Board kits",
    sentence: "Make a kit for the boards the Agent draws: your own colours, words and small objects, and scenes, which are starting boards for a kind of work you do often. Describe an object or a scene and your model draws it, then use the kit on your boards, save it as a file, or share it with your workspace or project.",
    where: "Builder, New, Board kit",
    switch: { kind: "app", app: BUILDER_APP, key: "labsBoardKits" },
  },
  // Not from the hub's ranking: Projects, a named group inside a workspace that points at things from any app
  // (state/projects.ts, frame/sidebar/Projects.tsx; docs/design/projects.md).
  {
    id: "projects",
    name: "Projects",
    sentence: "Group pages, notes, chats and anything else you have open into projects, and turn the sidebar into the one you are working on. A project only points at things: nothing moves, one thing can be in several projects, and deleting a project deletes nothing in it. Private tabs never go in. What you group stays on this device: your team sees only a thing you press Share on, and by itself the Agent, with the AI model you chose, sees only names. A chat in one project may ask another once you allow those two.",
    where: "Sidebar: Projects, above the list",
    switch: { kind: "core", key: "labs.projects" },
    place: "sidebar",
  },
  // Flows TAB-33 and TAB-11: today's closed tabs in the sidebar (SHELL-IDEAS-BUILT.md "Closed tabs in Earlier today"). Core,
  // because the switch is the shell's and the Browser cannot read it: the shell tells Browser frames whether it is on
  // (frame/closedTabsBrowser.ts, the same path as Pre-mended), and the Browser publishes its `closed:` entries only while it
  // is. Off by default: those entries (titles and addresses) go out on the shell.sidebar channel, which a remote shell paired
  // through the relay reads too, so turning this on would newly show closed tabs on that other device; it waits for a look.
  // The ribbon scrub itself stays on for everyone, from live tabs only.
  {
    id: "closedtabs",
    name: "Closed tabs in the sidebar",
    get sentence() { return `Tabs you closed today are listed under Earlier today in the sidebar, the time ribbon counts them, and scrubbing it back to an hour lists the tabs closed since with Restore and Reopen this hour. A closed tab reopens the way ${formatShortcut("Mod+Shift+T")} does, and tabs closed together from one group show as one row that brings the whole group back. Private and agent tabs are never listed. While this is on, the closed tabs' titles and addresses are part of the sidebar list, which a shell paired through the relay can also read.`; },
    where: "Sidebar: Earlier today and the time ribbon",
    switch: { kind: "core", key: "labs.closedtabs" },
    place: "sidebar",
  },
  // Controls for what's playing (docs/design/player.md): the Browser's own setting, because the Browser reads the page; the shell
  // draws it in the top bar (frame/player/) and learns of the switch in state/playerLab.ts. Off by default: it adds a control to
  // the top bar and reads the player of a page that sounds.
  {
    id: "player",
    name: "Controls for what's playing",
    sentence: "When a video, song or podcast plays in a tab you are not looking at, the top bar shows what it is, in any app: pause it, go back 10 seconds or forward 30, move to another place, change its speed, mute it, or go to its tab. What plays waits while you talk to Voice and goes on after. A private tab shows no title, no page is named while you present or share your screen, and nothing is stored or sent.",
    where: "Top bar, while a tab plays sound and is not in front",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPlayer" },
  },
  // Live cards for websites (docs/design/live-cards.md): a card of facts a person picked from a site's page, or a ready-made one,
  // when the pointer rests on that site's tab. Core, because the sidebar is the shell's; the Browser hears it from
  // frame/siteCardsBrowser.ts. Off by default: it reads the open page of a tab you rest on, and adds a pop-up to every web tab.
  {
    id: "sitecards",
    name: "Live cards for websites",
    sentence: "Rest the pointer on a website's tab or pinned icon and a card shows what matters on that page, like unread mail, a pull request's checks or a price. To make your own, right-click the tab, choose Live card… and click the parts of the page you want. Drag a card out to keep it in a small window on top of your work. A card only reads the page while its tab is awake, shows nothing for private tabs or while you present, and what it reads stays on this device.",
    where: "Sidebar: website tabs and pinned icons",
    switch: { kind: "core", key: "labs.sitecards" },
    place: "sidebar",
  },
  // Translate a page (apps/browser translateLab.ts, pageTranslate.ts, core/translatePage.page.js, ui/TranslateBar.tsx;
  // docs/design/translate-page.md): the page's own words change in place, through the host's `condense/translate`.
  {
    id: "translate",
    name: "Translate a page",
    sentence: "Press Translate page and the page's own words change into your language where they are, starting with the part you are looking at. Its text goes to the AI model you connected, only when you press, and never from a private tab. Hold Control over a passage to see its original words, or bring the whole page back in one press. A passage whose numbers would change stays as it was.",
    where: "Browser menu: \"Translate page\", and the command bar",
    switch: { kind: "app", app: BROWSER_APP, key: "labsTranslate" },
  },
  // Flow VOI-04: per-step narration (command.html#flow=VOI-04; SHELL-IDEAS-BUILT.md "Voice rim, barge-in, step narration and microphone
  // help"). In the Voice app, so its switch is Voice's own setting, and it only offers the "How much to say" choice (one line or each
  // step) in Voice's settings and Settings › Voice. Off by default: the step titles are new text spoken through the voice the person
  // speaks with, and when that voice is a speech provider they leave the device as text. The rim and barge-in are on for everyone.
  {
    id: "stepnarrate",
    name: "Narrate each step",
    sentence: "While the Agent works on what you said aloud, Voice says the title of each step it takes, short and at most one line every few seconds, if you choose Each step under How much to say. Only the plan's step titles are read, never what a step saw or wrote. The titles go to the voice you speak with, so a speech provider you picked receives them as text.",
    where: "Voice settings and Settings › Voice: How much to say",
    switch: { kind: "app", app: VOICE_APP, key: "labsNarrateSteps" },
  },
  // Flow LIB-10: Probation and rollback (portal.html, FLOWS.md LIB-10; SHELL-IDEAS-BUILT.md "Library health"). Core, because the
  // page is the shell's Library (pages/library/ProbationNotes.tsx). The probation note itself is on for everyone; Roll back is
  // off by default. It asks the host for the version before (POST /apps/{id}/rollback), which records it as the person's choice.
  {
    id: "librollback",
    name: "Roll back a new version",
    sentence: "While a new version of an app is on its 24-hour probation, its note in Library › Installed has Roll back. Pressing it, and confirming, puts the version before it back with the access it had. The app's update history and the activity log say you rolled it back, and Mini won't install that version again unless you ask. Nothing is sent anywhere.",
    where: "Library › Installed: the note \"Updated, trying it out\"",
    switch: { kind: "core", key: "labs.librollback" },
    place: "library",
  },
  // Flow SET-34: typed fields in an app's settings (settings.html#flow=SET-34; SHELL-IDEAS-BUILT.md "Settings forms"). Core, because
  // the form is the shell's (pages/library/AppSettings.tsx). Off by default. The host checks a saved JSON
  // value's size and a number's range either way (CONTRACT.md § 2 "Settings"); off, a JSON setting is named but not edited here.
  {
    id: "typedfields",
    name: "JSON and number ranges in app settings",
    sentence: "In an app's settings, a setting the app declares as JSON gets a JSON box that says what is wrong with the text before you save, and a number with a lowest and highest value says its range, like 2 to 60, and is checked against it. Only apps that declare such settings change. Nothing is sent anywhere.",
    where: "Library › an app › Settings",
    switch: { kind: "core", key: "labs.typedfields" },
    place: "library",
  },
  // Not from the hub's ranking: a post of a desktop app swapping in its new version mid-reply under a shader, with the
  // agents still running. Here an open app's new version takes its panes' place without a blank pane (state/molt.ts).
  {
    id: "molt",
    name: "Update open apps in place",
    sentence: "When an app you have open gets a new version, it changes in place: its panes are told to save, a ripple runs out from where you pressed, and the new version opens under it where the old one was, while your other panes keep running. A short note in the pane says what changed. A rebuilt app you are making, and Mini's own Install and restart, change the same way.",
    where: "Updating an app you have open (its update icon, or Library); Install and restart in Settings › About",
    switch: { kind: "core", key: "labs.molt" },
    place: "library",
  },
  // Flow SET-39: "This site does not allow embedding" (settings.html#flow=SET-39; SHELL-IDEAS-BUILT.md). Lives in the Browser,
  // so it is the Browser's own setting (apps/browser core/frameRefused.ts, frameRefused.ts, ui/FrameRefusedNote.tsx). Off by
  // default: a refusal can only be seen where the browser Mini is shown in leaves a readable blank frame (WebKit, Firefox);
  // Chromium hides it, so there the note can't appear yet.
  {
    id: "framerefused",
    name: "This site does not allow embedding",
    sentence: "When the Browser shows pages in a frame, as it does when you open Mini in a web browser, a site that refuses to be shown inside another page gets a note saying so, with Open in a new tab, in place of a blank page. Some browsers hide the refusal, so the note can't always appear. Nothing is fetched or sent.",
    where: "Browser, in place of the page, when pages open in a frame",
    switch: { kind: "app", app: BROWSER_APP, key: "labsFrameRefused" },
  },
  // From a liquid-glass motion post (craft_120): a glass control that splits like a liquid and swells into a menu. The
  // kit's droplet.tsx on the shared springs; Canvas is the first app to use it, above a selection.
  {
    id: "droplet",
    name: "Liquid selection bar",
    sentence: "The bar above a selection becomes liquid glass. It arrives as one drop that names what you picked, then splits into its colour, the commands you use most for that kind of selection, More and Done. A drop with choices swells into a glass menu and pours back when you pick, and the drops gather while the board moves.",
    where: "Canvas, above the selected shapes",
    switch: { kind: "app", app: CANVAS_APP, key: "labsDroplet" },
  },
  // Fan out (apps/builder/src/core/fanOut.ts, ui/FanOut.tsx): one thing per line, one app draft per line, side by side like
  // the panes of a workspace, with Builder's note floating over them. Creative's build sessions can send their To build cards.
  {
    id: "fanout",
    name: "Fan out",
    sentence: "Write one thing per line in Builder and it makes an app for each, side by side, each running in the preview. Make one bigger, star the ones you like or change one line's words, then keep them as projects or make one app of them all. Nothing is kept until you say.",
    where: "Builder: \"Fan out\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsFanOut" },
  },
  {
    id: "fanoutcreative",
    name: "Fan out from Creative",
    sentence: "In a Creative build session, More › Fan out in Builder sends the cards in To build to Builder, which makes an app for each one side by side, and the cards move to Building. Builder's own Fan out switch has to be on for the apps to be made.",
    where: "Creative build sessions, the More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsFanOut" },
    alsoNeeds: "fanout",
  },
  // Creative: Live sessions from the Schedule (liveAhead.ts in the Creative app), from the "Apps made together" prototype's
  // build-alongs: a host, a time, who's going and an I'm in button. Schedule hands Creative its coming live events.
  {
    id: "liveahead",
    name: "Live sessions from the Schedule",
    sentence: "Live sessions planned in Schedule show on Creative's home as tickets that warm up as the start nears. Say I'm in, Maybe or Can't make it, see who else is going, get a quiet nudge five minutes before, and a Starting now bar takes you straight in.",
    where: "Creative, the top of the list of sessions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveAhead" },
  },
  {
    id: "togetherbuilder",
    name: "Build together from Creative",
    sentence: "A Creative build session on this device can ask Builder to make what the group chose, after you press Build it there. The session sees Builder's planned steps, the part it is changing and a sketch of the app's screen, and when you finish the app it keeps who made it: words only, never the app's code or your other apps.",
    where: "Builder, when a Creative session sends a build",
    switch: { kind: "app", app: BUILDER_APP, key: "labsTogether" },
  },
  // Fledge (state/fledge.ts, frame/fledge.css, frame/Standalone.tsx; docs/design/fledge.md): like Open in new window, but the
  // app leaves Mini as an app of its own, with its own process, window and icon, borrowing the Mini that is running.
  {
    id: "fledge",
    name: "Open a pane as its own app",
    get sentence() { return `Open as an app: a pane becomes an app of its own, with its own window and its own icon in ${dockName()}, and comes back with Back to Mini. Only in the Mini desktop app.`; },
    where: "View options of a pane: \"Open as an app\"",
    switch: { kind: "core", key: "labs.fledge" },
    place: "panes",
  },
  // affectUI's cards that lean toward the pointer, here on Mini's pinned app tiles in the launcher (frame/launcher/tilt.ts,
  // frame/launcher.css; docs/design/launcher-tilt.md). Only with full motion and a mouse or pen; touch and reduced motion stay still.
  {
    id: "tilt",
    name: "Tiles that lean",
    sentence: "Pinned app tiles in the launcher lean a little toward the pointer as it moves over them, catch a soft light where it is, and spring back when it leaves. Touch, dragging and reduced motion keep them still.",
    where: "The launcher, the Pinned group",
    switch: { kind: "core", key: "labs.tilt" },
    place: "look",
  },
  // Not from the hub's ranking: an app icon on vibrant.design that leaves the Dock as glass and becomes its window. Here
  // Mini's own flower does it, once a launch (state/unfold.ts, frame/unfold.css, index.html; docs/design/unfold.md).
  {
    id: "unfold",
    name: "Opening and icon animation",
    get sentence() { return `When Mini starts, ${isApplePlatform() ? "your desktop goes soft and its flower comes up large from Mini's icon in the Dock" : "its flower comes up large from the bottom of the window"}, turns its petals as it rises to the middle, and opens into Mini.${isApplePlatform() ? " The first time is longer; after that it is quick." : ""} The small window of Mini's ${isApplePlatform() ? "menu bar" : "tray"} icon opens the same way, only quicker. ${isApplePlatform() ? "The" : "On Windows the"} icon moves too: petals turn behind its face while it works, it hops when something needs you, blinks when work is done and closes its eyes while paused. Any key or click ends an opening at once. With reduced motion the flower simply shows and fades, and the icon stays still, as it does while the computer saves power.`; },
    get where() { return `Each time Mini starts, and at its ${isApplePlatform() ? "menu bar" : "tray"} icon; turning it on here plays the opening once now`; },
    switch: { kind: "core", key: "labs.unfold" },
    place: "look",
  },
  {
    // Wave 4, shell/tab-hover-card (Dia: "Keep Tab and Group Previews Open as You Approach"): a tab row at rest in the
    // sidebar opens a card with its title, site and picture. Core, because the sidebar is the shell's. Off by default:
    // it adds a pop-up that appears on its own to every tab row, and the pictures are of pages the person has open, so
    // it waits for a look.
    id: "tabcards",
    name: "Preview cards for tabs",
    sentence: "Rest the pointer on a tab in the sidebar for half a second, or move to it with the keyboard, and a small card opens beside the row.",
    where: "Sidebar: tab rows",
    switch: { kind: "core", key: "labs.tabcards" },
    place: "sidebar",
  },
  // Trail (ui/kit/src/trail.tsx and each app's trail.ts; docs/design/trail.md): work handed between Canvas, Creative and
  // Builder remembers every app it passed through. Each app has its own switch; an app whose switch is off ignores a trail.
  {
    id: "trailcanvas",
    name: "Where work has been",
    sentence: "What Creative or Builder puts on a board shows the whole path the work took, as a line of chips, each one opening that stop again. Make an app from this or Start a session about this from those shapes carries the path on. The path is kept on this device.",
    where: "Canvas, the notice after something arrives on a board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTrail" },
  },
  {
    id: "trailcreative",
    name: "Where work has been in Creative",
    sentence: "A session started from Canvas or Builder shows the whole path the work took under its title, each stop opening it there again, and Put on a board or Make an app from this carries the path on. The path is kept with the session on this device.",
    where: "Creative, under the title of a session started from another app",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTrail" },
  },
  {
    id: "trailbuilder",
    name: "Where work has been in Builder",
    sentence: "An app made from a board or a session shows the whole path the work took, under its name, each stop opening it there again, and Send to… carries the path on. The path is kept with the app on this device.",
    where: "Builder, under the name of an app made from another app",
    switch: { kind: "app", app: BUILDER_APP, key: "labsTrail" },
  },
];

export const labById = (id: LabId): Lab | undefined => LABS.find((l) => l.id === id);

/** The lab this one builds on (`alsoNeeds`) when that one is off, so this one does nothing yet; null otherwise or before the switches are read. */
export function labWaitsOn(lab: Lab, on: Partial<Record<LabId, boolean>> | undefined): Lab | null {
  if (!lab.alsoNeeds || !on) return null;
  return on[lab.alsoNeeds] === true || (lab.orNeeds && on[lab.orNeeds] === true) ? null : labById(lab.alsoNeeds) ?? null;
}

/** A switch value as stored: a boolean is what the person chose; anything else reads as the lab's default. */
export const labOn = (v: unknown, dflt = false): boolean => (typeof v === "boolean" ? v : dflt);

/** An app lab's switch from its app's settings: the person's own choice, or else what the lab it comes with gives it. */
export function appLabOn(lab: Lab, settings: Record<string, unknown>): boolean {
  const base = lab.comesWith && labById(lab.comesWith);
  return labOn(settings[lab.switch.key], base ? appLabOn(base, settings) : lab.defaultOn === true);
}

/** On when Mini came: a lab another one brings is on when that one is. */
export const labCameOn = (lab: Lab): boolean => (lab.comesWith ? labById(lab.comesWith) : lab)?.defaultOn === true;

/** Shell-side lab switches, followed from core settings (defined in labSignals.ts). */
export { labsKnown, labKin, labPoint, labPaper, labCustoms, labTouch, labBar, labPremended, labRecall, labSeams, labGravity, labTide, labTideSnooze, labCopyCall, labHyper, labCairn, labJournal, labPair, labTalkpoint, labReceipt, labMise, labMoving, labTape, labWipe, labLeash, labBackdrop, labA11yPreview, labSeasons, labGlance, labGlide, labTideLine, labAgentIds, labReel, labQuiet, labZoomOut, labRim, labRehearse, labFifteen, labIntentTile, labKind, labCables, labNextThing, labDoor, labDashWrite, labMaterials, labFocusDim, labLanes, labDeskHour, labSayIt, labGrow, labRecdo, labSurface, labFork, labPointLive, labTabletRooms, labSayLand, labBarAnswers, labChromeOnDemand, labRemoteHand, labCircleIt, labBaton, labDeskTab, labCommons, labPointerTail, labCueSheet, labDrift, labAttention, labIslandControls, labRunCard, labStreet, labPhoneShell, labLibBlocked, labAddonPerf, labEngineSites, labClosedTabs, labSiteCards, labLibRollBack, labTypedFields, labMolt, labUnfold, labProjects, labTilt, labFledge, labTabCards, labSitesWait, labWidgetGlance };

const CORE_SIGNALS: Partial<Record<LabId, typeof labKin>> = { kin: labKin, point: labPoint, paper: labPaper, customs: labCustoms, touch: labTouch, bar: labBar, premended: labPremended, recall: labRecall, seams: labSeams, gravity: labGravity, tide: labTide, tidesnooze: labTideSnooze, copycall: labCopyCall, hyper: labHyper, cairn: labCairn, journal: labJournal, pair: labPair, talkpoint: labTalkpoint, receipt: labReceipt, mise: labMise, moving: labMoving, tape: labTape, wipe: labWipe, leash: labLeash, backdrop: labBackdrop, a11ypreview: labA11yPreview, seasons: labSeasons, glance: labGlance, glide: labGlide, tideline: labTideLine, agentids: labAgentIds, reel: labReel, quiet: labQuiet, zoomout: labZoomOut, rim: labRim, rehearse: labRehearse, fifteen: labFifteen, intenttile: labIntentTile, kind: labKind, cables: labCables, nextthing: labNextThing, door: labDoor, dashwrite: labDashWrite, materials: labMaterials, focusdim: labFocusDim, lanes: labLanes, deskhour: labDeskHour, sayit: labSayIt, grow: labGrow, recdo: labRecdo, surface: labSurface, fork: labFork, pointlive: labPointLive, tabletrooms: labTabletRooms, sayland: labSayLand, baranswers: labBarAnswers, chromeond: labChromeOnDemand, remotehand: labRemoteHand, circleit: labCircleIt, baton: labBaton, desktab: labDeskTab, commons: labCommons, pointertail: labPointerTail, cuesheet: labCueSheet, drift: labDrift, attention: labAttention, islandcc: labIslandControls, runcard: labRunCard, street: labStreet, phoneshell: labPhoneShell, libblocked: labLibBlocked, addonperf: labAddonPerf, enginesites: labEngineSites, closedtabs: labClosedTabs, sitecards: labSiteCards, librollback: labLibRollBack, typedfields: labTypedFields, molt: labMolt, unfold: labUnfold, projects: labProjects, tilt: labTilt, fledge: labFledge, tabcards: labTabCards, siteswait: labSitesWait, widgetglance: labWidgetGlance };

/** Read every core lab switch from a core settings object. */
export function coreLabsFrom(settings: Record<string, unknown> | undefined): Partial<Record<LabId, boolean>> {
  const out: Partial<Record<LabId, boolean>> = {};
  for (const l of LABS) if (l.switch.kind === "core") out[l.id] = labOn(readSetting<unknown>(settings ?? {}, l.switch.key, undefined), l.defaultOn === true);
  return out;
}

function applyCore(settings: Record<string, unknown>, saved: ReadonlySet<LabId>): void {
  const vals = coreLabsFrom(settings);
  for (const [id, sig] of Object.entries(CORE_SIGNALS)) if (sig && !saved.has(id as LabId)) sig.value = vals[id as LabId] === true;
  labsKnown.value = true;
}

// Only the latest read may initialize the shell. Skip switches saved locally since that read started.
let savedDuringRead: Set<LabId> | undefined;
let wired = false;
/** Follow the core lab switches. Idempotent. */
export function wireLabs(): void {
  if (wired) return;
  wired = true;
  const pull = async () => {
    const saved = new Set<LabId>();
    savedDuringRead = saved;
    try {
      const settings = await api.coreSettings();
      if (savedDuringRead === saved) applyCore(settings, saved);
    }
    catch { /* offline or an older host: labs stay as they are (off at start) */ }
    finally { if (savedDuringRead === saved) savedDuringRead = undefined; }
  };
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && (k === "labs" || k.startsWith("labs.")))) void pull();
  });
}

const followed = new Set<LabId>();
/**
 * A window that does not follow every lab (a runtime or pop-out window, which never calls `wireLabs`) follows just this one
 * core lab: read now, and again whenever the host says the labs changed. Every other lab stays as it was in that window.
 * Idempotent per lab; nothing to do where `wireLabs` already follows them all.
 */
export function followCoreLab(id: LabId): void {
  const sig = CORE_SIGNALS[id];
  if (!sig || wired || followed.has(id)) return;
  followed.add(id);
  let seq = 0;
  const pull = async () => {
    const mine = ++seq;
    try {
      const on = coreLabsFrom((await api.coreSettings()) as Record<string, unknown>)[id] === true;
      if (mine === seq) sig.value = on; // a newer read started meanwhile: its answer is the fresh one
    }
    catch { /* offline or an older host: the switch stays as it is (off at start) */ }
  };
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && (k === "labs" || k.startsWith("labs.")))) void pull();
  });
}

/** Read a lab's switch from the host. */
export async function readLab(lab: Lab): Promise<boolean> {
  const dflt = lab.defaultOn === true;
  if (lab.switch.kind === "core") return labOn(readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, lab.switch.key, undefined), dflt);
  // Notes and Editor may open without the Agent. Only a settled main-window inventory proves it is missing;
  // during boot, a refresh or a failed refresh, keep asking the host for the actual Stain setting.
  if (lab.id === "stain" && !isAuxiliaryWindow && boot.peek().state === "ready" &&
      !appInventoryRefresh.peek() && !appById.peek().has(AGENT_APP)) return false;
  return appLabOn(lab, await api.settings(lab.switch.app));
}

/** Turn a lab on or off, or (null) let one that comes with another lab follow it again. Core labs also update their signal at once. */
export async function setLab(lab: Lab, to: boolean | null, saveCore: (key: string, value: unknown) => Promise<void>): Promise<void> {
  if (lab.switch.kind === "core") {
    const on = to ?? lab.defaultOn === true;
    await saveCore(lab.switch.key, on);
    savedDuringRead?.add(lab.id);
    const sig = CORE_SIGNALS[lab.id];
    if (sig) sig.value = on;
    return;
  }
  await api.saveSettings(lab.switch.app, { [lab.switch.key]: to });
}

/** Test hook: forget wiring and turn every shell lab off. */
export function resetLabsForTest(): void {
  wired = false;
  savedDuringRead = undefined;
  followed.clear();
  for (const sig of Object.values(CORE_SIGNALS)) if (sig) sig.value = false;
  labsKnown.value = false;
}
