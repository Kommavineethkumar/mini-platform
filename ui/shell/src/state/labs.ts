// Labs: new ideas from the Mini design hub that are built but off until the person turns them on (Settings › Labs).
// Each lab has one switch. Shell-side labs are core settings (`labs.<id>`); a lab that lives inside an app (the Agent,
// the Browser) is that app's own manifest setting, so the app can read it without asking the shell. A switch is off
// by default unless its lab is marked `defaultOn` (fully working, nothing waiting on the host, and it never lets the
// Agent do more without asking); a missing or malformed value reads as that default, and the person can always turn
// it off in Settings › Labs.
import { labsKnown, labKin, labPoint, labPaper, labCustoms, labTouch, labBar, labPremended, labRecall, labSeams, labGravity, labTide, labTideSnooze, labCopyCall, labHyper, labCairn, labJournal, labPair, labTalkpoint, labReceipt, labMise, labMoving, labTape, labWipe, labLeash, labBackdrop, labA11yPreview, labSeasons, labGlance, labGlide, labTideLine, labAgentIds, labReel, labQuiet, labZoomOut, labRim, labRehearse, labFifteen, labIntentTile, labKind, labCables, labNextThing, labDoor, labDashWrite, labMaterials, labFocusDim, labLanes, labDeskHour, labSayIt, labGrow, labRecdo, labSurface, labFork, labPointLive, labTabletRooms, labSayLand, labBarAnswers, labChromeOnDemand, labRemoteHand, labCircleIt, labBaton, labDeskTab, labCommons, labPointerTail, labCueSheet, labDrift, labAttention, labIslandControls, labRunCard, labPhoneToday, labStreet, labPhoneShell, labLibBlocked, labAddonPerf, labEngineSites, labClosedTabs, labSiteCards, labLibRollBack, labTypedFields, labWentTo, labMolt, labUnfold, labProjects, labOtherSchedules, labTilt, labFledge, labTabCards, labWinPicture, labSitesWait, labWidgetGlance } from "./labSignals";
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
// One id to a line, so that two labs added at the same time merge without a clash.
export type LabId =
  | "stain"
  | "hands"
  | "kin"
  | "point"
  | "paper"
  | "customs"
  | "touch"
  | "bar"
  | "premended"
  | "lookagain"
  | "recall"
  | "seams"
  | "gravity"
  | "askwhere"
  | "replay"
  | "tide"
  | "tidesnooze"
  | "copycall"
  | "hyper"
  | "cairn"
  | "journal"
  | "pair"
  | "stream"
  | "gathered"
  | "talkpoint"
  | "receipt"
  | "mise"
  | "moving"
  | "tape"
  | "shades"
  | "tagbots"
  | "crew"
  | "helperstory"
  | "annotate"
  | "wipe"
  | "review"
  | "diagram"
  | "boardtalk"
  | "flow"
  | "lantern"
  | "ports"
  | "loops"
  | "tallies"
  | "gaps"
  | "sprout"
  | "turn"
  | "borrow"
  | "cursorchat"
  | "laser"
  | "edgemarks"
  | "follow"
  | "spotlight"
  | "rollcall"
  | "framehop"
  | "mapfaces"
  | "cheer"
  | "peek"
  | "boardtimer"
  | "measure"
  | "focusframe"
  | "dotvote"
  | "tidyup"
  | "boardfind"
  | "listnotes"
  | "speakernotes"
  | "boardtime"
  | "boardthings"
  | "porthole"
  | "leash"
  | "desktop"
  | "backdrop"
  | "setuptalk"
  | "a11ypreview"
  | "downloads"
  | "seasons"
  | "glance"
  | "glide"
  | "nocode"
  | "firstlook"
  | "tideline"
  | "agentids"
  | "reel"
  | "zoom"
  | "readerzoom"
  | "quiet"
  | "zoomout"
  | "rim"
  | "typeset"
  | "rehearse"
  | "doorway"
  | "doorwaycreative"
  | "invite"
  | "lightup"
  | "catchmeup"
  | "catchup"
  | "pins"
  | "reactions"
  | "stacks"
  | "marks"
  | "round"
  | "play"
  | "occasions"
  | "helper"
  | "holdmove"
  | "together"
  | "lanelife"
  | "thumbreach"
  | "sessionlooks"
  | "faces"
  | "teamspace"
  | "draw"
  | "undotogether"
  | "activity"
  | "hostnotes"
  | "livenotify"
  | "pointers"
  | "creativeprofile"
  | "creativesound"
  | "stickers"
  | "steady"
  | "actionitems"
  | "welcome"
  | "rewind"
  | "park"
  | "agree"
  | "coins"
  | "hostplan"
  | "followhost"
  | "givefloor"
  | "templates"
  | "namesoff"
  | "decide"
  | "calmroom"
  | "launchcard"
  | "sorttogether"
  | "kudos"
  | "buildalong"
  | "boardmap"
  | "mediacards"
  | "remix"
  | "huddle"
  | "breakout"
  | "cardlinks"
  | "tipscreative"
  | "games"
  | "creativecommands"
  | "wrapupcreative"
  | "tactile"
  | "asks"
  | "livedoor"
  | "present"
  | "warmups"
  | "lobby"
  | "reveal"
  | "heard"
  | "overdays"
  | "crmotion"
  | "livewindow"
  | "livewindownotes"
  | "pour"
  | "pourcreative"
  | "pourbuilder"
  | "fifteen"
  | "intenttile"
  | "policyread"
  | "kind"
  | "xray"
  | "cables"
  | "nextthing"
  | "copilot"
  | "capitalwords"
  | "river"
  | "notebook"
  | "door"
  | "dashwrite"
  | "materials"
  | "focusdim"
  | "pond"
  | "lanes"
  | "deskhour"
  | "sayit"
  | "grow"
  | "floor"
  | "recdo"
  | "routineweek"
  | "rundetail"
  | "recipefile"
  | "stepfails"
  | "recipeideas"
  | "sentenceapp"
  | "surface"
  | "moldtalk"
  | "rewrite"
  | "fork"
  | "wakelater"
  | "pointlive"
  | "tabletrooms"
  | "sayland"
  | "pocket"
  | "nightcrew"
  | "worktreeseed"
  | "baranswers"
  | "chromeond"
  | "remotehand"
  | "circleit"
  | "baton"
  | "desktab"
  | "commons"
  | "pointertail"
  | "cuesheet"
  | "drift"
  | "attention"
  | "exthole"
  | "designpick"
  | "practice"
  | "pagechecks"
  | "testrows"
  | "testcompare"
  | "testwatch"
  | "pagemarkup"
  | "islandcc"
  | "runcard" | "phonetoday"
  | "street"
  | "phoneshell"
  | "termdrop"
  | "cmdlist"
  | "openerrors"
  | "afterfail"
  | "stickycmd"
  | "localsite"
  | "outputfilter"
  | "coversecrets"
  | "termsetups"
  | "termsay"
  | "libblocked"
  | "addonperf"
  | "enginesites"
  | "genui"
  | "rapid"
  | "pointat"
  | "compare"
  | "words"
  | "look"
  | "ideas"
  | "another"
  | "apppics"
  | "appnotes"
  | "otherways"
  | "versions"
  | "askabout"
  | "allsizes"
  | "lineup"
  | "wherechanged"
  | "watchwork"
  | "plansteps"
  | "timesplit"
  | "planactual"
  | "costsplit"
  | "awayrecap"
  | "spendpace"
  | "liveboard"
  | "outsideboards"
  | "boardkits"
  | "projects"
  | "otherschedules"
  | "closedtabs"
  | "sitecards"
  | "stepnarrate"
  | "librollback"
  | "typedfields"
  | "wentto"
  | "framerefused"
  | "droplet"
  | "fanout"
  | "fanoutcreative"
  | "togetherbuilder"
  | "appsends"
  | "molt"
  | "trailcanvas"
  | "trailcreative"
  | "trailbuilder"
  | "unfold"
  | "tabcards"
  | "winpicture"
  | "tilt"
  | "fledge"
  | "study"
  | "studyreview"
  | "pdfchanges"
  | "keyfacts"
  | "termsexplained"
  | "pagebeside"
  | "copytable"
  | "pdfreferences" | "readaloud" | "formblanks" | "chaptertime"
  | "liveahead"
  | "elsewhere"
  | "take"
  | "findtime"
  | "holdfocus"
  | "secondclock"
  | "focustasks"
  | "parkthought"
  | "besthours"
  | "walkboard"
  | "whohasroom"
  | "quietcards"
  | "leftoff"
  | "blockersstay"
  | "healthweeks"
  | "todos"
  | "todaynote"
  | "quickinsert"
  | "outline"
  | "filepreviews"
  | "filetables"
  | "pickseveral"
  | "filespace"
  | "grid"
  | "parts"
  | "bothviews"
  | "filechanges"
  | "gitchanges"
  | "roundup"
  | "whosin"
  | "sayitshort"
  | "nextstep"
  | "blockplan"
  | "quietdial"
  | "typeevent"
  | "dayload"
  | "endearly"
  | "wrapup"
  | "lookcloser"
  | "calmboard"
  | "sinceyou"
  | "tasksfromlist"
  | "columnroom"
  | "severaltasks"
  | "dueahead"
  | "inboxbrief"
  | "walkcheckin"
  | "herealready"
  | "comesround"
  | "messagesbrief"
  | "findnote"
  | "relatednotes"
  | "followup"
  | "notetables"
  | "tableask"
  | "notepictures"
  | "comparefiles"
  | "foldernote"
  | "tidyfolder"
  | "filenames"
  | "clearcopies"
  | "filetree"
  | "sharedfiles"
  | "askfolder"
  | "twofiles"
  | "fileproblems"
  | "replacefiles"
  | "filelines"
  | "linecomments"
  | "edittogether"
  | "codeguides"
  | "commitfiles"
  | "runandfix"
  | "findnames"
  | "sharefree"
  | "everyonesday"
  | "whatholds"
  | "dayparts"
  | "notetodos"
  | "bring"
  | "plannednext"
  | "saidanddone"
  | "nexttotasks"
  | "fittasks"
  | "plantoday"
  | "taskseverywhere"
  | "plandayhours"
  | "fillhours"
  | "pdfreviewmarks"
  | "teammarks"
  | "phonepresent"
  | "passon"
  | "readto"
  | "papertag"
  | "scripts"
  | "runerrors"
  | "codeleftoff"
  | "branchwork"
  | "noteconnections"
  | "asknotes"
  | "notetemplates"
  | "filesgit"
  | "player"
  | "translate"
  | "comparepages"
  | "newsshort"
  | "pageguide"
  | "jsonview"
  | "logview"
  | "siteswait"
  | "picturesready"
  | "zipfiles"
  | "cleanpapers"
  | "widgetglance"
  | "repeatweek"
  | "appdates" | "datetime" | "datedone" | "weekwent"
  | "picknotes"
  | "tidytags"
  | "noteparts"
  | "noteformat" | "livemarks" | "bringback" | "movewords" | "notecards"
  | "editpicture"
  | "morekinds"
  | "filefinder" | "fileflags" | "foldersetup" | "newhere"
  | "focusgoal"
  | "pagewatch"
  | "recipewhen"
  | "sessionnote"
  | "comparesources"
  | "recipeshere"
  | "repeatrun"
  | "printnote"
  | "teamnote"
  | "notecomments"
  | "notereads"
  | "foldercheckpoint" | "getready"
  | "cookienotices"
  | "darkpages"
  | "filldetails"
  | "lookphotos"
  | "pdfpages"
  | "fillsign"
  | "collectpage" | "earliertimes" | "afterwards" | "during";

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
export const TESTING_APP = "dev.mini.testing";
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
export const LAB_APP_NAMES = { [AGENT_APP]: "Agent", [BROWSER_APP]: "Browser", [CANVAS_APP]: "Canvas", [BUILDER_APP]: "Builder", [CREATIVE_APP]: "Creative", [MOLDABLE_APP]: "Moldable", [PORTAL_APP]: "Portal", [TERMINAL_APP]: "Terminal", [CAPITAL_APP]: "Capital", [SCHEDULE_APP]: "Schedule", [SYSMON_APP]: "System Monitor", [REMOTE_APP]: "Remote", [VOICE_APP]: "Voice", [READER_APP]: "Reader", [EDITOR_APP]: "Editor", [FILES_APP]: "Files", [NOTES_APP]: "Notes", [FOCUS_APP]: "Focus", [TEAMBOARD_APP]: "Board", [CHECKIN_APP]: "Check-ins", [DASHBOARD_APP]: "Dashboard", [RECIPES_APP]: "Recipes", [ARTICLES_APP]: "Articles", [TESTING_APP]: "Tests" } as const;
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
    sentence: "Point at a part inside an app, or at the top bar, and a plain on/off or list setting changes in the panel, with Undo. The Agent's own settings never change here; they only open their page.",
    where: "The pointing panel on a part inside an app (needs \"Change it by pointing\")",
    switch: { kind: "core", key: "labs.pointlive" },
    place: "look",
    alsoNeeds: "point",
  },
  {
    id: "paper",
    name: "Lend or copy a pane",
    sentence: "Lend, give or copy a pane to someone, see what crossed, and end a lend at any time.",
    where: "A pane's View options: \"Lend or copy this pane\" (under More… when the menu is long)",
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
    where: "The bar over a focused pane (needs \"App commands first in the command bar\")",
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
    sentence: "When you move something from one pane to another, Mini remembers the link between them for the session.",
    where: "Between panes",
    switch: { kind: "core", key: "labs.seams" },
    place: "panes",
  },
  // The hand-offs' own memory (state/wentTo.ts, CONTRACT § 3.8 "Went to"). Core, because only the shell sees who sent what where; it grew
  // from the seams' ledger, which is per pane and per session. Off by default: it keeps something between sessions.
  {
    id: "wentto",
    name: "Remember where you sent things",
    sentence: "When you send a note, a task or an event to another app, Mini remembers on this device which app it went to, so you can open what was made from it. It keeps the apps and which item it was, never a title or any text. Nothing is remembered from a private tab or while you present, and turning this off forgets it all.",
    where: "The command bar: Actions on a note, task or event you found",
    switch: { kind: "core", key: "labs.wentto" },
    place: "commands",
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
    where: "Request notices (needs \"Notices that wait while you read\")",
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
    get sentence() { return `${isApplePlatform() ? "Hold Option in the command bar or over an app's top-bar actions, or press" : "Press"} Show commands in the command bar's footer${isApplePlatform() ? "" : ` (${formatShortcut("Mod+Shift+.")})`} to see the command line behind each one, ready to copy.`; },
    get where() { return `Command bar (${formatShortcut("Mod+K")}) and top-bar actions, ${isApplePlatform() ? "holding Option or with" : "with"} Show commands`; },
    switch: { kind: "core", key: "labs.copycall" },
    place: "commands",
  },
  {
    id: "hyper",
    name: "A spare key for shortcuts",
    get sentence() { return `A layer of Hyper shortcuts (${hyperKeys(osOf(platformKind()))} held together, or Caps Lock), and a map of the window that lights every Hyper shortcut while you hold it.`; },
    where: "Settings › Shortcuts",
    switch: { kind: "core", key: "labs.hyper" },
    place: "commands",
  },
  {
    id: "cairn",
    name: "A note when you leave a pane",
    sentence: "When you leave a pane, Mini drafts a two line note of where you were and what you were about to do. It stays on this computer, and reopening it puts you back.",
    where: "Command bar: \"Pane notes\", and Settings › Hand-off",
    switch: { kind: "core", key: "labs.cairn" },
    place: "history",
  },
  {
    id: "journal",
    name: "A diary of your day",
    sentence: "Mini drafts a short diary of your day from rooms, titles and times, on this device only. Each line can put that moment back, and drafts are deleted at midnight unless you keep them.",
    where: "Sidebar menu: Journal layout",
    switch: { kind: "core", key: "labs.journal" },
    place: "sidebar",
  },
  {
    id: "receipt",
    name: "What Mini keeps on this device",
    sentence: "A plain receipt of what Mini keeps on this device today, each line with how many, where, for how long and a Forget button.",
    where: "Settings › Privacy and data, and the command bar: \"See what Mini keeps on this device\"",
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
    where: "An empty pane, and the command bar: \"Get panes ready for\"",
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
    where: "Command bar: \"Rewind the desk\", and the desk history at the foot of the sidebar",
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
    sentence: "Press a figure in a helper's answer to see the line it was read from, or that the helper read it nowhere. When it suggests steps, leave some out and send the rest to the chat as your message.",
    where: "Agent: a helper opened in the Agents list, and the row of helpers over the message box",
    switch: { kind: "app", app: AGENT_APP, key: "labsHelperStory" },
  },
  // Not from the hub's ranking: a design canvas's gesture (a comment pinned on an element goes straight to the agent).
  {
    id: "annotate",
    name: "Comments to the Agent",
    sentence: "Send one comment now, queue several, or add them to the Agent's chat. A picture of that part of the board goes with it, and the answer comes back to the shape. Queued comments and answers stay on this device.",
    where: "Canvas toolbar: \"Comment for the Agent\"",
    switch: { kind: "app", app: CANVAS_APP, key: "labsAnnotate" },
  },
  // Not from the hub's ranking: a design post's before-and-after line that sweeps a redesign in (state/themeWipe.ts).
  {
    id: "wipe",
    name: "New themes sweep across",
    sentence: "A line sweeps across the window and brings in the new theme. Hold both Shift keys to go back to the theme you used before, and let go before the line lands to stay as you are.",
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
    sentence: "Ask about your notes, or say what to do with them. The words of the notes you picked, or up to 120 notes, go to the model you chose in Settings › Models. It never deletes, and each change is one Undo.",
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
  {
    id: "boardtime",
    name: "Time on the board",
    sentence: "Set time aside on your Schedule for a sticky note, a shape or a frame, and see under it when that is. From an event in Schedule, open a board for that meeting.",
    where: "Canvas, right-click a sticky note: Plan time; Schedule, in an event: Open its board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsBoardTime" },
  },
  {
    id: "boardthings",
    name: "Cards from your other apps",
    sentence: "Put a task, a note, an event or a file on a board as a card that shows how it is now and opens the real thing. On a board other people can open, only tasks from its own Board can be added.",
    where: "Canvas, the shapes menu or a right-click on the board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsThings" },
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
    sentence: "Fine particles move slowly behind setup, in the colours of the look you pick, and step away from your pointer. Each theme has its own background, and you can change it.",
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
    sentence: "Each part of the week has its own room, rooms at the top of the list, start page and Do Not Disturb. Mini changes on your schedule or when you say, tells you which is on and why, and offers Go back. Stays on this device.",
    where: "The season chip in the top bar, and Settings › General: \"Seasons\"",
    switch: { kind: "core", key: "labs.seasons" },
    place: "topbar",
  },
  // Hub: "One glance, four audiences" (command.html#glance) with "Glance-safe lock" (shell.html#glance-lock) as one of its surfaces.
  {
    id: "glance",
    name: "Hide details when others can see",
    sentence: "Say who may be looking: just you, someone beside you, sharing, or away. Mini sees by itself when it is locked, Presenting or unused, but not that another app shares your screen. Nothing leaves this device.",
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
    get sentence() { return `Roll the first word to Tabs, Notes, Files, Chats and more, and get what it finds as cards that name their app. Roll it to Themes to try each one on; ${keyWord("Enter")} keeps one.`; },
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
    sentence: "Select words on a PDF's page to keep them. Each passage stays lit on the page and gets a card for your own words. Map the cards in Canvas, search them across PDFs, or send them to Notes or the Agent. Kept on this device.",
    where: "Reader, the Excerpt button beside selected words, and More › Study this PDF",
    switch: { kind: "app", app: READER_APP, key: "labsStudy" },
  },
  // Study review (apps/reader/src/study/recall.ts): MarginNote's flashcards, done on the page. Needs Study.
  {
    id: "studyreview",
    name: "Study review",
    sentence: "Each passage is covered where you read it. Recall it from your own words, then say how well you did, which sets when it comes back. Needs Study to be on. Kept on this device.",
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
    id: "readaloud",
    name: "Read a PDF aloud",
    sentence: "Listen to a PDF from the page you are on, with the sentence being read marked, using only a voice on this computer.",
    where: "Reader, open a PDF, More › Read aloud",
    switch: { kind: "app", app: READER_APP, key: "labsReadAloud" },
  },
  {
    id: "formblanks",
    name: "Blanks in a form",
    sentence: "List the fields of a PDF form that are still empty, the required ones first, and go to each with one press.",
    where: "Reader, open a PDF form, More › Blanks in this form",
    switch: { kind: "app", app: READER_APP, key: "labsFormBlanks" },
  },
  {
    id: "chaptertime",
    name: "Time left in this chapter",
    sentence: "See how long the chapter you are reading still takes, and how long each chapter takes in Contents.",
    where: "Reader, the reading progress at the bottom right, and Contents",
    switch: { kind: "app", app: READER_APP, key: "labsChapterTime" },
  },
  {
    id: "pdfreviewmarks",
    name: "Review notes on the page",
    sentence: "With a review open, the passages people wrote about are underlined on the page, with a numbered marker in the margin. Press one to open the comment, or press a comment to see its place. You can also ask teammates to look at a review, and see who says it looks good or needs changes.",
    where: "Reader, with a review open: a marker in the margin, or a comment in the panel, and \"Ask teammates to look…\" at its top; what waits for you is on Reader's start screen in a project",
    switch: { kind: "app", app: READER_APP, key: "labsReviewMarks" },
  },
  {
    id: "teammarks",
    name: "Team highlights",
    sentence: "Share the passages you highlight in a PDF, and your notes, with teammates who have the same file. You see each other's on the page and in the reading view, and can reply.",
    where: "Reader, with a PDF open in a team workspace: More, \"Share highlights with …\"",
    switch: { kind: "app", app: READER_APP, key: "labsTeamMarks" },
  },
  {
    id: "phonepresent",
    name: "Present from your phone",
    sentence: "While you present a PDF, your paired phone turns the pages and shows your own notes for the one on screen. It can also turn the screen black.",
    where: "Reader, More › More… › Present, with a phone paired in Remote",
    switch: { kind: "app", app: READER_APP, key: "labsPhonePresent" },
  },
  {
    id: "passon",
    name: "Turn words into a task, event or card",
    sentence: "Select words in a PDF and add them to Board, Schedule or Flashcards. The page keeps a pen mark round them, and a note in the margin says where the task or event stands now.",
    where: "Reader, with a PDF of your workspace open: select some words",
    switch: { kind: "app", app: READER_APP, key: "labsPassOn" },
  },
  {
    id: "readto",
    name: "Read to here",
    sentence: "Pull a ribbon down to where you will stop in a long PDF, by chapters and minutes. Then start, or set a time aside for it on your Schedule. The ribbon shows what is left, and a line on the page marks your stop.",
    where: "Reader, with a PDF of five pages or more open: the ribbon at the top right, or More › Read to here…",
    switch: { kind: "app", app: READER_APP, key: "labsReadTo" },
  },
  {
    id: "papertag",
    name: "Put a PDF where it belongs",
    sentence: "When you open a bill, a receipt, a booking or a recipe as a PDF, a small tag hangs at the top of its first page. Press it to look over what it read, then add it to Bills, Spending, Belongings, Trips or Cookbook.",
    where: "Reader, open a bill, a receipt, a booking or a recipe: the tag at the top of page 1",
    switch: { kind: "app", app: READER_APP, key: "labsPaperTag" },
  },
  {
    id: "fillsign",
    name: "Fill in and sign",
    sentence: "Fill in a form or a contract on its own pages: type in its boxes or on its lines, tick, put today's date and your signature, then save a filled copy beside the original.",
    where: "Reader, with a PDF open: More, \"Fill in and sign\", or the line it shows on a form",
    switch: { kind: "app", app: READER_APP, key: "labsFillSign" },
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
    sentence: "Drag a pane from one room to another, with one Undo, or zoom into any room. Pages show as pictures taken when you zoom out, kept in memory only until Mini quits. Private panes are never pictured.",
    get where() { return `Command bar: "Zoom out to the desk", or ${isApplePlatform() ? "⌘⇧D (Ctrl+Shift+D)" : formatShortcut("Mod+Shift+D")}`; },
    switch: { kind: "core", key: "labs.zoomout" },
    place: "panes",
  },
  // Hub: "Ambient rim" (command.html#ambient). Per pane, in the shell's chrome around it, never over the page.
  {
    id: "rim",
    name: "Light on busy panes",
    sentence: "Orange means the pane is working, blue that it waits on you, green that it listens, each with its own small mark. The light goes out while you are Presenting, sharing or away, and keeps still with reduced motion.",
    where: "Pane headers, or the top bar when one view fills the window; the command bar: \"Light on busy panes\"",
    switch: { kind: "core", key: "labs.rim" },
    place: "panes",
  },
  // Browse hub: Typeset Reader (browse.html#typeset-reader), built on the Browser's Reader and its kept highlights.
  {
    id: "typeset",
    name: "Typeset Reader",
    sentence: "Reader puts footnotes in the margin beside their passage, next to your highlights and notes, which are kept on this device. Read it as one scroll or as numbered pages, two side by side in a wide pane.",
    where: "Browser, in Reader",
    switch: { kind: "app", app: BROWSER_APP, key: "labsTypeset" },
  },
  // Not from the hub's ranking: a post of a getting-started list whose steps play a clip of the step already done. Here Mini
  // rehearses each step on your own screen instead of in a clip (frame/Rehearse.tsx).
  {
    id: "rehearse",
    name: "Getting started list",
    sentence: "Point at a step and Mini plays it on your screen: a drawn hand goes to the real button and shows where the result will land. Nothing is changed. Steps tick themselves as you do them, and a company theme can choose them.",
    where: "Foot of the sidebar, or the command bar: \"Getting started\"",
    switch: { kind: "core", key: "labs.rehearse" },
    place: "start",
  },
  // Not from the hub's ranking: a motion post (a team card whose people unfold, slide in and roll the count). Both use the
  // kit's doorway.tsx on the shared springs; one switch per app, as each app reads its own.
  {
    id: "doorway",
    name: "People arriving and leaving",
    sentence: "Each person steps in or out with a ring in their colour. Someone whose connection dropped shows as coming back, and when you look again the board tells you what changed while you were away.",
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
  // Creative: Live sessions at the top of Mini (apps/creative/src/liveDoor.ts, docs/design/live-door.md).
  {
    id: "livedoor",
    name: "Live sessions at the top of Mini",
    sentence: "While Creative is open but out of sight, the sessions on now wait as one calm entry at the top of Mini, with Join to step straight in, or Back to a session you stepped out of. Sessions that start together arrive together, and one that ends says so for a moment before the entry goes.",
    where: "The top of Mini, while Creative is open in another pane or window",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveDoor" },
  },
  // Creative: Invite people (apps/creative/src/invite.ts).
  {
    id: "invite",
    name: "Invite people to a session",
    sentence: "The link names only the session and its workspace, and opens only for people already in that workspace. You can show the code large for a room. With Knock first, people who arrive later wait until you let them in.",
    where: "Creative, the Invite button at the top of a shared session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsInvite" },
  },
  // Creative: Faces (apps/creative/src/faces.ts), from the "Apps made together" prototype's tonal avatars.
  {
    id: "faces",
    name: "Faces in Creative",
    sentence: "Everyone in a Creative session wears a pebble in their own colour, each colour with a shape of its own. A newcomer drops into the people row with a ripple and a short \"Ben is here\" tag, someone who leaves rolls away, and the cards each person wrote carry their colour. Someone who steps away settles quietly with a small moon, and hops back up with \"Ben is back\" when they return. Rest the pointer on a pebble to see who it is and what they are looking at.",
    where: "Creative, the people at the top of a session, the People list and the cards",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsFaces" },
  },
  // Creative: Team space (apps/creative/src/TeamSpace.tsx).
  {
    id: "teamspace",
    name: "Team space",
    sentence: "A Team button in Creative opens your team's own page: the sessions going right now and who is adding to them, what is coming up, what the team made lately, who has been around, and a four-week pulse of how lively the team has been. Reading it never shows you inside a session.",
    where: "Creative, the Team button at the top of the sessions list, in a workspace or project you share",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTeamSpace" },
  },
  // The five design revamps of Vinny's "Apps made together" prototype (midnight studio, gazette, sticker board, bubble float,
  // ascii aurora), taken further: a look is the room's mood, picked by whoever runs it and seen by everyone, made of Mini's tokens.
  {
    id: "sessionlooks",
    name: "Session looks",
    sentence: "Whoever runs a Creative session can give it a look for everyone: Night studio, Newspaper, Sticker board, Bubbles or Aurora. The new look sweeps across the board from where it was picked and says its name for a moment. Each look works in light and dark, and More contrast keeps the plain look.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLooks" },
  },
  // Creative: Light up (apps/creative/src/lightUp.ts).
  {
    id: "lightup",
    name: "Cards light up with votes",
    sentence: "The card with the most votes is brightest, with the faces of the people who voted on its edge. Dim cards without votes, in the session's More menu, changes your own screen only.",
    where: "Creative, the cards of a session and its More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLightUp" },
  },
  // Creative: Draw together (apps/creative/src/ink.ts), sketching from Vinny's "Apps made together" prototype taken onto the
  // cards: strokes travel live to everyone as they are drawn, and a sketch can become a card in one move.
  {
    id: "draw",
    name: "Draw together",
    sentence: "Draw on any Creative card with a pen that feels like one, or sketch a new card straight into a lane. In a live session everyone watches the strokes arrive as you draw, with a small dot and your name at the tip of the pen, and a faint card fills in where someone is sketching.",
    where: "Creative, a card's menu (Draw on this card) and Sketch beside a lane's add field",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsDraw" },
  },
  // Creative: Catch me up (apps/creative/src/catchMeUp.ts), from the "catch up" on the home of Vinny's "Apps made
  // together" prototype. Worked out on this device; nothing is sent.
  {
    id: "catchmeup",
    name: "Catch me up",
    sentence: "It says who started, what was added and decided, and where everyone is now, also after you look away for a few minutes. Replay plays the missed minutes again. Worked out on this device; nobody else sees you were away.",
    where: "Creative, the top of a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCatchMeUp" },
  },
  // Creative: Undo together (apps/creative/src/history.ts): Undo takes back only your own step and keeps what others did
  // after you; removed cards wait on a shelf in the session's own room for anyone to put back.
  {
    id: "undotogether",
    name: "Undo together",
    get sentence() { return `In a Creative session, ${formatShortcut("Mod+Z")} takes back only your own last change, and anything someone changed after you stays. Changes, in the session's More menu, lists what everyone did while you were there and lets anyone put back a card that was removed.`; },
    where: "Creative, the More menu of a session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsUndoTogether" },
  },
  // Creative: Catch up on a session (apps/creative/src/catchUp.ts); when you were last here is kept on this device only.
  {
    id: "catchup",
    name: "Catch up on a session",
    sentence: "Opening a Creative session you have been in before says in one line what other people added since you were last here, and from whom, marks those cards, and walks you through them one at a time with Show me.",
    where: "Creative, the top of a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCatchUp" },
  },
  // Creative: What's happening (apps/creative/src/activity.ts, ActivityLine.tsx), from Vinny's "Apps made together" prototype.
  // Who is writing where rides on the session's own presence; nothing new is stored.
  {
    id: "activity",
    name: "What's happening in a session",
    sentence: "A calm line at the top of a Creative session says the newest thing someone else did there and counts a burst up in place; press it for the last few happenings. Kenji is writing shows under a lane while someone types in it, and coming back after a while says what happened meanwhile. On Creative's list, Live now shows who is in a session right now and what they are doing, with Hop in.",
    where: "Creative, the top of a session, under its lanes, and Live now on the list",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsActivity" },
  },
  // Creative: How it went, for the host (apps/creative/src/hostNotes.ts), from the team pulse in Vinny's "Apps made together"
  // prototype, turned into the host's quiet reading after a session. Worked out and kept on the host's device only.
  {
    id: "hostnotes",
    name: "How it went, for the host",
    sentence: "Once a live Creative session ends, whoever hosted it can open a few notes from the recap: who took part, how evenly the cards came from the people here, which ideas drew the most people in, how the time flowed, and one or two things to try next time. Nobody is ranked or named as quiet, and hidden votes stay hidden.",
    where: "Creative, the recap of a session you hosted, once it has ended",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHostNotes" },
  },
  // "Apps made together" (Vinny's live-building prototype): comment pins on the board, taken further for Creative: pins on a
  // card follow it, close pins gather into one bubble, replies wiggle a pin, and resolving lets it go (pins.ts in Creative).
  {
    id: "pins",
    name: "Comment pins",
    sentence: "Pin it on a card or a spot in a lane, and everyone in the session sees it. Reply, mention someone with @, and resolve it when it is done. The Comment button lists them all.",
    where: "Creative, on a session's board (press C or Comment)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPins" },
  },
  // Creative: Card reactions (reactions.ts in the Creative app), from a marked.dev reference of reaction pills.
  {
    id: "reactions",
    name: "Card reactions",
    sentence: "There are five reactions, counted under the card, and everyone can see who gave them. While votes are hidden, you see only your own reactions.",
    where: "Creative, under each card's text",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsReactions" },
  },
  // "Apps made together" (Vinny's live-building prototype) has live rooms you hop into; Creative tells the people who care,
  // wherever they are in Mini, the moment one starts: a bell per session, Do Not Disturb kept, one tap to hop in.
  {
    id: "livenotify",
    name: "Tell me when it's live",
    sentence: "Ring the bell on a Creative session and Mini tells you, once and calmly, when someone starts it: a small note while you're in Creative, or a toast wherever else you are, with Hop in. Do Not Disturb holds it back, and you hear afterwards only about sessions still going.",
    where: "Creative, the bell on a session in the list",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveNotify" },
  },
  // Creative: Everyone's pointers (pointers.ts in the Creative app), from the live cursors of the "Apps made together"
  // prototype, placed by card so a pointer means the same card on every screen, and calm in a crowd.
  {
    id: "pointers",
    name: "Everyone's pointers",
    sentence: "In a Creative session you see where everyone else is on the board: each person's pointer with their name, landing on the same card on every screen. Press P, or use a card's menu, to point at a card for everyone. Press someone's name, or Shift+P, to follow their view until you move the board yourself.",
    where: "Creative, over a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPointers" },
  },
  // Creative: Card stacks (stacks.ts in the Creative app), from Dribbble shots of affinity mapping, where like notes pile up
  // into themes.
  {
    id: "stacks",
    name: "Card stacks",
    sentence: "Similar Creative cards can sit in a pile under one card, so a crowded lane reads as a few themes. Drag a card onto another, or use Stack onto in its menu; the top card counts what is under it and opens to show the pile.",
    where: "Creative, on each lane's cards",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsStacks" },
  },  // Creative: Sound for live moments (apps/creative/src/sound.ts): tones made on the spot, tuned to the session's kind, each
  // person with a two-note motif from their presence colour; calmer, not louder, as the room fills.
  {
    id: "creativesound",
    name: "Sound for live moments",
    sentence: "Creative plays small, soft sounds for what other people do in a live session: someone joining is heard as two notes of their own, cards land from the side of their lane, and votes shown, the start and the end each have a moment. Every sound is in the session's own key, and a busy room gets quieter, not louder. Loudness is in Creative's settings, and More › Play sounds in a session is the same switch.",
    where: "Creative, in a session (Quiet, Medium or Loud in Creative's settings)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsSound" },
  },
  // Creative: Your Creative profile (profile.ts in the Creative app), from the "Apps made together" prototype's profile page:
  // the sessions a person was in, what they made there, who they made it with, and remixes.
  {
    id: "creativeprofile",
    name: "Your Creative profile",
    sentence: "The avatar on Creative's list opens your profile: a sky with a star for each session you were in, what you made there, the people you made things with and the remixes of your work. Press someone you made things with to open theirs.",
    where: "Creative, the avatar on the list of sessions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsProfile" },
  },
  // Creative: Stickers and stamps (stickers.ts in the Creative app), from the "Apps made together" prototype's playful room,
  // taken further: original Mini stickers and ink stamps that stay on a card, put on with a stamp motion everyone sees.
  {
    id: "stickers",
    name: "Stickers and stamps",
    sentence: "Put a sticker on a Creative card, a star, a heart or a question, or stamp it Ship it or Later. Stickers stay on the card for everyone and land with a little thump; pick up the sticker sheet to stamp card after card.",
    where: "Creative, in each card's menu and the session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsStickers" },
  },
  // Creative: Session marks (marks.ts in the Creative app), from vibrant.design's "ASCII Glow Focus Cards", whose generated
  // glyph art glows on each card.
  {
    id: "marks",
    name: "Session marks",
    sentence: "Each session has a small pattern in its own colour, and one part of it lights up for each card. An empty session is an outline, a busy one glows, a live one twinkles and one still to come is faint.",
    where: "Creative, on the list of sessions and beside a session's title",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsMarks" },
  },
  // The "Apps made together" prototype's "what we leave with", taken past a list: any card becomes an action item with
  // who and by when, stamped on the card for everyone, and goes to the Board as a task that says where it came from.
  {
    id: "actionitems",
    name: "Action items to Tasks",
    sentence: "Any card in a Creative session can become an action item: who does it and by when, guessed from its words and set with a press. It shows as a small stamp on the card for everyone, and Send to Tasks puts the items on your Board, each saying which session it came from.",
    where: "Creative, a card's menu and the action items line in a session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsActionItems" },
  },
  // "Apps made together" (Vinny's live-building prototype) assumes everyone stays connected; a live session has to hold
  // up when someone's link drops. The room already keeps offline changes; this is how it feels: what is waiting and that
  // it is safe, each change ticking in when the link is back, and both versions shown when two people changed one card.
  {
    id: "steady",
    name: "Calm when the connection drops",
    sentence: "When your link to a live Creative session drops, a small pill says how many of your changes are kept on this device, and cards waiting to send have a dashed edge. Coming back, each one ticks in, cards others added glow once, and if someone changed the same card, both versions show side by side so you choose one.",
    where: "Creative, at the top of a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsSteady" },
  },
  // Creative: Present a board (present.ts in the Creative app). The host walks the room through the board one stop at a
  // time; everyone's view goes with them, and the room reacts while it plays.
  {
    id: "present",
    name: "Present a board",
    sentence: "Whoever runs a live Creative session can walk the room through the board one stop at a time: a card, a stack or a lane flies out of its place into the middle of everyone's window, and the next one slides in as they move on. People react as it plays, can step out to explore on their own and rejoin, and the show ends on the stops the room reacted to most.",
    where: "Creative, in a live session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPresent" },
  },
  // vibrant.design's "Letterfield Lamp-Lit Writing" (Anirudh Pareek), taken further for a group: a timed round of quiet writing
  // in which other people's cards wait face down and turn over together at the end.
  {
    id: "round",
    name: "Writing round",
    sentence: "Whoever runs the session starts it for everyone. Other people's new cards wait face down in their lane and turn over when the time is up. This is a courtesy, not a lock: anyone with this switch off still sees the cards.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsRound" },
  },
  // Vinny's own "Apps made together" prototype (a warm greeting, who is building now, live rooms to hop into), taken into
  // Creative's Home: a greeting that follows the hour, the sessions on now as tiles, and templates whose cards fan out.
  {
    id: "welcome",
    name: "Welcome home",
    sentence: "Creative's Home greets you for the time of day and says in one sentence what is going on. Sessions on now, just started or with people inside become tiles to hop into, sessions starting soon get a ring that fills as they near, and a deck of templates fans out the cards each one starts with, ready to open in one press.",
    where: "Creative, on the Home screen",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsWelcome" },
  },
  // Not from a reference on its own: the first minute of the "Apps made together" live rooms, taken into Creative as quick
  // games that run live for everyone and leave their result on the board as a card.
  {
    id: "warmups",
    name: "Warm-ups",
    sentence: "Whoever runs a Creative session can start a quick game for everyone: This or that, Quick poll, One word, a timed Idea sprint or Pass the pen. A prompt for the session is dealt and ready, everyone answers live above the board, and the result goes on the board as a card.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsWarmups" },
  },
  // Writing round taken further (Creative stream "private drafting, then reveal"): who is writing where, "I'm done", a
  // shared count before the cards turn over, and the cards written apart that turned out to say the same thing.
  {
    id: "reveal",
    name: "Reveal together",
    sentence: "During a writing round in Creative, everyone sees who is writing, in which lane, and who is done, but never a word. Anyone can say they are done, and when everyone is the round ends itself. Every ending counts down on every screen at once, and cards from different people that say the same thing light up together.",
    where: "Creative, during a writing round (needs Writing round on too)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsReveal" },
  },
  // "Apps made together" (Vinny's live-building prototype): waves, reactions that fly up, a room that feels alive, taken
  // further for Creative: reactions from where each person is, combos, a chorus when the room agrees, and waves back.
  {
    id: "play",
    name: "Playful sessions",
    sentence: "Everyone in the session sees your reactions rise from the card you are on, and any short line you say there. You can wave at the room, and the board celebrates when everyone has added a card or voted.",
    where: "Creative, in a live session (More › Wave at everyone, Say something, Play sounds)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPlay" },
  },
  // "Apps made together" again: a room that marks the moments it gets to. Taken further for Creative: a few days in the year
  // that belong to everyone, where the decoration is the people in the room (a bulb each), and moments the board did not
  // mark before, all on Playful sessions' one moment line rather than a second one (occasions.ts).
  {
    id: "occasions",
    name: "Lights on special days",
    sentence: "At the end of the year, the new year, the longest night and day, and the start of spring and autumn, a string of lights hangs over a Creative board, one for each person there. The board also marks a few shared moments.",
    where: "Creative, at the top of a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsOccasions" },
  },
  // Vinny's "Apps made together" prototype catches people up on what shipped while they were away. Taken further for
  // Creative: a session that runs over days for people in different time zones, moving through its parts on a clock of its
  // own, with everyone who has been here riding a day arc at their own hour, and a note left for whoever comes next
  // (overDays.ts, OverDaysStrip.tsx).
  {
    id: "overdays",
    name: "Sessions over days",
    sentence: "Run a Creative session over a day, three days or a week, for people in different time zones. It moves through its parts on its own clock, shows everyone who has been here at their hour of the day, and lets you leave a note for whoever comes next. Coming back, you see who came by and what opened. Everyone in the session sees when you were last there and how far your clock is from theirs.",
    where: "Creative, in a session's More menu (Run over days)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsOverDays" },
  },
  // The helper beside the builders in Vinny's "Apps made together" prototype, taken into a Creative session as a bot the
  // group invites: it works on each device from the cards alone, with no model and no new permission (helper.ts).
  {
    id: "helper",
    name: "Session helper",
    sentence: "It can group cards that say the same thing, sum up the session, question a card or offer a prompt when the room goes quiet. It is marked as a bot, uses no model and sends nothing: it works from the cards on your device.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHelper" },
  },
  // Vinny's "Apps made together" prototype, taken further: a hosted session laid out as a path of steps, each as long as
  // its minutes and calling a lane of the board, moved on with one button that names the next step.
  {
    id: "hostplan",
    name: "Session plan",
    sentence: "Whoever runs a live Creative session can lay it out in a few steps. Everyone sees them as a path under the live bar that fills as each step's time goes, the lane a step calls is lit, and one button moves the room on to the next step.",
    where: "Creative, under the live bar of a running session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHostPlan" },
  },
  // From Vinny's "Apps made together" prototype (a host builds live while the others watch): the room's boards follow the
  // card the host is on, as a ring in the host's colour, and one press brings everyone to a card. Never a lock.
  {
    id: "followhost",
    name: "Follow the host",
    sentence: "Whoever runs a live Creative session can have everyone's board follow the card they are on, shown as a ring in their colour that glides from card to card, and can bring everyone to one card with a press. Anyone can step away to look around on their own and follow again.",
    where: "Creative, under the live bar of a running session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsFollowHost" },
  },
  // Give the floor: the host hands the floor to one person (raised hands first); everyone sees whose turn it is and for how
  // long, and the room can rest its reactions while they speak, then cheer them together when they pass it back.
  {
    id: "givefloor",
    name: "Give the floor",
    sentence: "Whoever runs a live Creative session can hand the floor to one person, raised hands first, and everyone sees a banner in that person's colour with how long they have had it. With the room quiet, floating reactions rest while they speak and rise together for them when they pass the floor back.",
    where: "Creative, under the live bar of a running session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsGiveFloor" },
  },
  // "Apps made together" (Vinny's live-building prototype) asks for honest ideas from everyone in the room. Mini's take:
  // whoever runs a Creative session can take names off new cards entirely, so nobody, not even the host, can see who
  // wrote one, and live presence stops showing which card each person is on (namesOff.ts).
  {
    id: "namesoff",
    name: "Names off",
    sentence: "Whoever runs a Creative session can turn names off, so new cards go in without a name and people can say what they really think. A pill in the header shows it is on, and nobody can see who wrote an anonymous card, the host included; only its writer can put their name on it later.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsNamesOff" },
  },
  // The ready-to-remix spirit of Vinny's "Apps made together" prototype, taken to how a session is run: a gallery of
  // sessions drawn as the board they become, steps that refit to the time there is, and one step line over the board.
  {
    id: "templates",
    name: "Session templates",
    sentence: "Start a Creative session from a template, such as a retro, a design crit or a hack day. Each one is drawn as the board it becomes and plays through its steps as you point at it. It opens with cards in their lanes, a warm-up and its steps, refitted to the time you have, and one line over the board shows the step on now and the time left. A session that went well can be saved as a template for everyone in the workspace.",
    where: "Creative, the Templates button on the list of sessions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTemplates" },
  },
  // Narrow windows and touch: HTML drag and drop does nothing under a finger, so on a touch screen Creative's cards could
  // not be moved at all. Holding one now lifts it into a ghost that follows the finger (holdMove.ts, HoldMove.tsx).
  {
    id: "holdmove",
    name: "Move cards by holding them",
    sentence: "Rest a finger on a card until it lifts, then drop it in another lane, or on a card to stack them when Card stacks is on. With one lane showing, hold it over another lane's name to open that lane.",
    where: "Creative, holding a card in a session on a touch screen",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHoldMove" },
  },
  // "Apps made together" (Vinny's live-building prototype): its publish flow turned into a launch card for a finished
  // session, drawn from the board itself and crediting everyone from what they did, on a Launches shelf of the workspace.
  {
    id: "launchcard",
    name: "Launch cards",
    sentence: "Turn a Creative session into a card that credits everyone who took part, worked out from who wrote, voted and reacted. The card's picture is the session drawn small, with its top pick as a sticker. Post it to the Launches shelf on Creative's Home, where everyone in the workspace sees it; nothing leaves Mini.",
    where: "Creative, in a session's recap (Make a launch card) and on Home",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLaunchCard" },
  },
  // Narrow windows and touch, part two: with one lane at a time the other lanes are out of sight, and so is what happens
  // in them. Their tabs say it instead (laneLife.ts, LaneLifeWatch.tsx).
  {
    id: "lanelife",
    name: "Who is on each lane",
    sentence: "Each hidden lane's tab shows the faces of people on a card there, and how many cards others added since you last opened it, like +2. Opening the lane clears the count.",
    where: "Creative, the lane tabs of a session in a narrow window",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLaneLife" },
  },
  {
    id: "thumbreach",
    name: "Buttons at the bottom on a phone",
    sentence: "When one lane shows at a time, a small bar at the bottom has the lane before and after, Add a card and, once the live session has started, Raise hand.",
    where: "Creative, the foot of a session in a narrow window",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsThumbReach" },
  },
  // Vinny's "Apps made together" prototype (build-alongs with a host, RSVPs, people hopping into a room), taken to the moment
  // before a live Creative session starts: a round table of who is here and who is on the way, a countdown, waves, and a
  // start that gathers everyone into the board.
  {
    id: "lobby",
    name: "Waiting room for live sessions",
    sentence: "A live Creative session opens on a waiting room until someone starts it: the people here sit round a table, the host is marked, and the people invited wait on an outer ring until they come in. A countdown runs to the start; you can wave at someone or say you're ready. Joining late, one line says who started it.",
    where: "Creative, a live session before it starts (Join in Mini from Schedule)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLobby" },
  },
  // One feel for everything that moves in a Creative session: each moment a live room has (something lands, makes room,
  // goes, is picked up or put down, asks for a look, or the room cheers) gets one curve sampled from a real spring, the same
  // springs the kit animates with in code (apps/creative/src/motion.ts, motion.css).
  {
    id: "crmotion",
    name: "Lively motion in Creative",
    sentence: "Everything that moves in a Creative session moves with one feel. New cards, pins and faces land with a soft bounce, a card you put down settles like paper on a table, a nudge wiggles, and the room's celebrations spring up. Each movement follows a real spring, so the same moment always moves the same way. Reduced motion turns it all into gentle fades.",
    where: "Creative, everywhere in a session",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsMotion" },
  },
  // "Apps made together" (Vinny's live-building prototype), taken further: the group votes on what to build, one person steers
  // at a time, one person's Builder builds it live for everyone (planned steps, the part being changed, the screen growing)
  // over the work.together link (docs/design/creative-build-together.md).
  {
    id: "together",
    name: "Build an app together",
    sentence: "The person steering sends a card or their own words, then the turn passes on. Nothing builds until the person whose Builder it is presses Build it. Builder's own Build together from Creative switch must be on.",
    where: "Creative build sessions, above the lanes (More › Build an app together)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTogether" },
    alsoNeeds: "togetherbuilder",
  },
  // Sorting cards into groups together, from Vinny's "Apps made together" prototype (people's work shown as it happens:
  // "Kenji is wiring the RSVP table"). Brings Card stacks with it.
  {
    id: "sorttogether",
    name: "Sort together",
    sentence: "In a Creative session you see other people's hands as they sort: a card someone is dragging glides across the board in their colour with their name, its place stays outlined, and the card it is about to stack with is ringed. Find groups, in the session's More menu, offers the groups the board sees, named, and gathers each into a stack with one press. Card stacks come with it.",
    where: "Creative, on a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsSortTogether" },
  },
  // Creative: Wrap-up when a session ends (apps/creative/src/wrapUp.ts and WrapUpDialog.tsx).
  {
    id: "wrapupcreative",
    name: "Wrap-up when a session ends",
    sentence: "When a live Creative session ends, everyone still in it sees the top three cards revealed one after another, a credit for each person and what they brought, what happens next ready to send to Builder or Canvas or copy as a checklist, and the board filling up again over time, to play or scrub through.",
    where: "Creative, when a live session ends, and Wrap-up in the session's recap",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsWrapUp" },
  },
  // The "Apps made together" prototype's kudos wall, taken further: a thank-you with a reason lands for everyone in the room
  // and stays on a wall that outlives the session.
  {
    id: "kudos",
    name: "Kudos",
    sentence: "Thank someone in a Creative session for an idea, a question or a save, from their card or the kudos chip. It lands for everyone in the room with a small warm moment, and each thank-you stays on a kudos wall after the session ends.",
    where: "Creative, the kudos chip in a session's header and a card's menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsKudos" },
  },
  // The sticker-board revamp of Vinny's "Apps made together" prototype, taken further: a card is picked up, swings on the
  // pointer, and is pressed down where it lands, on springs (apps/creative/src/tactile.ts).
  {
    id: "tactile",
    name: "Cards you can pick up",
    sentence: "Creative's cards rest at a slight tilt like stickers on a board. Picking one up lifts it with a soft shadow and lets it swing with your hand; letting go flies it to where it lands and presses it down, and new cards stick on with a little bounce.",
    where: "Creative, the cards on a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTactile" },
  },
  // Vinny's "Apps made together" prototype, where a build-along is a session someone hosts and others join. Inside it is
  // Mini's own: a trail of steps with everyone's place on it, private tries shown when ready, and catching up in one press.
  {
    id: "buildalong",
    name: "Build-alongs",
    sentence: "Whoever runs a Creative session can lead the room through building something, one step at a time. Everyone ticks steps off at their own pace, sees where the room is on a trail of steps, writes their try privately and shows it when ready, and can catch up with the host in one press.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsBuildAlong" },
  },
  // "Apps made together" (Vinny's live-building prototype) shows the whole build at once with everyone on it; taken into
  // Creative as a board that zooms and pans as one plane, with a map of where people are and where things are happening.
  {
    id: "boardmap",
    name: "Zoom and board map",
    sentence: "A Creative session's board zooms and pans as one plane: pinch or drag to move around, and see the whole board at once. A small map shows where everyone is looking and glows where cards were just added or voted on; press a face to fly to that person's card, or Busiest to fly to where most is happening.",
    where: "Creative, a session's board (the zoom pill at the bottom left)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsBoardMap" },
  },
  // Pictures, links and files on the board: a board you can throw things at. Pictures are made small on the device (which drops
  // where and when they were taken), links are never fetched, and a file shares only its name, kind, size and first lines.
  {
    id: "mediacards",
    name: "Pictures, links and files on the board",
    sentence: "Paste or drop a picture, a link or a file onto a Creative session and it becomes a card everyone sees live. A picture is made small on your device first and develops on the card like an instant photo; a link shows its site and is never fetched; a file shows its name, kind and size.",
    where: "Creative, a session's board",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsMediaCards" },
  },
  // The "Apps made together" prototype's remixes, taken into Creative: a remix is an invitation that keeps credit to the people
  // who wrote the cards, and the family tree shows how a session travelled.
  {
    id: "remix",
    name: "Remix a session",
    sentence: "Take any Creative session into a new one of your own: pick which cards come along and what it becomes. Every card keeps who wrote it, the new session says where it came from, and a family tree shows every remix back to the first.",
    where: "Creative, under a session's title",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsRemix" },
  },
  // Open asks: a person posts what they need help with on Creative's home, others hop in, and the asker turns the ask into
  // a live session of the right kind with the people who answered.
  {
    id: "asks",
    name: "Open asks",
    sentence: "Say what you need help with on Creative's home, and others press to hop in. Once enough people are in, start a session of the right kind with the ask as its first question, and everyone who hopped in can join with one press.",
    where: "Creative, above the sessions on its home",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsAsks" },
  },
  // A voice huddle on the board, from Vinny's "Apps made together" prototype (people building while they talk): who is in,
  // who is talking and which card they mean, ringed on every screen, and what they said as short clips (huddle.ts).
  {
    id: "huddle",
    name: "Huddle",
    sentence: "Join a small huddle in a live Creative session to talk while you work. Hold Talk or the Space bar and your face lifts and ripples, everyone sees you're talking, and the card you're on is ringed in your colour on every screen. Let go and everyone else in the huddle hears what you said. Creative uses the microphone only while you hold Talk, once you allow it in the Library. Mute keeps you in with Talk locked.",
    where: "Creative, in a live session (More › Join the huddle)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHuddle" },
  },
  // Breakout groups from Vinny's "Apps made together" prototype: a host splits a session into small tables, each with its
  // own colour, patch of the board and timer, then brings everyone back with each table's cards landing in turn (breakout.ts).
  {
    id: "breakout",
    name: "Breakout groups",
    sentence: "Split a Creative session into small tables for a few minutes. People are dealt to tables with a shuffle, each table works on its own patch of the board against one timer, and the host can float between them, add time or send a note to every table. When everyone comes back, each table's cards land on the shared board in turn, still wearing their table's colour.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsBreakout" },
  },
  // From vibrant.design's "Earth Deep-Time Scroll Timeline" by manu (ideas only): a session's own rhythm as a line of ticks
  // that puts the board back as it was at any moment. Creative's own switch (rewind.ts).
  {
    id: "rewind",
    name: "Rewind a session",
    sentence: "Look back through a Creative session on a line of ticks, each as tall as the writing then. Your board goes back to that moment, read only and for you alone, and Play walks the whole session again in a few seconds.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsRewind" },
  },
  // From vibrant.design's "Sardine Tin Mini-Projects" by Anni Wang (ideas only): a session's parking lot, cards set aside
  // as numbered tickets that come back when their time comes. Creative's own switch (park.ts).
  {
    id: "park",
    name: "Parking lot",
    sentence: "Park a Creative card for later instead of deleting it. It waits as a numbered ticket under the lanes, votes and all, until you bring it back, and Surprise me brings one back at random.",
    where: "Creative, in a card's menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsPark" },
  },
  // From vibrant.design's "Hold to Delete Confirmation" by aadi (ideas only): a hold button cut into segments, turned
  // into a group's agreement, one segment per person here. Creative's own switch (agree.ts).
  {
    id: "agree",
    name: "Agree together",
    sentence: "Put one Creative card on the table and let everyone here hold a button to agree, one segment each, so the room sees who is still to say. Decide moves it to Decided with the names of those who agreed.",
    where: "Creative, in a card's menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsAgree" },
  },
  // From vibrant.design's "Skeuomorphic Swipe Action Buttons" by Adi. (ideas only): a coin slid into a slot to pay,
  // turned into votes as coins a person spends, up to three on one card. Creative's own switch (coins.ts).
  {
    id: "coins",
    name: "Several votes on a card",
    sentence: "In a Creative session with a vote limit, put up to three of your votes on one card, so the board shows how strongly people feel as well as how many. Your votes show as coins.",
    where: "Creative, beside a card's vote",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCoins" },
  },
  // Moderation for a live Creative session (stream 48 of Vinny's "Apps made together" work): calm tools a host keeps out
  // of sight until something goes wrong. Each one is a courtesy every Creative screen honours (calm.ts), not a permission.
  {
    id: "calmroom",
    name: "Keep the room calm",
    sentence: "When a live Creative session gets out of hand, the host can pause the board or lock one lane while votes still count, pause one person's reactions, ask someone to step out, keep the session to the people already here, and hide a card from everyone. One press undoes each, and nobody is told who it was.",
    where: "Creative, in a session's More menu (host only)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCalmRoom" },
  },
  // Not from the hub's ranking: ways for a group to decide in Creative that are not voting (pros and cons on a balance, a
  // live impact and effort square, a decided moment with a record). One switch in Creative's own settings.
  {
    id: "decide",
    name: "Weigh up a choice",
    sentence: "Put a question to two to six cards in a Creative session and decide together without voting. Give reasons for and against each choice and watch its balance tip, drag each choice onto an impact and effort square with everyone at once, then decide: the session keeps a record of what was chosen and why.",
    where: "Creative, in a session's More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsDecide" },
  },
  // An idea map made together: links drawn between cards that follow them as they move (the live board in Vinny's "Apps
  // made together" prototype, taken from building into thinking). Links are their own relation, beside stacks.
  {
    id: "cardlinks",
    name: "Idea maps",
    sentence: "Draw links between cards in a Creative session to show how the ideas hang together. Pull a thread from one card onto another, name the link in one press, and watch the lines follow the cards as they move. A link someone else makes draws itself on in their colour.",
    where: "Creative, on a session's cards (or Connect to… in a card's menu)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLinks" },
  },
  // Tips while you learn Creative (apps/creative/src/tips.ts, SessionTips.tsx): short, one-at-a-time tips beside the real control,
  // each shown once and gone when you do the thing. Not a tour; Don't show tips stops them all.
  {
    id: "tipscreative",
    name: "Tips while you learn Creative",
    sentence: "The first time you can add a card, move one, vote, react in a live session, put a card on everyone's screen or pile similar cards, a short tip appears beside that control with a small moving picture of the move. It goes as soon as you do it and is shown once. Don't show tips turns them all off.",
    where: "Creative, beside the control a tip is about",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsTips" },
  },
  // Game modes from Vinny's "Apps made together" prototype, taken into a Creative session: whole-session ways for a room to
  // decide together (an idea battle, a bracket and a hot seat) over the session's own cards (games.ts).
  {
    id: "games",
    name: "Game modes",
    sentence: "Whoever runs a Creative session can turn it into a game over its cards. In an idea battle two cards face off at a time and everyone picks one; in a bracket cards knock each other out until one is left; in the hot seat each card gets a minute while everyone builds on it. Picks are never votes.",
    where: "Creative, in a session's More menu (Play a game)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsGames" },
  },
  // Not from the hub's ranking: a browser's hovering "+ Add" pill whose new panes pour out of it (Dia's Splits). One menu
  // in the kit (pour.tsx), built on the shared springs; one switch per app, as each app reads its own.
  {
    id: "pour",
    name: "Quick Add on a board",
    sentence: "Move near the button to open it. Its sheet holds the shapes you add most, and a new one lands in the middle of the view. Drag shapes onto the button to keep them there for later.",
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
  // Mini's own ⌘K stays the shell's palette; a session gets its own bar on K that reaches what the session already does,
  // with the keys it teaches as it is used (commands.ts in Creative).
  {
    id: "creativecommands",
    name: "Session commands",
    sentence: "Press K in a Creative session to find any action, card or person by typing, or to write a card straight into a lane. 1 to 5 react and H raises your hand while the session runs, and each command shows its own key so the next time is one key away.",
    where: "Creative, in a session (press K, or More › Commands)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCommands" },
  },
  {
    id: "pourbuilder",
    name: "Quick Add in Builder",
    sentence: "Its sheet holds the blocks that fit what you are making, and a new one lands on the page. Drag blocks onto the button to keep them there for later.",
    where: "Builder, the top of the visual studio (or Alt+A)",
    switch: { kind: "app", app: BUILDER_APP, key: "labsPour" },
  },
  // Start hub: Fifteen seconds (start.html#fifteen), built on setup's Quick start, Rooms and Seasons.
  {
    id: "fifteen",
    name: "Set up from one sentence",
    sentence: "Say what you use Mini for, what the agent may do before asking, and when your day starts. Undo any choice before it is kept. The agent never gets more freedom than Mini's default, and nothing leaves this device.",
    where: "Setup's first screen: \"Or say it in one sentence\"",
    switch: { kind: "core", key: "labs.fifteen" },
    place: "start",
  },
  // Shell hub: Intent tiling (shell.html#intent-tiling). A small rule-based reader of your words, on this device.
  {
    id: "intenttile",
    name: "Arrange panes by describing",
    sentence: "Type \"compare these two flights\", see the reason for each choice, then press Arrange. One Undo puts it back. Simple rules on this device read your words and open views: no model, and nothing is sent, closed or run.",
    where: "Arrange in the top bar: \"Describe what you're about to do\"; the command bar: \"Arrange for\"",
    switch: { kind: "core", key: "labs.intenttile" },
    place: "panes",
  },
  // Portal hub: Policy you can read (portal.html#policy). Lives in the Portal app, so the switch is the Portal's own setting.
  {
    id: "policyread",
    name: "Policy you can read",
    sentence: "Each line says what a rule changes for you, where it comes from and who enforces it. Admins see the same lines change as they edit, marked where a draft is stricter or looser. It only reads: nothing is saved or sent.",
    where: "Portal › Home, and Portal › Policies for admins",
    switch: { kind: "app", app: PORTAL_APP, key: "labsPolicyRead" },
  },
  // Settings hub: Kind failures, the copy rules under Pre-mended (settings.html#kind). One catalogue of plain sentences
  // (pages/common/kindFailures.ts) for the shell's error toasts (`failToast` in store.ts) and its error cards (ErrorState).
  {
    id: "kind",
    name: "Errors with a fix you can press",
    sentence: "It says what happened, what is still safe and the one thing to do. The button does what Mini can do itself: try again, reload the window or open the right settings. The error code is under Details.",
    where: "Error notices and error cards across Mini",
    switch: { kind: "core", key: "labs.kind" },
    place: "notices",
  },
  // Browse hub: X-ray, first step. The engine counts the other origins a page's own requests reached, per document and in
  // memory only (CONTRACT origins); the Browser groups them by site in Site information.
  {
    id: "xray",
    name: "Other sites a page contacts",
    get sentence() { return `Site information counts the requests to each other site and what they fetched, and can outline what each one put on the page. Hold ${keyWord("Alt")} on a page to see the outlines. Only sites and counts are kept, in memory, until the page closes.`; },
    get where() { return `Browser, in Site information, or hold ${keyWord("Alt")} on a page`; },
    switch: { kind: "app", app: BROWSER_APP, key: "labsXray" },
  },
  // Frontier hub: Patch cables (frontier.html#patch-cables), the Wild form of Living seams. The shell carries what one pane
  // shows into another pane on this device while the person keeps a cable plugged in (state/cables.ts, cablesStore.ts).
  {
    id: "cables",
    name: "Connect two panes",
    sentence: "Drag a line from one pane to another. What you select, or Schedule's next event, then goes to Notes as a new line or to the Agent as a draft it never sends. Only you can connect panes, and nothing leaves this device.",
    where: "The dots and rings in a pane's header when two or more panes are open; the number on the line opens its list",
    switch: { kind: "core", key: "labs.cables" },
    place: "panes",
  },
  // Start hub: The next thing (start.html#mise, superseded there by Mise en place; built as its own lab). One suggestion on
  // the start page, the single next thing you are likely to want, computed on this device from what Mini already keeps.
  {
    id: "nextthing",
    name: "The next thing",
    sentence: "It may be a meeting about to start, a draft you left or the room you open at this hour, with a line saying why. It only opens and arranges; nothing is sent or run, and Not now is remembered on this device.",
    where: "An empty pane, and the command bar: \"The next thing\"",
    switch: { kind: "core", key: "labs.nextthing" },
    place: "history",
  },
  // Browse hub: Co-pilot terminal (browse.html#copilot-terminal). Lives in the Terminal app (copilot.ts), so the switch is
  // Terminal's own setting. Built locally: history and a small catalogue, no network, no model; it never runs anything.
  {
    id: "copilot",
    name: "Finish commands as you type",
    sentence: "Suggestions come from your own command history or a short built-in list, with a line saying what the command does. Right arrow fills it in. Nothing runs until you press Enter, and nothing leaves this computer.",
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
    sentence: "Tap a number to see where it comes from, or Show rows to see every row behind a sentence. Show sentences, numbers or both. It only reads and gives no advice, and is worked out on this computer.",
    where: "Capital, 7-day patterns",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsCapitalWords" },
  },
  // Lives in Capital (planDay.ts, PlanDayPanel.tsx). The Board is only read, and only once the panel is open.
  {
    id: "plandayhours",
    name: "Plan the day in one go",
    sentence: "Pick from your Board tasks, your backlog, yesterday or the same day last week. Capital gives each one an hour between 8 AM and 6 PM. Shift the hours, then plan them all with one press and one Undo.",
    where: "Capital, Today: Plan the day",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsPlanDayHours" },
  },
  // Lives in Capital (fillDay.ts, FillHours.tsx, useDayTook.ts). Schedule, Focus and the Board are only read, and only with the switch on.
  {
    id: "fillhours",
    name: "Fill in hours from your day",
    sentence: "A quiet line on Capital's Today says which hours are not here yet, from your meetings, Focus blocks and finished tasks. Tick, change or leave out, then add them with one press and one Undo. Private events come without their name and stay out unless you tick them. Nothing is added without your press.",
    where: "Capital, Today: Fill them in",
    switch: { kind: "app", app: CAPITAL_APP, key: "labsFillHours" },
  },
  // Apps hub: The day as a river (apps.html, "The day as a river"). Lives entirely in Schedule (river.ts, RiverView.tsx), so the
  // switch is Schedule's own setting. It reads only Schedule's events and the Team board tasks Schedule already shows, and a
  // planned block is an Only me event on this device: nobody is invited, told or emailed, and events with guests are never changed.
  {
    id: "river",
    name: "The day at a glance",
    sentence: "Schedule draws the day as one line of events, and free time between them says how long it is. Drop a Team board task into free time to plan it, with an Undo. That block stays on this device, and in a shared schedule only you see what it is.",
    where: "Schedule, the At a glance view",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsRiver" },
  },
  {
    id: "wrapup",
    name: "Wrap up the day",
    sentence: "From 4 PM until midnight, a card lists what got done today, to read or copy. Tasks for today that are still open go to the next working day in one press, or next week, or stay, or are marked done, with Undo; on a team's board your team sees the new due dates. It shows what is first on Schedule tomorrow and takes one line for the next day, and in the morning one line says what came along. A task whose time today has passed can be planned again, and a check-in started.",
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
    sentence: "One line above the check-in form says which of your last Up next lines are done, under way, blocked or not started. Press a line to open its task, or carry the rest into this check-in.",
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
    id: "taskseverywhere",
    name: "My tasks everywhere",
    sentence: "My tasks shows your open tasks from every workspace you have in one list, by day: each organisation's on every account, and your personal boards'. Press one to open it on its own board.",
    where: "Board: My tasks in the sidebar, Everywhere",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsEverywhere" },
  },
  {
    id: "inboxbrief",
    name: "Conversations as briefs",
    sentence: "Open a conversation to see what is still asked, the dates in it and what was agreed, and answer one question beside it. You can put one aside until a day, and undo what you just sent.",
    where: "Board: Inbox",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsInboxBrief" },
  },
  {
    id: "walkcheckin",
    name: "Stand-up to check-in",
    sentence: "The summary at the end of Walk the board also opens a small check-in form filled in from the walk: what is done, next and blocked, with who has it. You edit it, choose how it is going, and post it to the project's check-ins; nothing is sent before you press Post.",
    where: "Board: More, Walk the board, at the end under Summary",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsWalkCheckin" },
    alsoNeeds: "walkboard",
  },
  {
    id: "herealready",
    name: "Is it here already?",
    sentence: "While you type a new task's title, up to three tasks on this board whose titles mean nearly the same show under the box, to open with one press or to ignore.",
    where: "On a board you can change: New task, or Add task under a column",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsHereAlready" },
  },
  {
    id: "comesround",
    name: "Tasks that come round",
    sentence: "Set a task to come round every week, two weeks, month or few days; when its day has come, one line at the top of the board offers a new copy to add, skip or stop.",
    where: "On a board you can change: open a task, More, then Comes round…",
    switch: { kind: "app", app: TEAMBOARD_APP, key: "labsComesRound" },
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
    sentence: "Tick your open Board tasks, and to-dos with a date in your notes, and get a time for each, in working hours, around your events and before it is due. Quick to-dos share a block. Move a time or leave one out, then add them all as Only me blocks, with one Undo.",
    where: "Schedule, Week and Day, More menu: Fit my tasks",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsFitTasks" },
  },
  // Core, because an app's view knows only its own workspace: the shell reads the others and tells Schedule (frame/otherScheduleFrames.ts;
  // docs/design/other-schedules.md). Off by default: it shows titles of one workspace while another is in front.
  {
    id: "otherschedules",
    name: "Your events from other workspaces",
    sentence: "Schedule shows your own events from your other workspaces and projects beside this one's, says where each one lives, and tells you when two of them clash. Only you see them, only on this device, and nothing is copied: people in this workspace don't see them, and the Agent is not told. They step out of sight while you present or someone is beside you.",
    where: "Schedule: Week, Day, Month and Agenda",
    switch: { kind: "core", key: "labs.otherSchedules" },
    place: SCHEDULE_APP,
  },
  {
    id: "repeatweek",
    name: "Repeat a week",
    sentence: "Repeat a week lists the single events of a week that you host or are on, and makes the ones you tick again in another week at the same times, with one undo.",
    where: "Schedule, More menu: Repeat a week…",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsRepeatWeek" },
  },
  {
    id: "appdates",
    name: "Dates from your apps",
    sentence: "Trips, the days bills are paid, chores, birthdays and planned dinners show beside your events, from the apps you pick. Press one to open it in its app. Only you see them.",
    where: "Schedule, More menu: Dates from your apps…",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsAppDates" },
  },
  {
    id: "datetime",
    name: "Time for your dates",
    sentence: "Press a trip, a bill or a chore in Schedule to set aside an hour before it. When the date moves in its app, Schedule offers to move your time too. Needs Dates from your apps. Only you see these times.",
    where: "Schedule: press a date from another app; Trips, Bills and Chores: \"Set aside time\"",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsDateTime" },
  },
  {
    id: "datedone",
    name: "Tick off from Schedule",
    sentence: "Press a chore, a bill you pay yourself or a day to say hello in Schedule and mark it done there. Its own app records it, and you can undo it. Needs Dates from your apps.",
    where: "Schedule: press a date from another app",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsDateDone" },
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
    id: "getready",
    name: "Get ready for what is next",
    sentence: "From half an hour before a meeting, its card in Up next says who is coming, what there is to talk about and what last time left. With \"Have things ready for a meeting\" on, what you put on it opens from there too.",
    where: "Schedule, in Up next",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsGetReady" },
  },
  {
    id: "earliertimes",
    name: "Earlier times of a meeting",
    sentence: "A repeating meeting keeps its thread: what was decided on earlier dates, what was to happen next and what nobody got to. One press talks about something again this time.",
    where: "Schedule, in a repeating event: \"Earlier\"",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsEarlier" },
  },
  {
    id: "afterwards",
    name: "After a meeting",
    sentence: "Once a meeting is over, plan a follow-up with the same people in one press. Its notes start with the next steps and what was not reached. You can also send what came of it to Notes or another app you pick.",
    where: "Schedule, in an event that is over: \"After it\"",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsAfterwards" },
  },
  {
    id: "during",
    name: "While a meeting is on",
    sentence: "While one of your meetings is on, its card in Up next says which point you are at, about how long each open one has, and what comes next. Tick it off, write down what came of it or add a next step right there. Near the end it says what is still open.",
    where: "Schedule, on the card of the meeting that is on, in Up next",
    switch: { kind: "app", app: SCHEDULE_APP, key: "labsDuring" },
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
    sentence: "Up to three notes that are not linked yet show under the open one, each with the words or tags they share. Press Link to add one, with Undo. Worked out on this device, with no model.",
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
    sentence: "It uses the note's own lines: what was decided, who does what and what is still open. Edit it, choose the lines, then copy it or save it as a note. Nothing is sent, and no model is asked.",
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
    id: "tableask",
    name: "Ask a table in a note",
    sentence: "In Preview, press a table's heading to sort it, read what its number columns add up to, and ask it something in plain words. The answer opens under the table, and one press keeps it in the note. Looking never changes the note, and no model is called.",
    where: "Open note: Preview, under a table",
    switch: { kind: "app", app: NOTES_APP, key: "labsTableAsk" },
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
    sentence: "The picture is saved in your Pictures folder, and the note stays plain text with a line that names it. Pictures on the web stay links.",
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
    id: "livemarks",
    name: "Text that looks like what it means",
    sentence: "While you write, headings stand out, bold looks bold, ticked to-dos fade and the marks around them step back. The note stays plain text, and it looks the same width and place as before, so nothing jumps.",
    where: "Open note: Write",
    switch: { kind: "app", app: NOTES_APP, key: "labsLiveMarks" },
  },
  {
    id: "bringback",
    name: "Bring a note back later",
    sentence: "Say when you want to see a note again: tomorrow, next week or any day. It waits out of the way and stands at the top of your notes that day, with why you kept it, until you say done or later.",
    where: "Open note: More, \"Bring back…\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsBringBack" },
  },
  {
    id: "movewords",
    name: "Move words to another note",
    sentence: "Choose some lines and send them to another note, under the heading you pick or at its end. Find the note by typing. The words leave here and arrive there in one step, and one Undo puts both back.",
    where: "Open note: choose lines, then More, \"Move to another note…\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsMoveWords" },
  },
  {
    id: "notecards",
    name: "See your notes as cards",
    sentence: "Lay your notes out as cards, with the first lines, open to-dos and picture of each. Group them by day, tag or kind, and see more of them at once. Press one to open it, and go back to where you were.",
    where: "Notes list: the button beside the sort button, \"Show as cards\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsCards" },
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
    id: "notecomments",
    name: "Comments on the text",
    sentence: "Choose words in a team's shared note and leave a comment on them. Teammates see the words softly marked and the comments beside the note, where they reply, name each other with @, and resolve. Or suggest a change: write other words, and a teammate accepts them into the note or declines. A teammate you name is told in their inbox, and so are you when somebody decides on your suggestion. A comment stays with its words as the text changes, and is kept when they are removed.",
    where: "Open note of a team: choose words and press \"Comment\" or \"Suggest a change\", or More, \"Comments on the text\"",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteComments" },
  },
  {
    id: "notereads",
    name: "Ask people to read this",
    sentence: "Ask teammates to read a team's shared note, by a day if you like. They get one message in their inbox, a small mark in the Notes list and one quiet line over the note, where they press \"I've read it\". Everyone on the note sees who has read it. If the text really changes afterwards, they show as having read an earlier version, and nobody is reminded.",
    where: "Open note of a team: More, \"Ask people to read this…\"; then \"3 of 5 have read it\" under the note",
    switch: { kind: "app", app: NOTES_APP, key: "labsNoteReads" },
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
    sentence: "New names come from a file's heading, first line, email subject or the date a photo was taken, read on this device. You check every one first, and one Undo puts the old names back.",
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
    sentence: "Put a copy of a file where your team can look at it, comment on it and save their own copy. Your file stays where it is, nothing is shared until you press Share, and you can stop at any time. When you update a shared file, teammates see what changed. You can also ask teammates for a file.",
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
    id: "fileflags",
    name: "Files to come back to",
    sentence: "Mark a file with a colour and a few words on what it waits for, like \"to sign by Friday\". Marked files stand together in one list with their days, wherever they are kept. The file itself never changes.",
    where: "Files: a file's More, \"Mark…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsFlags" },
  },
  {
    id: "foldersetup",
    name: "Start a folder the way you always do",
    sentence: "Keep the layout of a folder, its subfolders and the files you always start with. Next time, make a new one in a press, with the name, date and client filled in where you want them.",
    where: "Files: the folder's More or the + button, \"New from a layout…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsFolderSetup" },
  },
  {
    id: "newhere",
    name: "What is new here",
    sentence: "See what was added, changed or went away in a folder since you last looked. New files carry a small dot, and one page lists them by day. Look back over a day, a week or since a day you choose.",
    where: "Files: the folder's More, \"What is new here…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsNewHere" },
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
    id: "lookphotos",
    name: "Go through photos",
    sentence: "Shows a folder of photos in rows, day by day, and helps you pick the good ones: keep, leave or not sure, one key each, with shots of the same moment side by side. No file changes until you finish.",
    where: "Files: a folder of photos, its More, \"Look through photos\", also under the list from 12 photos on",
    switch: { kind: "app", app: FILES_APP, key: "labsPhotos" },
  },
  {
    id: "pdfpages",
    name: "Arrange PDF pages",
    sentence: "Puts several PDFs and pictures into one, takes pages out, turns them, changes their order or splits a PDF up, on this device. It always makes a new file, and the text in it can still be searched.",
    where: "Files: a PDF's More, \"Arrange pages…\", or with PDFs picked, their More: \"Put into one PDF…\"",
    switch: { kind: "app", app: FILES_APP, key: "labsPdfPages" },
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
    sentence: "For a folder kept in git: lists the files that changed since your last commit, each opened at its first change. Tick what looks fine, write notes for the Agent, or send it all the changes to review. You can also put back text from an older commit. It only reads git.",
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
    id: "branchwork",
    name: "Files for each branch",
    sentence: "When you change branch, the Editor offers the files you had open on it. Files with unsaved changes stay open. The branch in the status bar lists the others: choose one and the command waits in Terminal for you to start.",
    where: "Editor, when the branch of your folder changes, and the branch in the status bar",
    switch: { kind: "app", app: EDITOR_APP, key: "labsBranchWork" },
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
    sentence: "Find in files gains Replace. Leave out the matches you don't want, and one button changes the rest. Files that changed meanwhile are left alone and named, and Undo puts everything back.",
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
    sentence: "Leave your team a comment on a line of a file, or suggest a change they can put into their own copy. The file is not sent, only the lines you see in the box. While a file has comments, teammates can see its name and that you have it open.",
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
    sentence: "Faint lines show each step of indentation. In a long function, its name stays at the top, and a press takes you there. Stray spaces and mixed tabs are marked only on lines you are on or have changed.",
    where: "Editor: behind the code, and at its top as you scroll",
    switch: { kind: "app", app: EDITOR_APP, key: "labsGuides" },
  },
  {
    id: "commitfiles",
    name: "Review and commit",
    sentence: "In a git repository, the status bar shows the branch and how many files changed. Press it to read each change, tick what goes in, write a message and commit. You can put a file back as it was, with Undo. Commits go to GitHub only when you press Send.",
    where: "Editor status bar: \"main, 3 changed\"",
    switch: { kind: "app", app: EDITOR_APP, key: "labsCommit" },
  },
  {
    id: "runandfix",
    name: "Run and fix",
    sentence: "The errors are listed under your text and marked on their lines, and you can hand any of them to the Agent. Tests and other commands run in a Terminal tab you can open, and nothing runs until you press it.",
    get where() { return `Editor status bar: "Run…" (${formatShortcut("Shift+F9")})`; },
    switch: { kind: "app", app: EDITOR_APP, key: "labsRun" },
  },
  {
    id: "findnames",
    name: "Go to where a name is defined",
    get sentence() { return `Press F12, or ${keyClick("Mod")} a name, to go to where it is defined; Back in the status bar returns you. You can also give a name a new one in this file, and find any function or heading in the folder.`; },
    get where() { return `Editor: F12 on a name; Quick open (${formatShortcut("Mod+P")}), then "@" and a name`; },
    switch: { kind: "app", app: EDITOR_APP, key: "labsNames" },
  },
  // Agent hub: Memory as a notebook (agent.html). Lives in the Agent app (core/memory/notebook.ts, ui/Notebook.tsx), so the
  // switch is the Agent's own setting. It only narrows: lines whose words came from outside you wait until you keep them.
  {
    id: "notebook",
    name: "Memory as a notebook",
    sentence: "Each line says whether you said it or the Agent worked it out, from which chat and when. A line that came from a web page, a file or another tool, or that reads like an instruction, is not used until you keep it.",
    where: "Agent › Memory, the Notebook tab",
    switch: { kind: "app", app: AGENT_APP, key: "labsNotebook" },
  },
  // Start hub: The door (start.html#door). Joining an organisation by invite shows the door first: the organisation, who
  // invited you, and what it can manage, see and never see, from the invite preview and Portal's role matrix. Nothing is
  // joined until the person presses Accept, which runs the same join as the old button (state/door.ts, pages/settings/Door.tsx).
  {
    id: "door",
    name: "See an organisation before you join",
    sentence: "It shows who invited you, your role, and what the organisation can manage, can see and never sees, from the invite and Portal's rules. It also says what Mini cannot know. Nothing changes until you press Accept.",
    where: "Settings › Accounts › Join an organisation › I have an invite, and the Join step of setup",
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
    sentence: "It looks at the apps, rooms and tabs you open and at your Schedule. Why? lists what it noticed, and you can switch any of it off. Nothing changes until you press Add. Worked out on this device, with no model.",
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
    sentence: "Press Paper, Slate or Linen, or drag it onto the window, with Undo. Apps keep their own colours. You can also take colours from a photo: it is read on this device and never uploaded, and text stays easy to read.",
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
    sentence: "This happens when you start a focus block. Notices wait until it ends and then come as one summary. Mentions and approvals show only as a soft dot. Nothing is answered for you, and nobody is told.",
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
    sentence: "Each part of Mini is a creature: its size is its memory and its ripples are its processor use. One that uses more than expected turns warm, and a sentence says why. List shows the same as text.",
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
    sentence: "Make columns like Reading, Doing and Waiting, and drag things between them. Open one to put its items side by side. Only the room's arrangement changes. It is kept on this device, and every change has an Undo.",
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
    sentence: "It lists your next event, the pane waiting on you, a break when one is due and notes you left, each opened with one press. The light follows this device's clock. Nothing runs by itself or is loaded from the network.",
    where: "The home page (the first empty pane)",
    switch: { kind: "core", key: "labs.deskhour" },
    place: "history",
  },
  {
    id: "sayit",
    name: "Speak a command",
    get sentence() { return `Fix the parts Mini got wrong, then say "do it" or press ${keyWord("Enter")}. Anything that sends, deletes or spends only opens for review. Speech is heard the way Voice is set up, which can be an online service; its words are matched on this device. Undo works for 10 minutes, where a step allows it.`; },
    where: "The command bar's microphone, or the command bar: \"Say a command\" and \"Undo what I said\" (needs the Voice app)",
    switch: { kind: "core", key: "labs.sayit" },
    place: "commands",
  },
  // Portal hub: Apps that grow (portal.html "Apps that grow"; CRITIQUE row 2/2/4). Library › Installed shows each app as a tile
  // whose size follows how often it is opened and how long it has your focus on this device, fading after two unused weeks and
  // wilting after six, each with a sentence saying why (state/grow.ts, growStore.ts, pages/library/Garden.tsx). A wilted app offers
  // "Uninstall it?", which only opens its own Uninstall and confirmation. Nothing is removed, disabled or hidden on its own, and usage
  // stays on this device (the hub's org-wide admin view is not built).
  {
    id: "grow",
    name: "Apps sized by use",
    sentence: "Tiles grow with how often and how long you use an app, and fade when you stop. After six weeks one may ask \"Uninstall it?\", but only you can uninstall it. What Mini notes about your use stays on this device and is never sent.",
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
    sentence: "It shows waiting requests, agent runs and teams over their AI budget, but only what your role can already see. Admins can test a draft agent rule on a team; it is never saved or applied. Nothing is changed or sent.",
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
    sentence: "Press Record, do the task, then Stop. It records app actions with what you type in them, the apps you open and pages in Browser, never private tabs, passwords, card numbers or codes. Nothing is sent. It runs only when you say, and asks again before a step that sends or deletes.",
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
  {
    id: "recipewhen",
    name: "Start a recipe from a file, an event or a download",
    sentence: "Besides what happens in an app, a routine can start when a file arrives in a folder, before an event on your Schedule or when a download finishes. Try it first to see what would have started it. Every run says why it started, and it works while Mini is open.",
    where: "Recipes, a routine: When",
    switch: { kind: "app", app: RECIPES_APP, key: "labsWhen" },
  },
  // Hub: "From sentence to app" (portal.html#sentence). It lives entirely in Builder, so its switch is Builder's own setting.
  {
    id: "sentenceapp",
    name: "Start an app from a sentence",
    sentence: "Each phrase lights the part of the app it made, and Builder says what it could not make. One page shows what the app can touch and who gets it. Nothing is written or sent until you press Submit, and only you get it.",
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
    sentence: "It is one note, not a copy. Deleting it in one place leaves the others. Only notes and boards on this device are linked, never a team's board. Turning this off forgets the links and keeps every note, sticky and card.",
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
    sentence: "Say \"put overdue rows in red\" or \"group by owner\" about a saved table, list or chart. You see each change before and after, accept it or not, and can undo it. Worked out on this computer, with no network and no model.",
    where: "Moldable › Tools, under a view's preview: \"Say what to change\"",
    switch: { kind: "app", app: MOLDABLE_APP, key: "labsMoldTalk" },
  },
  // frontier.html#rewritten-web: Reader rewrites the article for you (shorter, plainer, or for a goal you type), every sentence
  // tied to the passage it came from, with what it left out listed and restorable (apps/browser/src/core/rewrite.ts).
  {
    id: "rewrite",
    name: "Rewrite an article for you",
    sentence: "Ask for shorter, plainer or your own goal. The article's text goes to your model, or stays on this device when you have none. You see what was left out and what could not be checked. Never used on a private tab.",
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
    sentence: "Rewind the desk gets \"Open as a new room\". Pages reopen at their address and documents as they are saved now, private panes stay empty, and nothing the Agent did is run again. The new room is yours to keep or close.",
    where: "Command bar: \"Rewind the desk\", then \"Open as a new room\"; the copy in the Rooms sidebar",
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
    sentence: "The Rooms button opens your rooms as cards, and a swipe along the bottom edge moves to the next one. Two panes stand side by side and a third slides in from the right. A wide window with a mouse stays as it is.",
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
    sentence: "Say or type it in Remote. It lands as a line in that room's Notes, or as a draft the Agent never sends. To match it, your computer shares your Room names and a few words from their recent items with your paired phone. Speech is used only where the phone recognises it itself.",
    where: "Remote on your paired phone: the Capture tab; on your computer, the Room's Notes",
    switch: { kind: "core", key: "labs.sayland" },
    place: REMOTE_APP,
  },
  {
    id: "pocket",
    name: "Phone button for commands",
    sentence: "It offers commands for the app Remote follows, your pinned ones first, then the ones you use most. While a run is live, Pause and Stop come first. What you use is counted on this phone only. It can sit on the left.",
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
    sentence: "Helpers only read what you already let the Agent read, and each stops at its share of your budget. Nothing runs until you press Run the night, and nothing is sent. What needs your yes waits for you in the morning.",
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
    sentence: "Works for a new worktree thread when the project has a .mini/worktree.json file. You see it all first, and its setup script runs only if you tick the box. A change in a linked folder also changes the original.",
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
    sentence: "Choose 8 seconds, 20 seconds or a minute for each pane; every pane starts at Never. The bar comes back when you move to the top edge, press F6 or something there needs you. Screen readers always get the whole bar.",
    where: "A pane's View options › Hide the top bar (under More… when the menu is long); the command bar: \"Hide the top bar in this pane\"",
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
    sentence: "Drag to point and tap to click, inside Mini only and not while it is locked. It can press Don't allow, but never Allow, Approve or anything that sends, pays, deletes or signs. Unpairing the phone stops it at once.",
    where: "Remote on your paired phone: the Trackpad tab; on your computer, the blue cursor labelled with your phone",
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
    sentence: "Circle a paragraph, strike it through or draw an arrow to another pane. Mini asks first, like \"Cut this paragraph?\", and acts when you press Do it, with Undo. Asking the Agent only fills its message box, unsent.",
    where: "Notes, the Editor and the lines between panes, with a pen; the command bar: \"Pick the paragraph at the cursor\", \"Cut the paragraph at the cursor\", \"Undo the last pen command\"",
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
    sentence: "When you stop, take the edits that still fit one at a time or all at once. Where you changed the same words, you see both versions. They wait with the note on this device, and its History keeps all the Agent wrote.",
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
    sentence: "Do the same thing twice, like opening the next page of a list, and press Tab to do one more or Esc to ignore it. It never sends, deletes, posts or approves anything, and forgets everything when the window closes.",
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
    get sentence() { return `Press ${formatShortcut("Mod+Shift+H")} and turn with the arrow keys or a drag. Commands act on the card you face, which is live. The same key puts every pane back. The layout is kept for each room on this device.`; },
    get where() { return `Command bar: "Panes standing around you", or ${formatShortcut("Mod+Shift+H")}`; },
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
    sentence: "It shows an Agent run, a download, a timer or voice, and rests at the edge of the pane when you stop moving. Press and hold it, or press Shift+Esc, to stop or steer a run. It approves nothing itself.",
    where: "Everywhere in the window; the command bar: \"Show running work beside the pointer\"",
    switch: { kind: "core", key: "labs.pointertail" },
    place: "look",
  },
  // Cue sheet (apps.html#cue-sheet): a meeting as a run of cues for your own desk, per Room. Next cue arranges the panes and
  // shows the cue's card, sticky or note; the scrub shows an earlier cue without moving the desk; minutes point at their
  // sources. The Agent is only handed a brief as a draft, or asked on a press to draft minutes in read mode; nothing else
  // (state/cueSheet.ts, state/cueSheetStore.ts, frame/CueSheet.tsx). No following other people's desks: that would send data.
  {
    id: "cuesheet",
    name: "Meeting plan",
    get sentence() { return `Each step sets out your panes, with a brief for the Agent. ${formatShortcut("Mod+Shift+G")} opens the list, then moves on, with Undo. The Agent sees a step, or drafts minutes, only when you press. Kept on this device, shared with no one.`; },
    get where() { return `Sidebar: the Meeting plan chip while you are in a Room, ${formatShortcut("Mod+Shift+G")}, or the command bar: "Open the meeting plan"`; },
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
    sentence: "A room moves up when it has an approval, a reply, something due or a run waiting on you, or when you often go back to it, and it says why. Rooms you placed stay put. No model is asked and nothing is sent.",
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
    sentence: "Waiting on you comes first, then finished or replied but not seen, then still working. The order never changes while your pointer is on the list. Nothing is sent and no model is asked.",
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
    sentence: "Open an extension's page in the Chrome Web Store or Firefox Add-ons and press the dashed piece in the toolbar. Mini reads only the page you opened, never installs or runs the extension, and says so when nothing matches.",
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
    sentence: "The Agent gets your note with the HTML, styles, nearby text and a picture of up to five parts, as a draft you can read before sending. Private tabs are never read, and what you typed into the page is left out.",
    where: "Browser menu: \"Point out part of page to the Agent…\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsDesignPick" },
  },
  // Practice copy: the Browser's own setting too. A page's fields and buttons as an outline the person can use, to build an action
  // for the site and save it as a recipe (apps/browser core/practice.ts, practice.ts, ui/PracticeDialog.tsx). The site is asked
  // nothing. Off, no menu entry is shown and no page is read.
  {
    id: "practice",
    name: "Practice copy",
    sentence: "Make an action like creating a ticket, say how the site might answer, then save it as a recipe. Nothing you do on the copy reaches the site. Private tabs are never read, and what you typed is left out.",
    where: "Browser menu: \"Practice copy of this page…\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPractice" },
  },
  // Page checks: the Browser's own setting. What the person does on a page is recorded as steps and run again as a check, with no
  // model: a script in the page finds each element again, several ways, and says what was there instead when it can't
  // (apps/browser src/pagecheck). Off, no menu entry is shown, no page gets the script, and the three actions refuse.
  {
    id: "pagechecks",
    name: "Page checks",
    sentence: "In the Browser, record what you do on a page, like signing up, and run it again whenever you like. Each run says pass or fail, with a picture of the step that failed. Passwords, cards and codes are never recorded, private tabs never are, and no model is used.",
    where: "Browser menu: \"Record a page check\" and \"Page checks\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPageChecks" },
  },
  // Run once for each row: Tests' own setting (apps/testing src/core/rows.ts, table.ts, src/ui/Rows.tsx). Off, no way to give a table is
  // shown, a table given before is not used, and a check compares with what is typed in it.
  {
    id: "testrows",
    name: "Run once for each row",
    sentence: "Give a collection in Tests a table of values, pasted from a spreadsheet or a .csv file. Run all goes through it once for each row, up to 200, and shows what passed. When failed rows share a value, it says so. Passwords and keys in the table are not saved.",
    where: "Tests: a collection's More, \"Runs and ways to run\", then \"Once for each row\"",
    switch: { kind: "app", app: TESTING_APP, key: "labsRows" },
  },
  // Compare two servers: Tests' own setting (apps/testing src/core/compare.ts, src/ui/Compare.tsx). Off, the view cannot be opened and
  // nothing is sent twice.
  {
    id: "testcompare",
    name: "Compare two servers",
    sentence: "Send the same collection in Tests to two servers, such as the test one and the live one, and see which answers differ, each in a sentence. What changes on every call is left out. Only requests that read are sent, unless you say yes to the others.",
    where: "Tests: a collection's More, \"Runs and ways to run\", then \"Compare two servers\"",
    switch: { kind: "app", app: TESTING_APP, key: "labsCompare" },
  },
  // Tests that run by themselves: Tests' own setting (apps/testing src/core/watch.ts, src/watch.ts, src/ui/Watch.tsx). Off, no time is set, and
  // one that is left does nothing and is taken away the next time it comes.
  {
    id: "testwatch",
    name: "Tests that run by themselves",
    sentence: "A collection in Tests runs from every 15 minutes to once a day while Mini is open. You are told when it starts failing and when it works again. A request that changes data, or that Mini would ask you about, is never sent by itself. No agent and no model is used.",
    where: "Tests: a collection's More, \"Runs and ways to run\", then \"Run by itself\"",
    switch: { kind: "app", app: TESTING_APP, key: "labsWatchTests" },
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
  // Say no to cookie notices (docs/design/cookie-notices.md): the Browser's own setting (apps/browser noticesLab.ts, notices.ts,
  // core/notices*, ui/NoticeSection.tsx). Off by default: it presses a button in the person's pages.
  {
    id: "cookienotices",
    name: "Say no to cookie notices",
    sentence: "When a site opens with a box that asks to allow cookies, Mini presses the site's own \"Reject all\" or \"Only necessary\" for you, or switches the optional choices off and saves. It never says yes: a box with no way to say no stays for you. A hand at the top shows where it did, and Site information brings the notice back or leaves that site alone. Works in private tabs too, with nothing about them kept, and never in the Agent's tabs.",
    where: "Browser: as a page opens; the hand at the top, and Site information",
    switch: { kind: "app", app: BROWSER_APP, key: "labsNotices" },
  },
  // Dark websites (docs/design/dark-pages.md): the Browser's own setting (apps/browser darkPagesLab.ts, darkPages.ts). Off by
  // default: it changes how other people's pages look.
  {
    id: "darkpages",
    name: "Dark websites",
    sentence: "While Mini is dark, websites with no dark look of their own are shown dark too. Brand colours stay, and photos and videos are not changed. A site that looks better as it was made can stay that way: untick Dark page in the menu, and Mini remembers it for that site. Private tabs, the Agent's tabs and printed pages stay as the site made them, and everything happens on this device.",
    where: "Browser menu: \"Dark page\", and Site information, while Mini is dark",
    switch: { kind: "app", app: BROWSER_APP, key: "labsDarkPages" },
  },
  // Fill in your details (docs/design/fill-details.md): the Browser's own setting (apps/browser detailsGate.ts, details.ts, core/details*.ts,
  // ui/Details*.tsx). Off, no field is looked at, nothing is offered and nothing new is kept.
  {
    id: "filldetails",
    name: "Fill in your details",
    sentence: "Keep your name, address, phone and email once, as one set or a few, like Home and Work. When a form asks for them, see exactly what goes where, untick what you don't want to give, and fill it in with one press. Undo puts back what was there. They stay on this device, sealed: no Agent or other app can read them there. Card numbers, birth dates, ID numbers and passwords are never kept or filled.",
    where: "Browser, beside the address while a form asks for them; Browser menu: \"Fill in your details…\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsDetails" },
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
  // Lives in the Browser (apps/browser src/collect/); Files keeps what it hands over (files.page.keep.v1). Off, no menu entry is shown and no page is read.
  {
    id: "collectpage",
    name: "Save what's on this page",
    sentence: "See every document, picture and recording a page holds, tick what you want, and save it all to one folder in Files. Files get readable names, nothing is replaced, and a note says where they are from. Come back later and only what is new is ticked.",
    where: "Browser: the page menu, \"Save what's on this page…\"",
    switch: { kind: "app", app: BROWSER_APP, key: "labsCollect" },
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
    sentence: "It has the microphone, Do Not Disturb, Presenting and Pause all, which pauses every working Agent run. Resume all brings back only the runs you paused there. Nothing is ever approved. A click still opens the usual card.",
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
    sentence: "The card on your paired phone shows titles and progress, never page or file content. Stop takes two presses, and edits so far stay on your computer. You can also skip a step or slow it down; it cannot approve anything.",
    where: "Remote on your paired phone: the top of Controls",
    switch: { kind: "core", key: "labs.runcard" },
    place: REMOTE_APP,
  },
  // Remote: what the day holds, on the paired phone's first screen. It spans the shell (state/phoneTodayStore.ts) and the phone
  // (apps/remote: src/today.ts, ui/Today.tsx), so one core switch gates both: with it off the computer asks no app about the day,
  // publishes nothing of it and takes no tick. It sends more to the phone than Remote does without it, so it is off by default.
  {
    id: "phonetoday",
    name: "Today on your phone",
    sentence: "Remote on your paired phone starts with your day: the next event with Join, and what is due, with a box that ticks it here too. For this your computer sends the phone the names, times and call links of today's events and the names of what is due, in the workspace in front. In a team workspace, an event only you can see goes without its name. A phone paired for approvals or some apps gets none of it, and nothing goes while Mini is locked.",
    where: "Remote on your paired phone: the top of Controls",
    switch: { kind: "core", key: "labs.phonetoday" },
    place: REMOTE_APP,
  },
  // Portal hub: A street, not a store (portal.html "A street, not a store"). Core, not the Portal's own setting, because the Library
  // it changes is the shell's page (pages/library), like Apps that grow. A layout over the catalogue the Library already loads
  // (pages/library/street.ts, Street.tsx): Add is the Library's own Get, so the install review decides as it does today, and
  // nothing new is approved, requested or sent.
  {
    id: "street",
    name: "The Library as a street",
    sentence: "Your organisation's apps come first, with who approved them, and blocked versions are boarded up. Press a shop to see what the app can touch. Adding one opens the usual review. Plain list is one press away.",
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
    sentence: "For a window under 520 pixels wide. Open a room to see its panes one at a time, and swipe between them. A round button holds the pane's commands. One that sends data out or deletes asks again before it runs.",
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
    sentence: "The paths go in at the prompt, quoted for your shell, and nothing runs until you press Enter. The files are never read or sent. Dropped text is pasted, and Mini asks first when it has several lines.",
    where: "Terminal, drop a file on the prompt",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsTermDrop" },
  },
  {
    id: "cmdlist",
    name: "Commands in this session",
    sentence: "Copy what a command printed, put it at the prompt again, or save several as a snippet. Kept in memory only, and lines that look like secrets are left out.",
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
    sentence: "One line at the foot of the terminal has the buttons. Run the command again and it says how many errors are left, or that it passes now. Nothing runs or is sent until you press it, and it is kept in memory only.",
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
    sentence: "Have a command run again each time you save in the Editor or a file changes in its folder. It runs that one command in that one session until you press Stop or type there. Commands that delete, publish or reach other computers are not offered.",
    where: "Terminal, More › Run this again when files are saved, and a right-click in the terminal",
    switch: { kind: "app", app: TERMINAL_APP, key: "labsRepeat" },
  },
  // Terminal: a command from plain words, and plain words for a failure (apps/terminal/src/sayit). What it finds in the person's own
  // commands, and its answers to common failures, need no model. The model is asked only by a press, after saying once what is sent.
  {
    id: "termsay",
    name: "Say what you want done",
    sentence: "Your own commands and common failures need no model. For the rest, when you press, your model gets your words with your system, shell and folder name, or the failed command and the end of what it printed. Mini takes out what looks like secrets but can miss some. Nothing runs until you press Enter.",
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
    name: "Why a version was blocked",
    sentence: "The app's card says whether your copy keeps working, cannot be installed again or will be moved by an update. It shows what the Library reports; nothing is stopped, removed or sent.",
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
    sentence: "When three or more add-ons are open at once in one app, its settings and its Library page say so, with a link to System Monitor and a Turn off button for each. Nothing is measured anew, sent or blocked.",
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
    sentence: "Remove sends a site back to your default engine, and its open tabs follow at once. To show the list, Settings reads the Browser's saved rules on this device; nothing is sent.",
    where: "Settings › Browser engine, under Engine per site",
    switch: { kind: "core", key: "labs.enginesites" },
    place: BROWSER_APP,
  },
  {
    id: "genui",
    name: "Answers you can press",
    sentence: "The Agent can show a small form, choices or a short table in the chat, and what you press or fill in goes back to it. It is made only from Mini's own parts, so nothing in it can load or run anything.",
    where: "Agent chat",
    switch: { kind: "app", app: AGENT_APP, key: "labsGenUi" },
  },
  // Compare sources (docs/design/agent-compare-sources.md): a table over a message's attachments whose quotes are looked for
  // on the device. Off: nothing is offered and a message is only a message (apps/agent/src/core/compare.ts, src/ui/CompareCard.tsx).
  {
    id: "comparesources",
    name: "Compare sources",
    sentence: "Attach 2 to 6 pages, PDFs or notes to a message in the Agent and press Compare these. You get a table with a column for each source, showing its own words. Mini looks for those words in the source on this device, and says so when they are not there.",
    where: "Agent: the message box, beside two or more attachments",
    switch: { kind: "app", app: AGENT_APP, key: "labsCompare" },
  },
  {
    id: "rapid",
    name: "Several takes at once",
    sentence: "Write one sentence in Builder and see several versions side by side, each running. Builder makes them itself, with no model, so they appear at once. Pick one as your draft, or ask for more like it.",
    where: "Builder: \"Rapid\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsRapid" },
  },
  // Point at your app (docs/design/builder-point.md): Builder's preview gets a Point button; a click on a part of the
  // app pins it to the next ask, with one-press changes for that kind of part. Off: no button, the preview loads no
  // pointer script and asks are sent as typed (apps/builder/src/core/point.ts).
  {
    id: "pointat",
    name: "Point at your app",
    sentence: "Choose a button, a list or a heading in the preview and say what to change; hold Shift to add more. Each part comes with a few one-press changes, and clicks while you point never press your app's own buttons.",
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
  // Apps that add to your other apps (docs/design/builder-app-sends.md): Builder's model is told about `mini.send`, with which an app
  // hands a task, a note or an event to another app through this shell's own chooser. Off: a new app cannot have it, and one that
  // has it already keeps it (apps/builder/src/core/app/sends.ts).
  {
    id: "appsends",
    name: "Apps that add to your other apps",
    sentence: "In Builder, ask for an app whose buttons add a task to Board or save a note in Notes. Each time you press one, Mini shows what is sent and which app takes it, and nothing is added until you confirm. An event opens in Schedule, filled in, for you to save. An app that has such a button keeps it when you turn this off.",
    where: "Builder: ask for it, like \"a button that adds this to my tasks\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsSends" },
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
    sentence: "Builder's pointer goes to each new or changed part and rings it for a moment. Move your own pointer and it steps aside. A line says how many places changed, and Show me plays it again.",
    where: "Builder: your app, after a change",
    switch: { kind: "app", app: BUILDER_APP, key: "labsWhereChanged" },
  },
  {
    id: "watchwork",
    name: "Watch it work",
    sentence: "Soft dots and Builder's pointer show the part being changed, with a line that says how. Press Leave it on a part to keep it as it is. When the new version shows, each part says Changed or Kept.",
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
    sentence: "A strip above each run shows its time from start to end, and a sentence says how long each part took. While a run waits on your answer, it counts how long it has waited.",
    where: "Agent: a run's details, above the trace",
    switch: { kind: "app", app: AGENT_APP, key: "labsTimeSplit" },
  },
  // How the plan went (docs/design/agent-plan-actual.md): a run's checklist in the Agent shows what each item took, marks
  // the items added after the first plan, and says in one line how the plan went. Off: the checklist is as it was
  // (apps/agent/src/core/todoTimes.ts, src/ui/planActualModel.ts, src/ui/PlanActual.tsx).
  {
    id: "planactual",
    name: "How the plan went",
    sentence: "In a run's details, items added after the first plan are marked. One line says how many steps the plan had, how many were added and which one took longest.",
    where: "Agent: a run's details, the checklist",
    switch: { kind: "app", app: AGENT_APP, key: "labsPlanActual" },
  },
  // Where the money went (docs/design/agent-cost-split.md): under the time strip in a run's details, a small waterfall of
  // the run's cost call by call, split by what it paid for (reading, reading from the cache, writing, helpers), and one
  // sentence on where it went. Off: nothing is drawn (apps/agent/src/ui/costSplitModel.ts, src/ui/CostSplit.tsx).
  {
    id: "costsplit",
    name: "Where the money went",
    sentence: "A small chart in a run's details splits the cost of each call into reading, reading from the cache, writing and helpers. A sentence says how it added up and what the cache saved.",
    where: "Agent: a run's details, above the trace",
    switch: { kind: "app", app: AGENT_APP, key: "labsCostSplit" },
  },
  // While you were away (docs/design/agent-away-recap.md): when a live run's view comes back after it was hidden for a
  // while, one card says where the run stands now, the steps it took meanwhile and what else moved. "Got it" puts it away.
  // Off: nothing is drawn (apps/agent/src/ui/awayRecapModel.ts, src/ui/AwayRecap.tsx).
  {
    id: "awayrecap",
    name: "While you were away",
    sentence: "A card says where the run stands now and names the steps it took meanwhile. It counts the checklist items done, the files written and the money spent.",
    where: "Agent: a run's details, near the top",
    switch: { kind: "app", app: AGENT_APP, key: "labsAwayRecap" },
  },
  // Where today's spending is heading (docs/design/agent-spend-pace.md): from affectUI's spend forecast. Under today's
  // background AI spend line, a sentence and a thin bar say where the day is heading at this pace (apps/agent/src/ui/spendPaceModel.ts).
  {
    id: "spendpace",
    name: "Where today's spending is heading",
    sentence: "A sentence and a thin bar say about how much you will have spent by midnight, or when you reach your daily limit, at the pace so far. It waits until an hour into the day.",
    where: "Agent: Issues, under today's background AI spend, and the Background AI settings page",
    switch: { kind: "app", app: AGENT_APP, key: "labsSpendPace" },
  },
  // Live board (docs/superpowers/specs/2026-12-11-live-board-design.md): while the Agent works on a task it draws the
  // task's flow on a Canvas board (the chat's own, on this device, unless a shared one is picked: D82), in a pane beside the chat, and takes edits made there as steering. Off: no board is
  // drawn and the Agent's view shows none of its controls (apps/agent/src/core/liveboard/, src/ui/BoardStrip.tsx).
  {
    id: "liveboard",
    name: "Live board",
    sentence: "Only you see a chat's board, unless you pick a shared one. The Agent reads what you change there. A chat opens its board when you press Canvas; a setting can start one for longer tasks, or for every task.",
    where: "Agent chats, with Canvas installed",
    switch: { kind: "app", app: AGENT_APP, key: "labsLiveBoard" },
  },
  // The same boards for agents that connect to Mini over MCP. A switch of Canvas's own: it answers them, and cannot read the Agent's settings
  // (apps/canvas/src/outside.ts).
  {
    id: "outsideboards",
    name: "Boards for outside agents",
    sentence: "Agents you connected, like Claude Code, Codex or Cursor, draw on a board of their own. They hear what you change there, and only you see it. On a team's shared board they draw only when it is open.",
    where: "Canvas, when a connected agent draws",
    switch: { kind: "app", app: CANVAS_APP, key: "labsOutsideBoards" },
  },
  // Making the objects, colours, words and starting boards those boards are drawn with. A switch of Builder's own
  // (docs/superpowers/specs/2026-12-24-board-kits-design.md).
  {
    id: "boardkits",
    name: "Board kits",
    sentence: "Make a kit for the Agent's boards: your colours, words, small objects and starting boards. Describe one and your model draws it. Use the kit on your boards, save it as a file, or share it with your workspace or project.",
    where: "Builder, New, Board kit",
    switch: { kind: "app", app: BUILDER_APP, key: "labsBoardKits" },
  },
  // Not from the hub's ranking: Projects, a named group inside a workspace that points at things from any app
  // (state/projects.ts, frame/sidebar/Projects.tsx; docs/design/projects.md).
  {
    id: "projects",
    name: "Projects",
    sentence: "Group pages, notes and chats into projects, and turn the sidebar into the one you are working on. Deleting a project deletes nothing in it. It stays on this device: your team sees only a thing you press Share on, and by itself the Agent, with the AI model you chose, sees only names. Private tabs never go in.",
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
    get sentence() { return `Tabs reopen the way ${formatShortcut("Mod+Shift+T")} does, and a closed group comes back whole. Private and agent tabs are never listed. While this is on, a device you connected to Mini can also read the titles and addresses of the tabs you closed.`; },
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
    sentence: "When something plays in a tab you are not looking at, the top bar shows what it is, in any app: pause it, skip, change its speed, mute it, or go to its tab. A private tab shows no title, no page is named while you present or share your screen, and nothing is stored or sent.",
    where: "Top bar, while a tab plays sound and is not in front",
    switch: { kind: "app", app: BROWSER_APP, key: "labsPlayer" },
  },
  // Live cards for websites (docs/design/live-cards.md): a card of facts a person picked from a site's page, or a ready-made one,
  // when the pointer rests on that site's tab. Core, because the sidebar is the shell's; the Browser hears it from
  // frame/siteCardsBrowser.ts. Off by default: it reads the open page of a tab you rest on, and adds a pop-up to every web tab.
  {
    id: "sitecards",
    name: "Live cards for websites",
    sentence: "A card can show unread mail, a pull request's checks or a price. To make your own, choose Make a live card from parts of this page… in the Browser's More menu. It reads only a tab that is awake, never a private one, and what it reads stays on this device.",
    where: "Sidebar: website tabs and pinned icons",
    switch: { kind: "core", key: "labs.sitecards" },
    place: "sidebar",
  },
  // Translate a page (apps/browser translateLab.ts, pageTranslate.ts, core/translatePage.page.js, ui/TranslateBar.tsx;
  // docs/design/translate-page.md): the page's own words change in place, through the host's `condense/translate`.
  {
    id: "translate",
    name: "Translate a page",
    sentence: "Press Translate page and the page's own words change into your language where they are. Its text goes to the AI model you connected, only when you press, and never from a private tab. Hold Control over a passage to see its original words, or bring the whole page back in one press.",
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
    sentence: "Choose Each step under How much to say. Voice says short step titles, never what a step saw or wrote. The titles go to the voice you speak with, so a speech provider you picked receives them as text.",
    where: "Voice settings and Settings › Voice: How much to say",
    switch: { kind: "app", app: VOICE_APP, key: "labsNarrateSteps" },
  },
  // Flow LIB-10: Probation and rollback (portal.html, FLOWS.md LIB-10; SHELL-IDEAS-BUILT.md "Library health"). Core, because the
  // page is the shell's Library (pages/library/ProbationNotes.tsx). The probation note itself is on for everyone; Roll back is
  // off by default. It asks the host for the version before (POST /apps/{id}/rollback), which records it as the person's choice.
  {
    id: "librollback",
    name: "Roll back a new version",
    sentence: "For 24 hours after an update, the app's note in Library › Installed has Roll back. It puts back the earlier version with the access it had, and Mini won't install the new one again unless you ask. Nothing is sent.",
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
    sentence: "A number shows its range, like 2 to 60, and structured text (JSON) says what is wrong with it. Only settings whose app asks for such checks change. Nothing is sent.",
    where: "Library › an app › Settings",
    switch: { kind: "core", key: "labs.typedfields" },
    place: "library",
  },
  // Not from the hub's ranking: a post of a desktop app swapping in its new version mid-reply under a shader, with the
  // agents still running. Here an open app's new version takes its panes' place without a blank pane (state/molt.ts).
  {
    id: "molt",
    name: "Update open apps in place",
    sentence: "The app's panes are told to save, then the new version opens where the old one was, while your other panes keep running. A short note says what changed. Installing a new Mini and restarting works the same way.",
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
    sentence: "This is for Mini in a web browser, where some sites refuse to be shown inside another page and leave it blank. Some browsers hide the refusal, so the note can't always appear. Nothing is fetched or sent.",
    where: "Browser, in place of the page, when pages open in a frame",
    switch: { kind: "app", app: BROWSER_APP, key: "labsFrameRefused" },
  },
  // From a liquid-glass motion post (craft_120): a glass control that splits like a liquid and swells into a menu. The
  // kit's droplet.tsx on the shared springs; Canvas is the first app to use it, above a selection.
  {
    id: "droplet",
    name: "Liquid selection bar",
    sentence: "The bar names what you picked, then shows its colour, the commands you use most for that kind of selection, More and Done. It gathers into one drop while the board moves.",
    where: "Canvas, above the selected shapes",
    switch: { kind: "app", app: CANVAS_APP, key: "labsDroplet" },
  },
  // Fan out (apps/builder/src/core/fanOut.ts, ui/FanOut.tsx): one thing per line, one app draft per line, side by side like
  // the panes of a workspace, with Builder's note floating over them. Creative's build sessions can send their To build cards.
  {
    id: "fanout",
    name: "Fan out",
    sentence: "Each app runs in the preview. Make one bigger, star the ones you like or change one line's words, then keep them as projects or make one app of them all. Nothing is kept until you say.",
    where: "Builder: \"Fan out\"",
    switch: { kind: "app", app: BUILDER_APP, key: "labsFanOut" },
  },
  {
    id: "fanoutcreative",
    name: "Fan out from Creative",
    sentence: "In a build session, choose More, then Fan out in Builder. The cards move to Building, and Builder makes the apps side by side. Builder's own Fan out switch has to be on too.",
    where: "Creative build sessions, the More menu",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsFanOut" },
    alsoNeeds: "fanout",
  },
  // Creative: Live sessions from the Schedule (liveAhead.ts in the Creative app), from the "Apps made together" prototype's
  // build-alongs: a host, a time, who's going and an I'm in button. Schedule hands Creative its coming live events.
  {
    id: "liveahead",
    name: "Live sessions from the Schedule",
    sentence: "Say I'm in, Maybe or Can't make it, and see who else is going. You get a quiet reminder five minutes before, and Starting now takes you straight in.",
    where: "Creative, the top of the list of sessions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveAhead" },
  },
  // Creative: Sessions in your other projects (elsewhere.ts in the Creative app). Each place's heading comes from
  // vibrant.design's "Scrolling World Clock List" (Swami), where pointing at a place brings out what the time is there.
  {
    id: "elsewhere",
    name: "Sessions in your other projects",
    sentence: "One press under Creative's list of sessions looks at the sessions in your other projects and workspaces, and shows what is on now, what comes next and when the last one was. Opening one takes you to its project. They are read only when you press, and nothing is kept or changed.",
    where: "Creative, under the list of sessions",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsElsewhere" },
  },
  // Creative: Take to another project (state/takeStore.ts, frame/TakeDialog.tsx). The chooser's mark, which slides under the
  // pointer, comes from vibrant.design's "Playful Language Switcher Menu" (ozkan).
  {
    id: "take",
    name: "Take a session to another project",
    sentence: "Take the cards you choose, or only a session's shape, to another of your projects. You see everything there before it is added.",
    where: "Creative, in a session's More menu and on the bar over chosen cards",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsCarry" },
  },
  {
    id: "togetherbuilder",
    name: "Build together from Creative",
    sentence: "It builds only after you press Build it in the Creative session. The group sees the planned steps, the part being changed and a sketch of the app's screen, and who made it: never the app's code or your other apps.",
    where: "Builder, when a Creative session sends a build",
    switch: { kind: "app", app: BUILDER_APP, key: "labsTogether" },
  },
  // Not from the hub's ranking: asking about what is on the screen, on Windows (D133; state/screenPictureLab.ts). A lab because it has
  // only been run apart from Mini, under Wine: it comes out of Labs once it has been tried on a Windows computer.
  {
    id: "winpicture",
    name: "Screen pictures on Windows",
    sentence: "The small window of Mini's tray icon can add a picture of a window, a part of the screen or the whole screen to your message. It is taken only when you ask, and you see it before you send it. Only on Windows.",
    where: "Mini's tray icon, Chat, the + under the box",
    switch: { kind: "core", key: "labs.winpicture" },
    place: "commands",
  },
  // Creative: Everyone heard (HeardRing.tsx in the Creative app), from the "Apps made together" prototype's team pulse, turned
  // into something only the host sees: a ring of everyone here and a few kind ways to bring quieter people in.
  {
    id: "heard",
    name: "Everyone heard",
    sentence: "While you run a live Creative session, a small ring that only you see shows a dot for each person here: filled once they have added a card, open while they are quiet, with a soft halo on whoever is writing most of the cards. Open it for a few calm words and gentle ways to bring people in, like giving everyone two minutes to add a card or waving at someone quieter. Nobody is ranked or named to the room.",
    where: "Creative, beside the people in a live session you run",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsHeard" },
  },
  // Live windows (docs/design/live-windows.md): a Creative session, alive inside a note. Creative serves the window
  // (work.glance.creative) and Notes draws it; each app has its own switch, and both are needed.
  {
    id: "livewindow",
    name: "Live windows",
    sentence: "A session's More menu gets Copy a live window. Paste the link on a line of its own in a note and the note shows the session as it fills: its lanes growing, new cards arriving as people write them, who is there, and Hop in. Who wrote a card and how people voted never leave the session.",
    where: "Creative, a session's More menu (turn on Live windows in Notes too)",
    switch: { kind: "app", app: CREATIVE_APP, key: "labsLiveWindow" },
  },
  {
    id: "livewindownotes",
    name: "Live windows in Notes",
    sentence: "A Creative session's link on a line of its own in a note's preview becomes a small live window on the session, with Hop in to open it beside the note. When Creative is not running it shows the last look and when it was seen. The note's text never changes.",
    where: "Notes, the preview of a note with a session link",
    switch: { kind: "app", app: NOTES_APP, key: "labsLiveWindow" },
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
    get sentence() { return `Any key or click ends the opening. ${isApplePlatform() ? "The menu bar icon moves" : "On Windows the tray icon moves"} too: it turns while Mini works, hops when something needs you and closes its eyes while paused. With reduced motion it stays still.`; },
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
    sentence: "A line of chips shows each stop, and pressing one opens it again. Make an app from this and Start a session about this carry the path on. The path is kept on this device.",
    where: "Canvas, the notice after something arrives on a board",
    switch: { kind: "app", app: CANVAS_APP, key: "labsTrail" },
  },
  {
    id: "trailcreative",
    name: "Where work has been in Creative",
    sentence: "The path shows under the session's title, and pressing a stop opens it again. Put on a board and Make an app from this carry the path on. It is kept with the session on this device.",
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
export { labsKnown, labKin, labPoint, labPaper, labCustoms, labTouch, labBar, labPremended, labRecall, labSeams, labGravity, labTide, labTideSnooze, labCopyCall, labHyper, labCairn, labJournal, labPair, labTalkpoint, labReceipt, labMise, labMoving, labTape, labWipe, labLeash, labBackdrop, labA11yPreview, labSeasons, labGlance, labGlide, labTideLine, labAgentIds, labReel, labQuiet, labZoomOut, labRim, labRehearse, labFifteen, labIntentTile, labKind, labCables, labNextThing, labDoor, labDashWrite, labMaterials, labFocusDim, labLanes, labDeskHour, labSayIt, labGrow, labRecdo, labSurface, labFork, labPointLive, labTabletRooms, labSayLand, labBarAnswers, labChromeOnDemand, labRemoteHand, labCircleIt, labBaton, labDeskTab, labCommons, labPointerTail, labCueSheet, labDrift, labAttention, labIslandControls, labRunCard, labPhoneToday, labStreet, labPhoneShell, labLibBlocked, labAddonPerf, labEngineSites, labClosedTabs, labSiteCards, labLibRollBack, labTypedFields, labWentTo, labMolt, labUnfold, labProjects, labOtherSchedules, labTilt, labFledge, labTabCards, labWinPicture, labSitesWait, labWidgetGlance };

const CORE_SIGNALS: Partial<Record<LabId, typeof labKin>> = { kin: labKin, point: labPoint, paper: labPaper, customs: labCustoms, touch: labTouch, bar: labBar, premended: labPremended, recall: labRecall, seams: labSeams, gravity: labGravity, tide: labTide, tidesnooze: labTideSnooze, copycall: labCopyCall, hyper: labHyper, cairn: labCairn, journal: labJournal, pair: labPair, talkpoint: labTalkpoint, receipt: labReceipt, mise: labMise, moving: labMoving, tape: labTape, wipe: labWipe, leash: labLeash, backdrop: labBackdrop, a11ypreview: labA11yPreview, seasons: labSeasons, glance: labGlance, glide: labGlide, tideline: labTideLine, agentids: labAgentIds, reel: labReel, quiet: labQuiet, zoomout: labZoomOut, rim: labRim, rehearse: labRehearse, fifteen: labFifteen, intenttile: labIntentTile, kind: labKind, cables: labCables, nextthing: labNextThing, door: labDoor, dashwrite: labDashWrite, materials: labMaterials, focusdim: labFocusDim, lanes: labLanes, deskhour: labDeskHour, sayit: labSayIt, grow: labGrow, recdo: labRecdo, surface: labSurface, fork: labFork, pointlive: labPointLive, tabletrooms: labTabletRooms, sayland: labSayLand, baranswers: labBarAnswers, chromeond: labChromeOnDemand, remotehand: labRemoteHand, circleit: labCircleIt, baton: labBaton, desktab: labDeskTab, commons: labCommons, pointertail: labPointerTail, cuesheet: labCueSheet, drift: labDrift, attention: labAttention, islandcc: labIslandControls, runcard: labRunCard, phonetoday: labPhoneToday, street: labStreet, phoneshell: labPhoneShell, libblocked: labLibBlocked, addonperf: labAddonPerf, enginesites: labEngineSites, closedtabs: labClosedTabs, sitecards: labSiteCards, librollback: labLibRollBack, typedfields: labTypedFields, wentto: labWentTo, molt: labMolt, unfold: labUnfold, projects: labProjects, otherschedules: labOtherSchedules, tilt: labTilt, fledge: labFledge, tabcards: labTabCards, winpicture: labWinPicture, siteswait: labSitesWait, widgetglance: labWidgetGlance };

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
