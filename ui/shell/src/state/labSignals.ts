// The shell-side lab switches as plain signals, with no store or host imports, so page components that apps also
// import (pages/common/ui.tsx) can read a switch without pulling the shell store into an app's build. labs.ts keeps
// them in step with core settings.
import { signal } from "@preact/signals";

/** True once the core settings have been read at least once, so "off" means switched off, not "not read yet". */
export const labsKnown = signal(false);

/** Shell-side lab switches, followed from core settings. */
export const labKin = signal(false);
export const labPoint = signal(false);
export const labPaper = signal(false);
export const labCustoms = signal(false);
export const labTouch = signal(false);
export const labBar = signal(false);
export const labPremended = signal(false);
export const labRecall = signal(false);
export const labSeams = signal(false);
export const labGravity = signal(false);
export const labTide = signal(false);
export const labTideLine = signal(false);
export const labCopyCall = signal(false);
export const labJournal = signal(false);
export const labCairn = signal(false);
export const labHyper = signal(false);
export const labPair = signal(false);
export const labTalkpoint = signal(false);
export const labReceipt = signal(false);
export const labMise = signal(false);
export const labMoving = signal(false);
export const labTape = signal(false);
export const labWipe = signal(false);
export const labLeash = signal(false);
export const labBackdrop = signal(false);
/** Accessibility that previews (labs.a11ypreview). */
export const labA11yPreview = signal(true);

export const labSeasons = signal(false);

export const labGlance = signal(false);

export const labGlide = signal(false);
export const labAgentIds = signal(false);
export const labReel = signal(false);
/** Quiet hour (labs.quiet): a timed Do Not Disturb that ends with an account of what was held back. */
export const labQuiet = signal(false);

/** Zoom out to the desk (labs.zoomout). */
export const labZoomOut = signal(false);

/** Ambient rim (labs.rim): a soft light on the edge of the pane where something is happening. */
export const labRim = signal(false);


/** Rehearsal: the getting-started list that shows each step done on your screen first (labs.rehearse). */
export const labRehearse = signal(false);

/** Fifteen seconds (labs.fifteen): setup's one-sentence first run. */
export const labFifteen = signal(false);

/** Intent tiling: say what you are doing and the panes arrange themselves, with a because line (labs.intenttile). */
export const labIntentTile = signal(false);

/** Kind failures (labs.kind): errors in plain sentences, with the one fix Mini can make itself. */
export const labKind = signal(false);

/** Patch cables (labs.cables): wire one pane's output to another pane's input, on this device. */
export const labCables = signal(false);

/** The next thing (labs.nextthing): one suggestion on the start page, with a because line. */
export const labNextThing = signal(false);

/** The door (labs.door): see an organisation's door, and what it can manage, see and never see, before joining. */
export const labDoor = signal(false);

/** Dashboard that writes itself (labs.dashwrite): ghost widgets on the Dashboard, proposed from local use, added only on a press. */
export const labDashWrite = signal(false);

/** Materials, not themes (labs.materials): Quick Style's material swatches and Theme from a photo for the shell's chrome. */
export const labMaterials = signal(false);

/** Focus dims the world (labs.focusdim): a focus block dims every pane but one and holds notices for a digest at the end. */
export const labFocusDim = signal(false);

/** Lanes (labs.lanes): the room you are in shown as named lanes you drag its items between. */
export const labLanes = signal(false);

/** The desk at this hour (labs.deskhour): the start page as a quiet desk in the light of the hour, the next thing on it. */
export const labDeskHour = signal(false);

/** Where the Spoken commands switch is kept (Settings › General). The name is from when it was a lab, so an old choice still counts. */
export const SPOKEN_COMMANDS_KEY = "labs.sayit";
/** Spoken commands (state/sayItStore.ts): on for everyone with the Voice app until they turn it off. False until the settings are read. */
export const labSayIt = signal(false);

/** Apps that grow (labs.grow): Library › Installed tiles grow with use and wilt when unused, each saying why; removal only on a press. */
export const labGrow = signal(false);

/** Recipes by doing (labs.recdo): Record, do a task once in Mini, Stop, and get a draft recipe of step cards to correct and save. */
export const labRecdo = signal(false);

/** One surface (labs.surface): a note and a canvas sticky as one object, each showing where else it lives. */
export const labSurface = signal(false);

/** Fork the moment, desk scope (labs.fork): "Fork from here" in Rewind the desk opens a new Room laid out as the desk was. Needs labs.tape. */
export const labFork = signal(false);

/** Change it by pointing, in place (labs.pointlive): an app's plain choice changes right in the pointing panel, with Undo. */
export const labPointLive = signal(false);

/** Rooms on a tablet (labs.tabletrooms): at tablet width or on a touch-first screen, Rooms as a sheet of cards, swipes between rooms, two panes and a slide-over. */
export const labTabletRooms = signal(false);

/** Say it, land it (labs.sayland): a thought said or typed on the paired phone lands in the right Room's Notes (or as an Agent draft), settled on the phone first. */
export const labSayLand = signal(false);

/** Recent answers in the bar (labs.baranswers): an action's answer, run from the bar, stays under that app's commands for a while, in memory only. */
export const labBarAnswers = signal(false);
/** Requests wait for an answer (labs.tidesnooze): under Tide, a request's toast can only be answered or snoozed, and says how long it has waited. */
export const labTideSnooze = signal(false);

/** Chrome on demand (labs.chromeond): after sustained typing or reading in a pane, at that pane's pace, the top band settles into a seam; the window's buttons stay in a corner tab. */
export const labChromeOnDemand = signal(false);

/** Phone as a remote hand (mobile.html#remote-hand): the paired phone's pad drives the person's own second cursor inside Mini (state/remoteHandStore.ts). */
export const labRemoteHand = signal(false);

/** Circle it (labs.circleit): with a pen, a loop, strike, arrow or scribble over a pane is read as a command on what is under it, confirmed before it acts. */
export const labCircleIt = signal(false);

export const labBaton = signal(false);

/** Tab for the desk (labs.desktab): after the same move twice, the third shows as a ghost where it would land; Tab does it once. */
export const labDeskTab = signal(false);

/** Standing in the Commons, the flat fallback (labs.commons): the panes on screen stand around you as cards; the one you face is the focused pane (state/commonsStore.ts). */
export const labCommons = signal(false);

/** Pointer tail (labs.pointertail): while the window is focused, what is running follows the pointer (or the caret) as a small tail; hold it for Stop and Steer (state/pointerTailStore.ts). */
export const labPointerTail = signal(false);

/** Cue sheet (labs.cuesheet): a meeting as a run of cues for your own desk, per Room; Next cue arranges the panes (state/cueSheetStore.ts). */
export const labCueSheet = signal(false);

/** Rooms that drift (labs.drift): the Room list can be ordered by Pull, rooms that need you or that you keep coming back to first, each moved row saying why. */
export const labDrift = signal(false);

/** What needs you, first (labs.attention): sidebar rows that wait on you, then finished rows you have not seen, then rows still working rise to the top; the unread dot stays until the row was really seen (state/attentionStore.ts). */
export const labAttention = signal(false);

/** One island as a controller (labs.islandcc): press and hold the island (or hold Enter on it) for a small control centre: Mic, Do Not Disturb, Presenting and Pause all (state/islandControlsStore.ts). */
export const labIslandControls = signal(false);

/** The run on the phone (labs.runcard): the Mac publishes a card for each running Agent run to the paired phone, with Stop and Steer chips (state/runCardStore.ts). */
export const labRunCard = signal(false);

/** Today on your phone (labs.phonetoday): the computer gives the paired phone the next events and what is due today, to tick there (state/phoneTodayStore.ts). */
export const labPhoneToday = signal(false);

/** A street, not a store (labs.street): Library › Apps as a street of shopfronts, approved apps on the high street (pages/library/Street.tsx). */
export const labStreet = signal(false);

/** The shell at phone widths (labs.phoneshell): under 520 px one pane at a time, Rooms and the sidebar as sheets, and a one-thumb fan of the focused pane's commands (state/phoneShell.ts). */
export const labPhoneShell = signal(false);

/** Blocked or yanked, in words (labs.libblocked): a Library card for a blocked or yanked app says who did it and when, and a plain line replaces Get (pages/library/blockLine.ts). */
export const labLibBlocked = signal(false);

/** Add-on performance warning (labs.addonperf): three or more add-on frames open in one app show a quiet warning in its settings and Library sheet (pages/library/AddOnLoad.tsx). */
export const labAddonPerf = signal(false);
/** Engine per site, in Settings (labs.enginesites): Settings › Browser engine lists the Browser's per-site engine rules with Remove, reading the Browser's own storage with a Browser token (pages/settings/engineSites.ts). */
export const labEngineSites = signal(false);
/** Closed tabs in the sidebar (labs.closedtabs, flows TAB-33 and TAB-11): the shell lists today's closed tabs and tells Browser frames to publish them (frame/closedTabsBrowser.ts). Off: neither. */
export const labClosedTabs = signal(false);
/** Roll back a new version (labs.librollback, flow LIB-10): an app on probation shows Roll back in the Library (pages/library/ProbationNotes.tsx). Off: the note only. */
export const labLibRollBack = signal(false);
/** Where things went (labs.wentto): which app a note, a task or an event was sent to, on this device, so what was made can be opened from it (state/wentTo.ts). */
export const labWentTo = signal(false);

/** Send to another project (labs.sendplace): "Another project…" in the "Send to…" window (frame/sendElsewhere.ts). */
export const labSendPlace = signal(false);

/** Typed fields in app settings (labs.typedfields, flow SET-34): an app setting of type json is edited as JSON with its parse error, and a number with min and max shows its range ("2 to 60") and is checked against it (pages/library/AppSettings.tsx). Off: a number is a plain field (the host still checks its range), and a json setting is named but not edited. */
export const labTypedFields = signal(false);

/** Projects (labs.projects): named groups of things from any app, in the sidebar (state/projectsStore.ts; docs/design/projects.md). Off: none is shown, and what was saved is kept. */
export const labProjects = signal(false);
/** A project keeps its own files and terminals (labs.projectdesk): the Editor and Terminal keep their tabs apart by project (frame/projectDeskFrames.ts). Off: neither hears of it, and every tab is in one row as before. */
export const labProjectDesk = signal(false);
/** Events in projects (labs.projectEvents): a project can hold events of Schedule, listed by when they are next (state/projectEvents.ts; docs/design/projects.md, "Events"). Off: they are neither offered, shown nor counted, and what was saved is kept. */
export const labProjectEvents = signal(false);
/** Your events from other workspaces (labs.otherSchedules): Schedule shows the person's own events of their other workspaces beside this one's (frame/otherScheduleFrames.ts; docs/design/other-schedules.md). Off: nothing is read or told. */
export const labOtherSchedules = signal(false);
/** Pages across workspaces (labs.pagesacross): move tabs to another workspace, and look for a page in the others when asked (state/pagesAcross.ts; docs/design/pages-across-workspaces.md). Off: neither is offered and no other workspace is asked anything. */
export const labPagesAcross = signal(false);
/** Preview cards for tabs (labs.tabcards): a tab row at rest in the sidebar opens a small card with its title, site and picture. Off: the row's own title only. */
export const labTabCards = signal(false);
/** Live cards for websites (labs.sitecards): resting on a web tab shows a card of facts from its open page, made by the person or ready-made (frame/sidebar/siteCard.tsx; docs/design/live-cards.md). Off: no page is read for a card. */
export const labSiteCards = signal(false);
/** Drag a file into another app (labs.filedrag): what is dragged out of Files may be dropped on another open pane that takes it (state/fileCarry.ts). Off: a file moves within Files only. */
export const labFileDrag = signal(false);
/** Live pieces (labs.pieces): working parts of web pages in a small window, the sidebar or on another site's page (frame/piecesBrowser.ts; docs/design/live-pieces.md). Off: none is offered or opened. */
export const labPieces = signal(false);
/** Make an app from this (labs.makeapp): a note, a table, a task, an event, a file or a page opens Builder with what it holds (frame/makeApp.ts; docs/design/cross-app-flow.md). Off: no app offers it and nothing is handed over. */
export const labMakeApp = signal(false);
/** Molt (labs.molt): an open app that gets a new version changes in place, under a ripple, without a blank pane. */
export const labMolt = signal(false);
/** Unfold (labs.unfold): Mini opens with its glass flower rising to the middle of the screen and unfolding into the window (state/unfold.ts, frame/unfold.css). */
export const labUnfold = signal(false);
/** Tilt (labs.tilt): pinned tiles in the launcher lean toward the pointer with a soft glare and spring back (frame/launcher/tilt.ts). */
export const labTilt = signal(false);
/** Screen pictures on Windows (labs.winpicture): the + of the menu bar window's box offers a picture of a window, a part of the screen or the whole screen on Windows too (state/screenPictureLab.ts). Off: files and what you copied, as without it. macOS and Linux do not ask it. */
export const labWinPicture = signal(false);
/** Fledge (labs.fledge): a pane's menu has Open as an app, which gives the app its own window and its own icon in the Dock, taskbar or launcher (state/fledge.ts; docs/design/fledge.md). Desktop app only. */
export const labFledge = signal(false);
/** Widgets at a glance (labs.widgetglance): one key opens every sidebar and top bar widget as a sheet of cards (state/widgetGlance.ts). Off: the key is left alone. */
export const labWidgetGlance = signal(false);
/** Your work across workspaces (labs.acrossDay): the home page shows the rest of today and what is the person's to do in every workspace (state/acrossDayStore.ts). Off: nothing is read. */
export const labAcrossDay = signal(false);
/** Keep things on Home (labs.keptOnHome): the person's own list on the home page, from any app and workspace (state/homeKeptStore.ts). Off: it is hidden, and what is kept stays kept. */
export const labKeptOnHome = signal(false);
/** Keep a widget on screen (labs.keepwidget): a widget's menu floats its card over whatever app is open (state/keptWidgets.ts, frame/KeptWidgets.tsx). Off: no menu offers it and no card shows; the ones kept wait in the setting. */
export const labKeepWidget = signal(false);

/** Sites that wait while you focus (labs.siteswait): during a focus block the Browser keeps the sites the person chose in Focus for later (frame/sitesWait.ts tells both apps). Off: neither hears of it. */
export const labSitesWait = signal(false);
/** Open links together (labs.openlinks): the links of a note or a meeting open as one tab group that knows the way back; the shell tells the apps that share it (frame/openLinksApps.ts; docs/design/open-links.md). Off: no app offers it. */
export const labOpenLinks = signal(false);
