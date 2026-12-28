// Validation of messages that arrive from app iframes (CONTRACT § 5). Pure: callers pass in the expected source.
// Anything that fails validation is dropped silently, an app can never crash the shell with a malformed message.
import * as MINI from "@mini/types/appIds";
import { COLLAB_ROLES, LASSO_RUN_ACTIONS, ROOM_ASK_ID_MAX, ROOM_ASK_TEXT_MAX, ROOM_PASTE_TEXT_MAX, SUGGESTION_OPS, type ApprovalRequest, type CollabRole, type Context, type LassoRunAction, type QuestionAnswer, type Slot, type SuggestionOp } from "@mini/types";
import { readBesideItem, type BesideItem } from "@mini/sdk/besideItem";
import { parseLinkMessage, type LinkIn } from "@mini/sdk/link";
import { parseAddTo, type SelectionAddTo } from "@mini/sdk/selection";
import { isIslandHoldPhase, type IslandHoldPhase } from "@mini/sdk/island";
import { parseModeRequest, type TakeoverMode } from "./island";
import type { EngineActionRequest, TabDragState } from "@mini/types";
import { parseEngineAction } from "./engineActions";
import { parseTabDrag } from "./tabDrop";
import { outsideUrl } from "./openOutside";
import { ADD_ON_DATA_MAX } from "@mini/types/extensionPoints";
import { parseMicMessage, type MicMessage } from "./mic";
import { parseToolbarState, type ToolbarState } from "@mini/types/toolbar";
import { isChromeAct, isDismissBy, isGlideAct, isHyperCode, isShellKey, type ChromeAct, type DismissBy, type GlideAct, type ShellKey, isLabKey, isRunName, type LabKey } from "@mini/types/shellKeys";
import { LAYOUT_EDIT_APP_TYPES, LAYOUT_EDIT_KEYS, LIMITS as EDIT_LIMITS, isAutoRegion, isRegionId, sanitizeOverride, type LayoutEditFromApp, type RegionInfo, type Sides } from "@mini/types/layoutEdit";
import { isSiteKey, type SiteLayoutFromBrowser } from "./layoutEditSites";
import { parseSurfaceMessage, type SurfaceMessage } from "@mini/types/oneSurface";
import { parseLinkOpen, parseLinksOf } from "@mini/types/links";
import { parseSeamChanged, parseSeamCrossed, parseSeamLifted, parseSeamPlace, type SeamCrossedKind, type SeamCrossedVia, type SeamLiftedVia, type SeamPlace } from "@mini/types/seam";
import { parsePointFocusedMessage, parsePointHoldMessage, parsePointPartMessage, parsePointPartsMessage, parseShellKeyPoint, type PointFocusedMessage, type PointHoldMessage, type PointPartMessage, type PointPartsMessage, type ShellKeyPoint } from "@mini/types/pointParts";
import { parseBarFillShown, type BarFillShownMessage } from "@mini/types/barFill";
import { parseBarPreviewShown, type BarPreviewShownMessage } from "@mini/types/barPreview";
import { parseHandDoneMessage, parseHandTargetMessage, type HandDoneMessage, type HandTargetMessage } from "@mini/types/remoteHand";
import { parsePagesInto, parseRowsInto, type PagesInto, type RowsInto } from "@mini/types/pageDrop";
import { parseAccept, parseCarriedFiles, parseFilesInto, type CarriedFile, type FilesInto } from "@mini/types/fileDrop";
import { parsePhonePad, type PhonePad } from "@mini/types/phonePad";
import { isPinId, parsePinWhat, type PinWhat } from "@mini/types/appPins";
import { isAppId, isFieldName, isRecordId, parseAppFields, type AppFieldValue } from "@mini/types/appRecords";
import { parseWorkAsk, type WorkAsk } from "@mini/types/moveWork";
import { LOOK_ROOM, PLACE_ROOM, TAKE_LINE_MAX, TAKE_LINES_MAX, TAKE_NAMED_BYTES_MAX, TAKE_PARAMS_BYTES_MAX, TAKE_SHAPE_BYTES_MAX, TAKE_TITLE_MAX, type TakeAsk, type TakeWhat } from "@mini/types/places";
import { SHARED_ASKS, parseDid, parseHandNote, parseRecordFields, parseSharedItem, parseSharedKey, parseSharedTo, parseShownItem, type RecordFields, type SharedAsk, type SharedItem, type SharedTo, type ShownItem } from "@mini/types/sharedItem";
import { pickTitle } from "@mini/types/sharedPick";
import { parseRecordRefs, RECORD_LIMITS, type RecordRef } from "@mini/types/recordCard";
import { parseInkStroke, type InkStrokeMessage } from "@mini/types/ink";
import { parseTailAt, type TailAtMessage } from "@mini/types/tail";
import { isSwipeDir, type SwipeDir } from "@mini/types/swipes";
import { ACTION_DID, parseActionDid, type ActionDid } from "@mini/types/actionDid";
import { FIRST_DONE, parseFirstDone, type FirstDoneMessage } from "@mini/types/firstDone";
import { ENV_PROPOSED, envProposalOf, type EnvProposal } from "@mini/types/projectEnv";
import { NAMES_ASKED, PAIR_ASKED } from "@mini/types/projectNames";
import { BOARD_ASK, BOARD_MADE, parseBoardId } from "@mini/types/projectBoard";
import { CONTACT_ASKED, type ContactAsk, parseContactAsk } from "@mini/types/contactPick";
import { PLACE_ASKED, PLACE_COPIED, PLACE_SHOW, PLACE_UNDONE, type PlaceAsk, type PlaceCopied, isPlaceId, parsePlaceAsk, parsePlaceCopied, parsePlaceUndone } from "@mini/types/placeCopy";
import { CARRY_SAID, PICK_ASKED, parsePick, parsePickItems, type PickAsk, type PickItem } from "@mini/types/projectPick";
import { GRAVITY_FRONT, parseGravityFront, type GravityFrontMessage } from "./gravityFrontMsg";
import { GRAVITY_SOON, parseGravitySoon, type GravitySoonMessage } from "./gravitySoonMsg";
import { GRAVITY_PLACE, parseGravityPlace, type GravityPlaceMessage } from "./gravityPlacePaneMsg";
import { OTHERS_ASKED, OTHERS_OPEN, parseOthersAsked, parseOthersOpen, type OthersAskedMessage, type OthersOpenMessage } from "./otherSchedulesMsg";
import { cleanStatus, dayStart, parseCover } from "@mini/types/teamStatus";
import { type ClearRect, parseKeepClear } from "./keepClear";
import { GRAVITY_SPOTS, parseGravitySpots, type GravitySpotsMessage } from "./gravitySpotsMsg";

export interface FrameCommandReply {
  output?: unknown;
  error?: { code?: string; message?: string };
  /** A registered SDK handler returned this error. Older SDKs leave this unset. */
  handled?: true;
}

export type AppMessage =
  /**
   * `doc`: the SDK's token for its document, the same in every repeat of its `hello`. `handoff: 1`: the SDK completes
   * pop-out handoffs explicitly (state/popHandoff.ts). Both absent from older SDKs.
   */
  | { type: "hello"; id?: string; doc?: string; handoff?: 1; bundle?: 1 }
  /** The document finished applying its init's pop-out handoff `handoff` (`init.view.handoff`). */
  | { type: "handoff.done"; handoff: string; ok: boolean }
  /** The document's handoff completion consumer came (`complete: true`) or went after its `hello`. */
  | { type: "handoff.mode"; complete: boolean }
  | ({ type: "ui/engineAction"; id: string } & EngineActionRequest)
  | ({ type: "ui/tabDrag"; end?: { x: number; y: number; unhandled: boolean } } & TabDragState)
  | { type: "setTitle"; title: string; subtitle?: string }
  /** The sidebar row this view shows now, or null (state/viewRows.ts). */
  | { type: "sidebar.shows"; id: string | null }
  /** The item this view shows that teammates can open too, or null (state/sharedItems.ts). */
  | { type: "shared.show"; item: ShownItem | null }
  /** The item this view shows that can be linked to items of other apps, for this person alone (state/linkedItems.ts). */
  | { type: "shared.linkable"; item: SharedItem | null }
  /** Open "Linked items" for it, on the search when `add`. */
  | { type: "shared.linked"; add?: true }
  /** The person changed the item on show, or the one named here (a row of a list). `whole`: that one is the whole workspace's, also in a project. */
  | { type: "shared.did"; words?: string; item?: SharedItem; whole?: true }
  /** The person took back an item of theirs: it is no longer shared with this team (state/takenBack.ts). `under`: so
   *  are all the app's items whose keys start with `key`. */
  | { type: "shared.gone"; key: string; under?: true }
  /** Its app asks for the item's discussion, or to hand it to a teammate. */
  | { type: "shared.ask"; act: SharedAsk; /** Whom to hand it to, as the app has it. */ to?: SharedTo; /** What the hand-over's note starts with. */ note?: string }
  /** Open Mini's own window for who can do what with the records this app shares, which are kept under its sharing key. */
  | { type: "shared.roles"; key: string }
  /** Open an item in the app it belongs to: the app gets the key and nothing else. */
  | { type: "shared.open"; app: string; key: string; context?: Context }
  /** The person chooses one of the team's items for the app: opens the shell's own list (frame/itemPickFrames.ts). */
  | { type: "shared.pick"; id: string; title?: string }
  /** One of Mini's own apps changes a record that a made app shares with the workspace (state/madeRecords.ts). */
  | { type: "shared.set"; id: string; app: string; key: string; fields: RecordFields; expect?: RecordFields }
  /** One of Mini's own apps shows such records as cards, or looks for some (state/recordCards.ts). */
  | { type: "shared.look"; id: string; items: RecordRef[] }
  | { type: "shared.find"; id: string; query: string; limit: number }
  /** What this view shows takes Browser tabs dropped on it, as a board, a note or a chat, or nothing (state/pageTakers.ts). */
  | { type: "pages.into"; into: PagesInto | null; /** The sidebar's other rows it takes too. */ rows?: RowsInto }
  /** What this view shows takes files carried over from Files, and which, or nothing (state/fileCarry.ts). */
  | { type: "files.into"; into: FilesInto; accept: string[] }
  | { type: "files.into"; into: null }
  /** The files the person drags out of Files now, or null when they let go; and which open panes would take some. Read only from Files' own frames (state/fileCarry.ts). */
  | { type: "files.carry"; files: CarriedFile[] | null }
  | { type: "files.offer"; id: string; files: CarriedFile[]; at?: { x: number; y: number } }
  /** What the paired phone shows while this view presents, or null (state/phonePadStore.ts). */
  | { type: "phone.show"; pad: PhonePad | null }
  /** This view marks the team's words, and one was pressed (state/teamWordsStore.ts). */
  | { type: "words.want" }
  /** The host refused this view's token (it is over: the computer slept). Answered with `token.refused.result {re, ok}` (frame/frameToken.ts). */
  | { type: "token.refused"; id: string }
  | { type: "words.open"; word: string }
  | { type: "island"; state: string; text: string; progress?: unknown }
  | { type: "openView"; app?: string; view: string; slot?: Slot; params?: unknown; context?: Context; instance?: string; newInstance?: boolean; undoName?: string; ifOpen?: true; arrive?: "glow"; beside?: true }
  /** The app asks to close its own view (the frame that sent it); the shell decides (AppFrame). */
  | { type: "closeView" }
  /** `secondAction` (added 2026-12-16): a second button beside `action`, only with one and never the same label; a press is
   *  sent back as `toast.action` with its label, exactly as `action`'s is. `copy` (2026-12-25): the person's own words, which nobody
   *  else has any more. Without an `action`, the toast has a button that copies them. */
  | { type: "toast"; text: string; action?: string; secondAction?: string; tone?: "error"; copy?: string }
  | { type: "focus" }
  // One of the shell's reserved global shortcuts, pressed in the frame (@mini/types/shellKeys); the name only, never the key event.
  // With "Mod+," an app that named its parts says whether the pointer points at it, and at which part (`@mini/types/pointParts`).
  | { type: "shell.key"; combo: ShellKey; point?: ShellKeyPoint }
  | { type: "shell.hyper"; code: string }
  // A lab key (the cue sheet's ⌘⇧G, the Commons' ⌘⇧H, the desk's ⌘⇧D) pressed in the frame while the shell keeps it there; the name only (@mini/types/shellKeys).
  | { type: "shell.labkey"; combo: LabKey }
  | { type: "shell.run"; key: string }
  // The Glide chord pressed in the frame while the lab is on (@mini/types/shellKeys): what happened, never the key event.
  | { type: "shell.glide"; act: GlideAct }
  // Escape pressed in the frame, or its page pressed, while the shell asked (`shell.chords {dismiss: true}`): the kind only.
  | { type: "shell.dismiss"; by: DismissBy }
  // Copy as call (labs.copycall): the Dashboard says the show-calls chord or Escape was pressed in its frame (frame/callAgent.ts).
  | { type: "calls.show"; show: boolean }
  // Copy as call (labs.copycall): the Agent asks to put a `mini call` line it shows in ⌘K's bar (frame/callOpen.ts). Runs nothing.
  | { type: "calls.open"; line: string }
  // Copy as call (labs.copycall): the Dashboard says where a pinned tile the shell marked for a pasted line is now, or that it is
  // gone (null); in its frame's own viewport, read only from the frame the shell asked (frame/pastedDash.ts). Runs nothing.
  | { type: "calls.tile"; tile: string; rect: { x: number; y: number; w: number; h: number } | null }
  // Chrome on demand (labs.chromeond): typing or reading in the frame, or a way back to the band pressed there; the kind only (@mini/types/shellKeys).
  | { type: "shell.busy"; act: ChromeAct }
  // A pane or room swipe over the frame while the phone or tablet shell asked (`shell.swipes {watch: true}`); the direction only (@mini/types/swipes).
  | { type: "shell.swipe"; dir: SwipeDir }
  /** Circle it (labs.circleit): part of a pen stroke in the frame, points in its viewport only (`@mini/types/ink`, CONTRACT § 5 "Ink"). */
  | InkStrokeMessage
  /** Pointer tail (labs.pointertail): where the pointer or the caret is in the frame, or that it left, or Shift+Escape there; positions only (`@mini/types/tail`). */
  | TailAtMessage
  | { type: "requestRect"; id?: string }
  | { type: "webview.bounds"; pageId: string; fillWidth?: boolean; bounds: { x: number; y: number; w: number; h: number }; radius?: number }
  | { type: "webview.bounds.clear"; pageId?: string }
  /** Live pieces (labs.pieces; frame/piecesBrowser.ts): how many the sidebar has and how tall they are, a piece's own height, an address for a tab, or that its window can go. Read from the Browser's frames only. */
  | { type: "pieces"; side?: number; height?: number; open?: { url: string; profile?: string }; close?: true }
  | { type: "occlude"; on: boolean }
  | { type: "keepClear"; rects: ClearRect[] }
  /** Living seams: something was pasted or dropped into the app from outside it, kinds only (`@mini/types/seam`, CONTRACT § 5). */
  | { type: "seam.crossed"; kind: SeamCrossedKind; via: SeamCrossedVia; landing?: string }
  /** Living seams: this frame copied something or started (or ended) a drag; nothing about what (`@mini/types/seam`, CONTRACT § 5). */
  | { type: "seam.lifted"; via: SeamLiftedVia; ended: boolean; place?: SeamPlace; source?: string }
  /** Living seams: the passage a lift named with `source` changed in the app since; nothing about how (`@mini/types/seam`). */
  | { type: "seam.changed"; source: string }
  /**
   * Recipes by doing (labs): the person just ran one of this app's own declared actions from its own screen, the action's id and
   * its input only (`@mini/types/actionDid`, CONTRACT § 5). Kept only while a recipe is being recorded (state/recdoStore.ts).
   */
  | ({ type: "action.did" } & ActionDid)
  /** The person finished their first real thing in this app, so one next step may be offered (frame/nextSteps.ts, `@mini/types/firstDone`). */
  | ({ type: "first.done" } & FirstDoneMessage)
  /** One surface (labs): an item in this app is the same object as an item in another app (`@mini/types/oneSurface`, CONTRACT § 5). */
  | SurfaceMessage
  /** Change it by pointing: the app's named part under the point the shell asked about (`@mini/types/pointParts`, CONTRACT § 5). */
  | PointPartMessage
  /** Change it by pointing, keyboard reach: every named part on screen, answering the shell's `point.list` (CONTRACT § 5). */
  | PointPartsMessage
  /** Change it by pointing on touch: two fingers held still over the frame, and the named part between them (CONTRACT § 5). */
  | PointHoldMessage
  /** Change it by pointing, "Change this…": the named part that holds keyboard focus, answering the shell's `point.focus` (CONTRACT § 5). */
  | PointFocusedMessage
  /** Gravity (labs): what the note open in a Notes pane links to, ids and web addresses only (state/gravityFrontMsg.ts). */
  | GravityFrontMessage
  /** Gravity (labs): the events on now or soon in Schedule and the pages they link to, ids and web addresses only (state/gravitySoonMsg.ts). */
  | GravitySoonMessage
  /** Gravity (labs): the pinned item a Notes, Editor or Reader pane shows, its row id only (state/gravityPlacePaneMsg.ts). */
  | GravityPlaceMessage
  /** Gravity (labs): how far down its page each place the Browser keeps is, a coarse share only (state/gravitySpotsMsg.ts). */
  | GravitySpotsMessage
  /** Your events from other workspaces (labs): the days a Schedule view shows, and a press on "Open in …" (state/otherSchedulesMsg.ts). */
  | OthersAskedMessage
  | OthersOpenMessage
  /** Kin (labs): a press on a "Found in" or "Cited in" line of the Browser's Highlights rail, the tab and the shell's token only (frame/kinBrowser.ts). */
  | { type: "kin.open"; tabId: string; ref: string }
  /** Projects (labs): the person pressed on an environment the Agent proposed; the shell only opens its sheet with it (frame/projectEnvFrames.ts). */
  | ({ type: "project.environment" } & EnvProposal)
  /** Projects (labs): an app made one of its own things for a project, which goes in once it is listed (frame/projectKeepFrames.ts). */
  | { type: "project.keep"; id: string; project?: string }
  /** Projects (labs): the Agent asks for names in the person's projects (frame/projectNamesFrames.ts). */
  | { type: "project.names"; id: string; project?: string; workspace?: string }
  /** Projects (labs): the person picked a project at the front of the Editor's or Terminal's tabs, null for none (frame/projectDeskFrames.ts). */
  | { type: "project.go"; project: string | null }
  /** Projects (labs): which project each running session of Terminal is of, as pairs (frame/projectSessionFrames.ts). */
  | { type: "project.sessions"; sessions: [session: string, project: string][] }
  /** Projects (labs): Terminal asks for the project's variables in a session it started (frame/projectSessionFrames.ts). */
  | { type: "project.vars"; session: string; project: string }
  /** Projects (labs): the Agent asks whether a chat in one project may ask another (frame/projectNamesFrames.ts). */
  | { type: "project.ask"; id: string; chat: string; project: string; workspace?: string; allow?: true }
  /** Projects (labs): the person made a board in Canvas; it joins the project the window is in (frame/projectBoardFrames.ts). */
  | { type: "project.board.made"; board: string }
  | { type: "project.board.ask"; name?: string }
  /** Projects (labs): the person pressed "Add to project…" in an app, on these things of its own (frame/projectPickFrames.ts). */
  | ({ type: "project.pick" } & PickAsk)
  /** The person pressed "Choose from People" in an app: opens the shell's own list of their contacts (frame/contactPickFrames.ts). */
  | ({ type: "contact.pick" } & ContactAsk)
  /** Projects (labs): what a drag that started in an app's list stands for; no items when it is over (frame/projectPickFrames.ts). */
  | { type: "project.carry"; items: PickItem[] }
  /** Copy to another workspace (labs): the person pressed it in Files; the shell only asks where to (frame/placeCopyFrames.ts). */
  | ({ type: "place.pick" } & PlaceAsk)
  /** Copy to another workspace (labs): what Files made in the workspace it was handed, for a project there. */
  | ({ type: "place.copied" } & PlaceCopied)
  /** Copy to another workspace (labs): an Undo put these in that workspace's Trash. */
  | { type: "place.undone"; id: string; paths: string[] }
  /** Copy to another workspace (labs): the person pressed Show after a copy. */
  | { type: "place.show"; id: string }
  /** Stain (labs): a press on a mark in a Notes or Editor Preview, the value and site the shell told that frame (frame/stainNotes.ts). */
  | { type: "stain.show"; value: string; origin: string }
  /** Stain (labs, round one hundred and one): the Agent's memory sheet forgot a value it put into Mini; the relays ask again (frame/stainNotes.ts). */
  | { type: "stain.forgot" }
  /** Kin (labs): the person renamed a file or folder in Files' own Rename dialog, its workspace paths only (frame/kinMoves.ts). */
  | { type: "files.moved"; from: string; to: string }
  /** The bar knows the pane: whether the app drew the dry run the shell asked for (`@mini/types/barPreview`, CONTRACT § 5). */
  | BarPreviewShownMessage
  | BarFillShownMessage
  /** Phone as a remote hand (labs): what a remote click would reach, answering the shell's `hand.at` (`@mini/types/remoteHand`, CONTRACT § 5). */
  | HandTargetMessage
  /** Phone as a remote hand (labs): what the frame's press did, answering the shell's `hand.press`. */
  | HandDoneMessage
  | { type: "selection"; text: string; rect?: { x: number; y: number; w: number; h: number }; editable?: boolean; url?: string; title?: string; private?: boolean; place?: SeamPlace; whereFrom?: boolean; addTo?: SelectionAddTo }
  /** Flow BRW-21: the Browser's right-click menu ran one of the Lasso card's text shortcuts (the shell acts on it only from the Browser's frame). */
  | { type: "lasso.run"; action: LassoRunAction; text: string; rect?: { x: number; y: number; w: number; h: number }; url?: string; title?: string }
  /** Liquid Glass: the app's `data-glass` elements, in its viewport (state/glassBridge.ts, CONTRACT § 5). */
  | { type: "glass.panels"; panels: GlassPanelReport[] }
  | { type: "contextMenu"; id?: string; items: MenuSpec[]; x?: number; y?: number }
  | ({ type: "commandResult"; re: string } & FrameCommandReply)
  /** Where this app's own item went (`mini.links`, labs; CONTRACT § 3.8 "Went to"): by the item's ids, and one opened by its handle. */
  | { type: "links.of"; id: string; ids: string[] }
  | { type: "links.open"; handle: string }
  | { type: "intent.send"; id: string; intent: string; data: Record<string, unknown>; choose: boolean; /** The app it answers (`answers`, state/intents.ts); "" when what was named is no app id. */ replyTo?: string; /** The app the pressed button names. */ to?: string; place?: SeamPlace; /** A view this opens comes beside the app, as `openView` has it. */ arrive?: "glow" }
  // The Island app (CONTRACT § 5 "Island takeover"). Only that app's frames are acted on: frame/voice/IslandHost.tsx checks the sender.
  | { type: "island.mode"; id?: string; mode: TakeoverMode }
  | { type: "island.dock"; w: number; h: number }
  | { type: "island.act"; op: string; key: string; action?: string }
  | { type: "island.start" }
  /** One island as a controller (labs): the Island app's pill pressed and held, a gesture only (state/islandControlsStore.ts `appHold`). */
  | { type: "island.hold"; phase: IslandHoldPhase }
  // App links (docs/INTEGRATION.md): validated by `@mini/sdk/link`, brokered by state/islandLink.ts.
  | LinkIn
  | { type: "developerMode.ask"; id: string }
  | { type: "open.outside"; id: string; url: string }
  // Add-ons in an app's own menu (frame/addOnsBridge.ts checks the point and the row against the manifests).
  | { type: "addons.menu"; id: string; point: string }
  | { type: "addons.run"; id: string; point: string; item: string; input: unknown }
  // Customs (labs), the crossing: the Agent asks to take the person's question to another Room (state/roomAsk.ts checks the
  // sender, the lab and the Room; only the person's press on the shell's own card switches). Answered with `room.ask.result {re}`.
  // `fresh` (round fifty-nine): start a new chat in that Room with nothing at all, the hub's "Start fresh, no note".
  | { type: "room.ask"; id: string; room: string; text: string; fresh?: true }
  // Customs (labs), a paste from another Room's pane: the Agent asks whether a paste matches text selected while the window was
  // in another Room (state/roomPaste.ts). Answered with `room.paste.result {re, here?, room?}`, never the selected words.
  | { type: "room.paste"; id: string; text: string }
  // What sits beside the Agent's view (state/besideViews.ts): the Agent asks what is on screen next to it, answered
  // with `beside.list.result {re, views}` (ids, titles and a host, no text). A Notes view tells the shell its open note's id and title
  // (`beside.note`, null when none), and any other app the one thing it has open (`beside.item`: kind, ids and title); the shell
  // keeps them in memory only.
  | { type: "beside.list"; id: string }
  | { type: "beside.note"; note: { id: string; title: string } | null }
  | { type: "beside.item"; item: BesideItem | null }
  // An app's own shared room in the person's other places (state/elsewhereStore.ts checks the app, the room, the frame and who may be
  // looking). Answered with `places.count.result {re, count}` and `places.read.result {re, answer}`.
  | { type: "places.count"; id: string }
  | { type: "places.read"; id: string; room: string }
  // One of the app's rooms in one of those places. Answered with `places.look.result {re, answer}`.
  | { type: "places.look"; id: string; context: Context; room: string }
  // One thing of the app's own taken to a place the person chooses in the shell's dialog (state/takeStore.ts). Answered with
  // `places.take.result {re, answer}`.
  | ({ type: "places.take"; id: string } & TakeAsk)
  // The records apps made in Builder share with the workspace, for the apps of Mini that show them together (state/appRecords.ts checks the
  // app and the place). Answered with `appRecords.kinds.result {re, kinds}`, `.read.result {re, read}` and `.change.result {re, answer}`.
  | { type: "appRecords.kinds"; id: string }
  | { type: "appRecords.read"; id: string; app: string; table: string }
  | { type: "appRecords.change"; id: string; app: string; table: string; record: string; fields: Record<string, AppFieldValue>; expect?: Record<string, AppFieldValue> }
  // A list or a number from one of those apps on the page of the project in `context` (state/projectPins.ts checks the app, the place and
  // the project). Answered with `appPins.read.result {re, read}` and `appPins.change.result {re, answer}`.
  | { type: "appPins.read"; id: string; context: Context }
  | { type: "appPins.change"; id: string; context: Context; add?: PinWhat; remove?: { app: string; id: string } }
  // One thing of the app's own to another workspace (frame/moveWorkFrames.ts checks the app and the frame). Answered with
  // `work.move.result {re, ok}`.
  | ({ type: "work.move"; id: string } & WorkAsk)
  // Widget suggestions (AK10): an app suggests one of its widgets (`mini.widgets.suggest`, answered with `widgets.suggest.result`); the
  // Dashboard's shelf tells the shell what the person pressed and whether it is on screen.
  | { type: "widgets.suggest"; id: string; widget: string; reason: string; until?: number; level?: string }
  | { type: "suggestion.act"; card: string; op: SuggestionOp }
  | { type: "suggestions.watch"; visible: boolean }
  // Dashboard that writes itself (labs.dashwrite): the Dashboard's "Forget what it noticed"; the shell checks the sender is the Dashboard.
  | { type: "dashwrite.clear" }
  | { type: "widget.place"; target: "sidebar" | "gallery"; app: string; widget: string; size: "s" | "m" | "l" | "xl" }
  // An app's own thread (the Agent's question and request cards): `request.review` only opens the shell's review dialog;
  // `question.answer` answers or cancels a `question` that app asked (checked by `questionDecision`), answered with
  // `question.answer.result {re}` when it has an id. Nothing else (permissions, actions, installs, credentials) is decided.
  | { type: "request.review"; requestId: string }
  | QuestionAnswerMsg
  // Collaborative rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.5): the scope question, the same-device
  // relay (the payload is not interpreted, only capped), the room's status for the pill, the personal-copy switch.
  | { type: "collab.scope.get"; id: string }
  | { type: "collab.local"; room: string; scopeKey: string; payload: Record<string, unknown> }
  | ({ type: "collab.status" } & CollabStatusReport)
  | { type: "collab.mode"; mode: "personal" | "team" }
  | { type: "collab.who"; item?: string; ask?: true }
  | { type: "collab.away"; from: string; to: string; words?: string; cover?: { id: string; name: string } }
  | { type: "collab.keeps"; room: string; waiting: number }
  // A sandboxed app speaking through the shell's live region (§ 6.3); the shell rate-limits it per frame.
  | { type: "announce"; text: string; priority: "polite" | "assertive" }
  // The app's own page threw after it loaded (an uncaught error or an unhandled rejection); `blank`: nothing is left on the page.
  | { type: "app.error"; kind: "error" | "rejection"; blank: boolean; message: string }
  /** An app made in Builder: its page holds changes that Mini has not stored (`on`), or everything is stored again. */
  | { type: "unsaved"; on: boolean }
  /** An app made in Builder: someone is in the middle of typing in it (`on`), or no more. Only a new version of the app waits for it. */
  | { type: "typing"; on: boolean }
  /**
   * An app made in Builder before 1.8.0 could not save, or not read what it had saved (`reading`). Its page says so to nobody else and
   * does not try again. The one message without `mini: 1`: those pages are in people's Mini as they are.
   */
  | { type: "old.unsaved"; reading: boolean }
  // An app's own navigation bar handed to the top band (docs/design/browser-chrome-in-topbar.md): its state (`null` takes it back), and a
  // keyboard route into the band's address field (⌘L pressed where only the app hears it).
  | { type: "toolbar.state"; state: ToolbarState | null }
  | { type: "toolbar.omnibox"; op: "focus" }
  | { type: "toolbar.page"; op: "focus" | "button" | "shown" | "leave" }
  /** Host event subscriptions multiplexed over the shell's single WebSocket. */
  | { type: "events.sub"; types: string[] }
  | MicMessage
  // The layout editor's in-app runtime (docs/design/layout-editor/DESIGN.md; `parseLayoutEditMessage` below).
  | LayoutEditFromApp
  // Phase 3, websites in the Mini Browser (docs/design/layout-editor/PHASE3.md); the shell acts on them only from the Browser's frame.
  | SiteLayoutFromBrowser;

export interface QuestionAnswerMsg { type: "question.answer"; id?: string; requestId: string; decision: "answer" | "deny"; choiceId?: string; text?: string; done?: true }

export interface CollabStatusPeer { id: string; name: string; role: CollabRole; hue: number; editing?: string }
/** What a room tells the shell about itself (`collab.status`). */
export interface CollabStatusReport { room: string; status: "loading" | "live" | "offline" | "closed"; readOnly: boolean; peers: CollabStatusPeer[]; /** Changes kept on this computer until the Portal takes them. */ waiting?: number }
/** `collab.local`: the serialised payload the shell relays at most; `announce`: the longest sentence; the most peers a pill lists. */
export const COLLAB_LOCAL_MAX = 64 * 1024;
export const ANNOUNCE_MAX = 200;
export const APP_ERROR_MAX = 160;
const COLLAB_PEERS_MAX = 64;
const COLLAB_STATUSES: readonly string[] = ["loading", "live", "offline", "closed"];

export interface MenuSpec { id: string; label: string; icon?: string; danger?: boolean; separator?: boolean; disabled?: boolean }

export const SLOTS: readonly string[] = ["full-page", "pane", "dock", "sidebar-panel", "topbar-island", "window"];
const LIMITS = { title: 200, text: 500, id: 200, items: 30 };
/** An inline answer: the host takes at most 2000 characters of text (it checks again). */
export const ANSWER_LIMITS = { text: 2000, choiceId: 200 };
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
/** Largest intent `data` the shell passes on (serialised JSON); the host checks the shape (CONTRACT § 3.8). */
export const INTENT_DATA_MAX = 3 * 1024 * 1024;
/** The most the Island app may ask for in the band (px). */
export const DOCK_MAX = { w: 560, h: 440 };
const INTENT_NAME = /^[a-z0-9][a-z0-9._-]{1,98}[a-z0-9]$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);
const optStr = (v: unknown, max: number): string | undefined | null => (v === undefined ? undefined : str(v, max) ?? null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** A tab id or a token in `kin.open`: 1 to 200 characters, no control characters. */
const kinToken = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 200 && ![...v].some((ch) => { const c = ch.charCodeAt(0); return c < 0x20 || c === 0x7f; });

/** A value in `stain.show`: 1 to 200 characters, no control characters (as the shell tells them, frame/stainNotes.ts). */
const stainValue = kinToken;
/** A site in `stain.show`: a lower-case host, as the shell tells it. */
const stainOrigin = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9.-]{1,253}$/.test(v);
/**
 * A path in `files.moved`: workspace-relative, 1 to 4096 characters, no control character, and no empty, `.` or `..` part
 * (as Files' `requireSafePath` keeps them).
 */
export const movedPath = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 4096
  && ![...v].some((ch) => { const c = ch.charCodeAt(0); return c < 0x20 || c === 0x7f; })
  && v.split("/").every((part) => part !== "" && part !== "." && part !== "..");

const TAKE_VIEW = /^[A-Za-z][A-Za-z0-9._-]{0,39}$/;
/** One line of an app's text as the shell's own dialog shows it: no control or direction characters, cut to `max` characters. */
const dialogLine = (v: string, max: number): string => [...v.slice(0, max * 4).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim()].slice(0, max).join("");
/** `places.take`'s `what`; null when a field is not what it says. Lines past the ones shown are not read. */
function takeWhat(v: unknown): TakeWhat | null {
  if (!isObj(v) || typeof v.title !== "string") return null;
  const title = dialogLine(v.title, TAKE_TITLE_MAX);
  if (!title || (v.lines !== undefined && !Array.isArray(v.lines)) || (v.count !== undefined && !(Number.isSafeInteger(v.count) && (v.count as number) >= 0))) return null;
  const given = (v.lines ?? []).slice(0, TAKE_LINES_MAX);
  if (!given.every((l) => typeof l === "string")) return null;
  const lines = given.map((l) => dialogLine(l, TAKE_LINE_MAX)).filter(Boolean);
  return { title, ...(lines.length ? { lines } : {}), ...(v.count !== undefined ? { count: v.count as number } : {}) };
}
/** `places.take`'s `params` as the JSON they are, so nothing else travels with them; null when they are no plain object or too large. */
function plainParams(v: unknown, most: number): Record<string, unknown> | null {
  if (Object.prototype.toString.call(v) !== "[object Object]") return null;
  try {
    const json = JSON.stringify(v);
    if (json.length > most || new TextEncoder().encode(json).length > most) return null;
    const plain: unknown = JSON.parse(json);
    return isObj(plain) ? plain : null;
  } catch { return null; }
}

export interface RawEvent { data: unknown; source: unknown; origin: string }

/** The `id` of a request the shell could not parse, when it is one the shell may still answer (the same length limit as a parsed `id`). */
export function rejectedId(d: unknown): string | null {
  return isObj(d) && typeof d.id === "string" && d.id.length > 0 && d.id.length <= LIMITS.id ? d.id : null;
}

/**
 * The `context` of an `openView` (CONTRACT § 5): an object with a non-empty string `workspace` and optional non-empty
 * `account`, `org` and `project` strings. `undefined` when absent, `null` when malformed (the message is dropped).
 */
/**
 * One glass element of an app (`glass.panels`, CONTRACT § 5): its rect in the iframe's viewport CSS pixels, corner
 * radius, drop shadow `depth` (0..=2; absent: 1), optional style and optional `group` (panels of one frame with the
 * same group blend natively). The id and group are the app's own, stable across reports; the shell namespaces both.
 */
export interface GlassPanelReport { id: string; x: number; y: number; w: number; h: number; radius: number; depth: number; style?: "regular" | "clear"; group?: string }

/** At most this many glass panels per app frame (the whole window takes 128). */
export const GLASS_FRAME_MAX = 32;
const GLASS_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
const GLASS_COORD = 100_000;
/** Drop shadow depths, as the native layer takes them (glass.rs `MAX_DEPTH`); absent is the default. */
const GLASS_MAX_DEPTH = 2;
const GLASS_DEFAULT_DEPTH = 0;

/** Validate an app's panel list. Null (the message is dropped) when anything in it is malformed. */
export function parseGlassPanels(v: unknown): GlassPanelReport[] | null {
  if (!Array.isArray(v) || v.length > GLASS_FRAME_MAX) return null;
  const out: GlassPanelReport[] = [];
  const ids = new Set<string>();
  const fin = (n: unknown, lo: number, hi: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;
  for (const p of v as unknown[]) {
    if (!isObj(p)) return null;
    const { id, x, y, w, h, radius, depth, style, group } = p;
    if (typeof id !== "string" || !GLASS_ID.test(id) || ids.has(id)) return null;
    if (!fin(x, -GLASS_COORD, GLASS_COORD) || !fin(y, -GLASS_COORD, GLASS_COORD) || !fin(w, 0, GLASS_COORD) || !fin(h, 0, GLASS_COORD)) return null;
    if (radius !== undefined && !fin(radius, 0, 1_000)) return null;
    if (depth !== undefined && !(fin(depth, 0, GLASS_MAX_DEPTH) && Number.isInteger(depth))) return null;
    if (style !== undefined && style !== "regular" && style !== "clear") return null;
    if (group !== undefined && (typeof group !== "string" || !GLASS_ID.test(group))) return null;
    ids.add(id);
    out.push({ id, x, y, w, h, radius: radius ?? 0, depth: depth ?? GLASS_DEFAULT_DEPTH, ...(style ? { style } : {}), ...(group ? { group } : {}) });
  }
  return out;
}

export function parseOpenContext(v: unknown): Context | undefined | null {
  if (v === undefined) return undefined;
  if (!isObj(v)) return null;
  const workspace = str(v.workspace, LIMITS.id * 2)?.trim();
  if (!workspace) return null;
  const out: Context = { workspace };
  for (const k of ["account", "org", "project"] as const) {
    if (v[k] === undefined || v[k] === null || v[k] === "") continue;
    const s = str(v[k], LIMITS.id)?.trim();
    if (!s) return null;
    out[k] = s;
  }
  return out;
}

/**
 * @param expectedSource the iframe's contentWindow
 * @param hostOrigin allowed in addition to the opaque "null" origin of the sandbox
 */
export function parseAppMessage(ev: RawEvent, expectedSource: unknown, hostOrigin?: string): AppMessage | null {
  if (!expectedSource || ev.source !== expectedSource) return null;
  if (ev.origin !== "null" && ev.origin !== hostOrigin) return null;
  const d = ev.data;
  if (isObj(d) && d.mini === undefined && d.type === "app-storage-error" && typeof d.message === "string") return { type: "old.unsaved", reading: d.message.startsWith("Could not load") };
  if (!isObj(d) || d.mini !== 1 || typeof d.type !== "string") return null;
  // Before the generic `id` check: a layout region id may be up to 400 characters.
  if (d.type.startsWith("layoutEdit.")) return parseLayoutEditMessage(d);
  // Here too: `id` is the row the view shows, and null says it shows none ("New chat"), which the generic check refuses.
  if (d.type === "sidebar.shows") {
    const row = d.id === null ? null : str(d.id, LIMITS.id);
    return row === undefined || row === "" ? null : { type: "sidebar.shows", id: row };
  }
  const id = optStr(d.id, LIMITS.id);
  if (id === null) return null;

  switch (d.type) {
    case "shared.show": {
      const item = d.item === null ? null : parseShownItem(d.item);
      return item || d.item === null ? { type: "shared.show", item } : null;
    }
    case "shared.linkable": {
      const item = d.item === null ? null : parseSharedItem(d.item);
      return item || d.item === null ? { type: "shared.linkable", item } : null;
    }
    case "shared.linked": return { type: "shared.linked", ...(d.add === true ? { add: true as const } : {}) };
    case "pages.into": {
      const into = parsePagesInto(d.into), rows = into ? parseRowsInto(d.rows) : null;
      return into || d.into === null ? { type: "pages.into", into, ...(rows ? { rows } : {}) } : null;
    }
    case "files.into": {
      if (d.into === null) return { type: "files.into", into: null };
      const into = parseFilesInto(d.into), accept = parseAccept(d.accept);
      return into && accept ? { type: "files.into", into, accept } : null;
    }
    case "files.carry": {
      const files = d.files === null ? null : parseCarriedFiles(d.files);
      return files || d.files === null ? { type: "files.carry", files } : null;
    }
    case "files.offer": {
      const files = parseCarriedFiles(d.files), x = isObj(d.at) ? num(d.at.x) : undefined, y = isObj(d.at) ? num(d.at.y) : undefined;
      if (!id || !files || (d.at !== undefined && (x === undefined || y === undefined))) return null;
      return { type: "files.offer", id, files, ...(x !== undefined && y !== undefined ? { at: { x, y } } : {}) };
    }
    case "words.want": return { type: "words.want" };
    case "token.refused": return id ? { type: "token.refused", id } : null; // nothing else is read: the shell knows which token it gave
    case "words.open": return typeof d.word === "string" && d.word.trim() && d.word.length <= 200 ? { type: "words.open", word: d.word } : null;
    case "phone.show": {
      const pad = d.pad === null ? null : parsePhonePad(d.pad);
      return pad || d.pad === null ? { type: "phone.show", pad } : null;
    }
    case "shared.ask": {
      const act = SHARED_ASKS.find((a) => a === d.act);
      const to = act === "handOver" ? parseSharedTo(d.to) : undefined;
      const note = act === "handOver" ? parseHandNote(d.note) : undefined;
      return act ? { type: "shared.ask", act, ...(to ? { to } : {}), ...(note ? { note } : {}) } : null;
    }
    case "shared.roles": return typeof d.key === "string" && /^[a-z0-9]{2,16}$/.test(d.key) ? { type: "shared.roles", key: d.key } : null;
    case "shared.open": {
      const app = str(d.app, LIMITS.id), key = parseSharedKey(d.key), context = parseOpenContext(d.context);
      return app && app !== "core" && key && context !== null ? { type: "shared.open", app, key, ...(context ? { context } : {}) } : null;
    }
    case "shared.pick": { // needs an id (the answer is `shared.picked {re}`); words that cannot be shown read as none
      const title = pickTitle(d.title);
      return id ? { type: "shared.pick", id, ...(title ? { title } : {}) } : null;
    }
    case "shared.set": { // needs an id (the answer is `shared.set.result {re}`)
      const app = str(d.app, LIMITS.id), key = parseSharedKey(d.key), fields = parseRecordFields(d.fields), expect = d.expect === undefined ? undefined : parseRecordFields(d.expect);
      return id && app && key && fields && expect !== null ? { type: "shared.set", id, app, key, fields, ...(expect ? { expect } : {}) } : null;
    }
    case "shared.look": { // needs an id (the answer is `shared.looked {re}`)
      const items = parseRecordRefs(d.items);
      return id && items ? { type: "shared.look", id, items } : null;
    }
    case "shared.find": { // needs an id (the answer is `shared.found {re}`)
      const limit = typeof d.limit === "number" && Number.isInteger(d.limit) ? Math.min(Math.max(1, d.limit), RECORD_LIMITS.found) : RECORD_LIMITS.found;
      return id && typeof d.query === "string" && d.query.length <= RECORD_LIMITS.query ? { type: "shared.find", id, query: d.query, limit } : null;
    }
    case "shared.gone": {
      const key = parseSharedKey(d.key), under = d.key === undefined ? parseSharedKey(d.under) : null;
      return key ? { type: "shared.gone", key } : under ? { type: "shared.gone", key: under, under: true } : null;
    }
    case "shared.did": {
      // Words that cannot be shown read as none: the change still happened.
      const words = parseDid(d.words), item = d.item === undefined ? undefined : parseSharedItem(d.item);
      return item === null ? null : { type: "shared.did", ...(words ? { words } : {}), ...(item ? { item } : {}), ...(item && d.whole === true ? { whole: true as const } : {}) };
    }
    case "ui/engineAction": {
      const request = parseEngineAction(d);
      return id && request ? { type: "ui/engineAction", id, ...request } : null;
    }
    case "ui/tabDrag": {
      if (d.active === false) {
        const end = isObj(d.end) && num(d.end.x) !== undefined && num(d.end.y) !== undefined
          ? { x: d.end.x as number, y: d.end.y as number, unhandled: d.end.unhandled === true } : undefined;
        return { type: "ui/tabDrag", active: false, ...(end ? { end } : {}) };
      }
      const tab = parseTabDrag(d.tab);
      return d.active === true && tab ? { type: "ui/tabDrag", active: true, tab } : null;
    }
    case "hello":
      return {
        type: "hello", id,
        ...(typeof d.doc === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(d.doc) ? { doc: d.doc } : {}),
        ...(d.handoff === 1 ? { handoff: 1 as const } : {}),
        ...(d.bundle === 1 ? { bundle: 1 as const } : {}),
      };
    case "handoff.done":
      return typeof d.handoff === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(d.handoff) ? { type: "handoff.done", handoff: d.handoff, ok: d.ok !== false } : null;
    case "handoff.mode":
      return typeof d.complete === "boolean" ? { type: "handoff.mode", complete: d.complete } : null;
    case "focus":
      return { type: "focus" };
    case "shell.key": {
      if (!isShellKey(d.combo)) return null;
      const point = d.combo === "Mod+," ? parseShellKeyPoint(d.point) : null;
      return point ? { type: "shell.key", combo: d.combo, point } : { type: "shell.key", combo: d.combo };
    }
    case "shell.hyper":
      return isHyperCode(d.code) ? { type: "shell.hyper", code: d.code } : null;
    case "shell.labkey": // read only while the key's lab is on and the shell keeps it in that app (frame/labKeys.ts)
      return isLabKey(d.combo) ? { type: "shell.labkey", combo: d.combo } : null;
    case "shell.run": // a name only; read for a key the shell kept in that app, and only while that frame has the keyboard (frame/runKeys.ts)
      return isRunName(d.key) ? { type: "shell.run", key: d.key } : null;
    case "shell.glide":
      return isGlideAct(d.act) ? { type: "shell.glide", act: d.act } : null;
    case "shell.dismiss":
      return isDismissBy(d.by) ? { type: "shell.dismiss", by: d.by } : null;
    case "calls.show":
      return typeof d.show === "boolean" ? { type: "calls.show", show: d.show } : null;
    case "calls.open": // the same limit as the palette's MAX_CALL_LINE; read only with the lab on, from the Agent with the keyboard
      return typeof d.line === "string" && d.line.length <= 16_384 && d.line.trim() ? { type: "calls.open", line: d.line } : null;
    case "calls.tile": {
      if (typeof d.tile !== "string" || !d.tile || d.tile.length > 100) return null;
      if (d.rect === null) return { type: "calls.tile", tile: d.tile, rect: null };
      const r = d.rect as Record<string, unknown> | undefined;
      const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 100_000;
      if (!r || typeof r !== "object" || !num(r.x) || !num(r.y) || !num(r.w) || !num(r.h) || (r.w as number) < 0 || (r.h as number) < 0) return null;
      return { type: "calls.tile", tile: d.tile, rect: { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number } };
    }
    case "shell.busy":
      return isChromeAct(d.act) ? { type: "shell.busy", act: d.act } : null;
    case "shell.swipe": // read only while the phone or tablet shell is on and from a pane on screen (frame/frameSwipes.ts)
      return isSwipeDir(d.dir) ? { type: "shell.swipe", dir: d.dir } : null;
    case "ink.stroke": // Circle it (labs): a pen stroke's points, checked here, read only with the lab on (state/circleitStore.ts)
      return parseInkStroke(d);
    case "tail.at": // Pointer tail (labs): a position, a caret box, out or unfurl, checked here, read only with the lab on (state/pointerTailStore.ts)
      return parseTailAt(d);
    case "requestRect":
      return { type: "requestRect", id };
    case "webview.bounds": {
      const pageId = typeof d.pageId === "string" && d.pageId.length > 0 && d.pageId.length <= 128 ? d.pageId : null;
      const b = d.bounds as Record<string, unknown> | undefined;
      if (!pageId || !b || typeof b !== "object") return null;
      const x = Number(b.x), y = Number(b.y), w = Number(b.w), h = Number(b.h);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
      const radius = typeof d.radius === "number" && Number.isFinite(d.radius) ? d.radius : undefined;
      return { type: "webview.bounds", pageId, ...(d.fillWidth === true ? { fillWidth: true } : {}), bounds: { x, y, w, h }, ...(radius !== undefined ? { radius } : {}) };
    }
    case "webview.bounds.clear":
      if (d.pageId === undefined) return { type: "webview.bounds.clear" };
      return typeof d.pageId === "string" && d.pageId.length > 0 && d.pageId.length <= 128
        ? { type: "webview.bounds.clear", pageId: d.pageId } : null;
    case "pieces": {
      const n = (v: unknown, most: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(most, Math.ceil(v)) : undefined);
      const o = isObj(d.open) ? d.open : undefined, url = o ? str(o.url, 8192) : null, side = n(d.side, 4), height = n(d.height, 2000);
      if (o && (!url || !/^https?:\/\//i.test(url))) return null;
      const profile = o ? str(o.profile, 80) : null;
      return { type: "pieces", ...(side !== undefined ? { side } : {}), ...(height !== undefined ? { height } : {}), ...(url ? { open: { url, ...(profile ? { profile } : {}) } } : {}), ...(d.close === true ? { close: true as const } : {}) };
    }
    case "occlude": // pop-up room over the app's native pages (CONTRACT § 5)
      return typeof d.on === "boolean" ? { type: "occlude", on: d.on } : null;
    case "keepClear": { // where the person types: the shell's toasts stay off it (state/keepClear.ts)
      const rects = parseKeepClear(d.rects);
      return rects ? { type: "keepClear", rects } : null;
    }
    case "seam.crossed": { // Living seams: the kind of thing that arrived and how, never the thing (CONTRACT § 5, "Seam crossings")
      const c = parseSeamCrossed(d);
      return c ? { type: "seam.crossed", ...c } : null;
    }
    case "seam.lifted": { // Living seams: this frame copied or started a drag, so a paste or drop elsewhere may have come from it
      const l = parseSeamLifted(d);
      return l ? { type: "seam.lifted", ...l } : null;
    }
    case "seam.changed": { // Living seams: what a lift named with a source token changed where it came from; the token only
      const c = parseSeamChanged(d);
      return c ? { type: "seam.changed", ...c } : null;
    }
    case ACTION_DID: { // Recipes by doing (labs): an action the person ran in the app's own screen; checked here, kept only while recording
      const m = parseActionDid(d);
      return m ? { type: "action.did", ...m } : null;
    }
    case FIRST_DONE: {
      const m = parseFirstDone(d);
      return m ? { type: "first.done", ...m } : null;
    }
    case "surface.hello": case "surface.put": case "surface.edit": case "surface.seen": case "surface.unlink": case "surface.open": case "surface.restore": case "surface.long": case "surface.choose":
      return parseSurfaceMessage(d); // One surface (labs): checked here, acted on only with the lab on (state/oneSurfaceStore.ts)
    case "point.part": // the named part under a `point.at` (CONTRACT § 5, "Pointing at an app's parts"); only read while pointing
      return parsePointPartMessage(d);
    case "point.parts": // every named part on screen, answering `point.list`, for Tab and the arrows while pointing
      return parsePointPartsMessage(d);
    case "point.hold": // a two-finger hold in the frame (touch never reaches the shell), with the named part under it; opens only a panel
      return parsePointHoldMessage(d);
    case "point.focused": // "Change this…": the named part that holds focus, answering `point.focus`; only picks which panel opens
      return parsePointFocusedMessage(d);
    case "kin.open": // Kin (labs): read only from a Browser frame, with the lab on, for its tab in front and a token it was given (frame/kinBrowser.ts)
      return kinToken(d.tabId) && kinToken(d.ref) ? { type: "kin.open", tabId: d.tabId, ref: d.ref } : null;
    case ENV_PROPOSED: { // Projects (labs): read only from an Agent frame, with the lab on; nothing is saved by it (frame/projectEnvFrames.ts)
      const p = envProposalOf(d);
      return p ? { type: ENV_PROPOSED, ...p } : null;
    }
    case BOARD_ASK: return { type: BOARD_ASK, ...(typeof d.name === "string" && d.name.trim() ? { name: d.name.trim().slice(0, 120) } : {}) }; // the same: "Lay out pages…" in Canvas
    case BOARD_MADE: { // Projects (labs): read only from a Canvas frame, with the lab on, in a project (frame/projectBoardFrames.ts)
      const board = parseBoardId(d);
      return board ? { type: BOARD_MADE, board } : null;
    }
    case "project.keep": // Projects (labs): the sender's own thing, with the lab on and only the person looking; an id and nothing else (frame/projectKeepFrames.ts)
      return typeof d.id === "string" && d.id.length > 0 && d.id.length <= 2048 && (d.project === undefined || (typeof d.project === "string" && /^pj_[a-z0-9]{8}$/.test(d.project)))
        ? { type: "project.keep", id: d.id, ...(d.project === undefined ? {} : { project: d.project }) } : null;
    case NAMES_ASKED: // Projects (labs): read only from an Agent frame, with the lab on; answered with names only (frame/projectNamesFrames.ts)
      return typeof d.id === "string" && /^[\w-]{1,40}$/.test(d.id) && (d.project === undefined || (typeof d.project === "string" && d.project.length <= 200)) && (d.workspace === undefined || (typeof d.workspace === "string" && d.workspace.length <= 200))
        ? { type: NAMES_ASKED, id: d.id, ...(d.project === undefined ? {} : { project: d.project }), ...(d.workspace === undefined ? {} : { workspace: d.workspace }) } : null;
    case "project.go": // Projects (labs): read only from the Editor or Terminal, with the lab on; it only turns the sidebar to a project the person has (frame/projectDeskFrames.ts)
      return d.project === null || (typeof d.project === "string" && d.project.length > 0 && d.project.length <= 200) ? { type: "project.go", project: d.project } : null;
    case "project.sessions": { // Projects (labs): read only from a Terminal of the workspace in front, with the lab on; only says where the sidebar lists a row (frame/projectSessionFrames.ts)
      const all = d.sessions && typeof d.sessions === "object" && !Array.isArray(d.sessions) ? Object.entries(d.sessions) : null;
      return all && all.length <= 200 && all.every((e): e is [string, string] => kinToken(e[0]) && kinToken(e[1])) ? { type: "project.sessions", sessions: all } : null;
    }
    case "project.vars": // Projects (labs): the same, for a session it said is of that project; the shell types its own line (frame/projectSessionFrames.ts)
      return kinToken(d.session) && kinToken(d.project) ? { type: "project.vars", session: d.session, project: d.project } : null;
    case PAIR_ASKED: { // Projects (labs): read only from an Agent frame, with the lab on (frame/projectNamesFrames.ts)
      const named = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;
      if (typeof d.id !== "string" || !/^[\w-]{1,40}$/.test(d.id) || !named(d.chat) || !named(d.project) || (d.workspace !== undefined && !named(d.workspace)) || (d.allow !== undefined && d.allow !== true)) return null;
      return { type: PAIR_ASKED, id: d.id, chat: d.chat, project: d.project, ...(d.workspace === undefined ? {} : { workspace: d.workspace }), ...(d.allow ? { allow: true } : {}) };
    }
    case PICK_ASKED: { // Projects (labs): read only from the apps that may, with the lab on; only opens the shell's own picker (frame/projectPickFrames.ts)
      const ask = parsePick(d);
      return ask ? { type: PICK_ASKED, ...ask } : null;
    }
    case CONTACT_ASKED: { // read only from the apps that may; only opens the shell's own list (frame/contactPickFrames.ts)
      const ask = parseContactAsk(d);
      return ask ? { type: CONTACT_ASKED, ...ask } : null;
    }
    case CARRY_SAID: { // Projects (labs): the same apps; adds nothing until the drag is dropped on a project in the sidebar
      const items = parsePickItems(d.items, 0);
      return items ? { type: CARRY_SAID, items } : null;
    }
    case PLACE_ASKED: { // Copy to another workspace (labs): read only from the Files frame in use; only opens the shell's own panel (frame/placeCopyFrames.ts)
      const ask = parsePlaceAsk(d);
      return ask ? { type: PLACE_ASKED, ...ask } : null;
    }
    case PLACE_COPIED: { // Copy to another workspace (labs): heard only for a destination the shell handed that frame
      const said = parsePlaceCopied(d);
      return said ? { type: PLACE_COPIED, ...said } : null;
    }
    case PLACE_UNDONE: { // Copy to another workspace (labs): the same
      const said = parsePlaceUndone(d);
      return said ? { type: PLACE_UNDONE, ...said } : null;
    }
    case PLACE_SHOW: // Copy to another workspace (labs): the same; opens Files there
      return isPlaceId(d.id) ? { type: PLACE_SHOW, id: d.id } : null;
    case "stain.show": // Stain (labs): read only from Notes or the Editor, with the lab on, for a value the shell told that frame (frame/stainNotes.ts)
      return stainValue(d.value) && stainOrigin(d.origin) ? { type: "stain.show", value: d.value, origin: d.origin } : null;
    case "stain.forgot": // Stain (labs): carries nothing; heard only from an Agent frame, and only makes the Notes and Editor relays ask the Agent again (frame/stainNotes.ts)
      return { type: "stain.forgot" };
    case "files.moved": // Kin (labs): read only from Files, with the lab on, and passed to the Editor only (frame/kinMoves.ts). Projects (labs) goes by it too, and tells no app (frame/projectMoves.ts)
      return movedPath(d.from) && movedPath(d.to) && d.from !== d.to ? { type: "files.moved", from: d.from, to: d.to } : null;
    case GRAVITY_FRONT: // Gravity (labs): the note open in a Notes pane, read only from Notes with the lab on (frame/gravityBrowser.ts)
      return parseGravityFront(d);
    case GRAVITY_SOON: // Gravity (labs): the events on now or soon in Schedule, read only from Schedule with the lab on (frame/gravityBrowser.ts)
      return parseGravitySoon(d);
    case OTHERS_ASKED: // Your events from other workspaces (labs): read only from Schedule with the lab on, answered to that view alone (frame/otherScheduleFrames.ts)
      return parseOthersAsked(d);
    case OTHERS_OPEN: // The same: only a place that view was told about opens
      return parseOthersOpen(d);
    case GRAVITY_PLACE: // Gravity (labs): the pinned item a pane shows, read only from Notes, the Editor and the Reader with the lab on (frame/gravityBrowser.ts)
      return parseGravityPlace(d);
    case GRAVITY_SPOTS: // Gravity (labs): how far down its page each kept spot is, read only from the Browser with the lab on (frame/gravityBrowser.ts)
      return parseGravitySpots(d);
    case "bar.preview.shown": // the bar knows the pane: the app drew (or did not draw) the dry run the bar asked for; only shown
      return parseBarPreviewShown(d);
    case "bar.fill.shown": // the bar knows the pane: values for the bar's empty form fields, from what the pane shows; only put in the form
      return parseBarFillShown(d);
    case "hand.target": // Phone as a remote hand (labs): what is at the point the shell asked about; the shell decides on it
      return parseHandTargetMessage(d);
    case "hand.done": // Phone as a remote hand (labs): what the press the shell let go did
      return parseHandDoneMessage(d);
    case "selection": { // what the person has selected in the app (CONTRACT § 5, "Selection report")
      if (typeof d.text !== "string") return null;
      const isPrivate = d.private === true, addTo = parseAddTo(d.addTo);
      const r = isObj(d.rect) ? d.rect : undefined;
      const [x, y, w, h] = [num(r?.x), num(r?.y), num(r?.w), num(r?.h)];
      const rect = x !== undefined && y !== undefined && w !== undefined && h !== undefined && w >= 0 && h >= 0 ? { x, y, w, h } : undefined;
      let url: string | undefined;
      if (typeof d.url === "string" && d.url.length <= 2048) { try { if (/^https?:$/.test(new URL(d.url).protocol)) url = d.url; } catch { /* not a URL: dropped */ } }
      const place = isPrivate || !d.text ? null : parseSeamPlace(d.place);
      return {
        type: "selection",
        text: isPrivate ? "" : d.text.slice(0, 4000),
        ...(rect ? { rect } : {}),
        ...(typeof d.editable === "boolean" ? { editable: d.editable } : {}),
        ...(url ? { url } : {}),
        ...(typeof d.title === "string" ? { title: d.title.slice(0, 300) } : {}),
        ...(isPrivate ? { private: true } : {}),
        // Living seams: where in the app the text was selected (`mini.seam.place`, ids only), never with a private selection.
        ...(place ? { place } : {}),
        // The app can show where these words come from (an answer of the Agent that read something).
        ...(d.whereFrom === true && !isPrivate && d.text ? { whereFrom: true } : {}),
        // The note these words can go into with one press (state/addTo.ts): a name and whether others read it.
        ...(addTo && !isPrivate && d.text ? { addTo } : {}),
      };
    }
    case "lasso.run": { // flow BRW-21: a Lasso shortcut from the Browser's right-click menu, on the text it names
      if (typeof d.action !== "string" || !(LASSO_RUN_ACTIONS as readonly string[]).includes(d.action)) return null;
      if (typeof d.text !== "string") return null;
      const text = d.text.trim().slice(0, 4000);
      if (!text) return null;
      const r = isObj(d.rect) ? d.rect : undefined;
      const [x, y, w, h] = [num(r?.x), num(r?.y), num(r?.w), num(r?.h)];
      const rect = x !== undefined && y !== undefined && w !== undefined && h !== undefined && w >= 0 && h >= 0 ? { x, y, w, h } : undefined;
      let url: string | undefined;
      if (typeof d.url === "string" && d.url.length <= 2048) { try { if (/^https?:$/.test(new URL(d.url).protocol)) url = d.url; } catch { /* not a URL: dropped */ } }
      return {
        type: "lasso.run", action: d.action as LassoRunAction, text,
        ...(rect ? { rect } : {}), ...(url ? { url } : {}), ...(typeof d.title === "string" ? { title: d.title.slice(0, 300) } : {}),
      };
    }
    case "glass.panels": {
      const panels = parseGlassPanels(d.panels);
      return panels ? { type: "glass.panels", panels } : null;
    }
    case "setTitle": {
      const title = str(d.title, LIMITS.title);
      const sub = optStr(d.subtitle, LIMITS.title);
      if (title === undefined || sub === null) return null;
      return { type: "setTitle", title, subtitle: sub };
    }
    case "island": {
      const state = str(d.state, 40);
      const text = str(d.text, LIMITS.text) ?? (d.text === undefined ? "" : undefined);
      if (state === undefined || text === undefined) return null;
      return { type: "island", state, text, progress: d.progress };
    }
    case "openView": {
      const view = str(d.view, LIMITS.id);
      const app = optStr(d.app, LIMITS.id);
      if (!view || app === null) return null;
      if (d.slot !== undefined && (typeof d.slot !== "string" || !SLOTS.includes(d.slot))) return null;
      if (d.instance !== undefined && (typeof d.instance !== "string" || !d.instance.trim() || d.instance.length > 128 || /[\p{Cc}\p{Cf}]/u.test(d.instance))) return null;
      if (d.newInstance !== undefined && typeof d.newInstance !== "boolean") return null;
      if (d.popout !== undefined && typeof d.popout !== "boolean") return null;
      // "Only if open": hand the params to the view where it is open, never open it or move the focus (store.ts `retargetOpenView`).
      if (d.ifOpen !== undefined && typeof d.ifOpen !== "boolean") return null;
      // "Beside this": another workspace's or project's view in a pane beside, the window stays (state/otherWorkspace.ts `openAppBeside`).
      if (d.beside !== undefined && typeof d.beside !== "boolean") return null;
      // AGT-11: the name the shell's "Opened … in a pane · Undo" toast gives what opened: trimmed, 1..200 characters, no
      // control characters. One that is not is left out and the view still opens (it only words a toast).
      const named = typeof d.undoName === "string" ? d.undoName.trim() : "";
      const undoName = named && named.length <= LIMITS.title && !/[\p{Cc}\p{Cf}]/u.test(named) ? named : undefined;
      const context = parseOpenContext(d.context);
      if (context === null) return null;
      return { type: "openView", app, view, slot: d.popout === true ? "window" : d.slot as Slot | undefined, ...(d.instance !== undefined ? { instance: d.instance as string } : {}), ...(d.newInstance !== undefined ? { newInstance: d.newInstance as boolean } : {}), params: d.params, ...(context ? { context } : {}), ...(undoName ? { undoName } : {}), ...(d.ifOpen === true ? { ifOpen: true as const } : {}),
        // How the new pane arrives: with the light (state/glowOpen.ts). Any other word is left out and the view still opens.
        ...(d.arrive === "glow" ? { arrive: "glow" as const } : {}),
        // It says nothing without a place to open in.
        ...(d.beside === true && context ? { beside: true as const } : {}) };
    }
    case "closeView":
      return { type: "closeView" };
    case "toast": {
      const text = str(d.text, LIMITS.text);
      const action = optStr(d.action, 60);
      const second = optStr(d.secondAction, 60);
      if (!text || action === null || second === null) return null;
      // A second button only beside a first, and never one the person could not tell from it (the app learns which was
      // pressed by its label alone). Otherwise it is left out and the toast shows as before.
      const secondAction = action && second && second.trim().toLowerCase() !== action.trim().toLowerCase() ? second : undefined;
      return { type: "toast", text, action, ...(secondAction ? { secondAction } : {}), ...(d.tone === "error" ? { tone: "error" as const } : {}),
        ...(!action && typeof d.copy === "string" && d.copy.trim() ? { copy: d.copy.slice(0, 60_000) } : {}) };
    }
    case "contextMenu": {
      if (!Array.isArray(d.items) || d.items.length > LIMITS.items) return null;
      const items: MenuSpec[] = [];
      for (const [i, raw] of d.items.entries()) {
        if (!isObj(raw)) return null;
        if (raw.separator === true) { items.push({ id: `sep${i}`, label: "", separator: true }); continue; }
        const label = str(raw.label, 120);
        if (!label) return null;
        items.push({ id: str(raw.id, LIMITS.id) ?? String(i), label, icon: str(raw.icon, 30), danger: raw.danger === true, disabled: raw.disabled === true });
      }
      return { type: "contextMenu", id, items, x: num(d.x), y: num(d.y) };
    }
    case "commandResult": {
      const re = str(d.re, LIMITS.id);
      if (!re) return null;
      const e = isObj(d.error) ? { code: str(d.error.code, 60), message: str(d.error.message, LIMITS.text) } : undefined;
      return { type: "commandResult", re, output: d.output, error: e, ...(d.handled === true ? { handled: true } : {}) };
    }
    case "intent.send": { // CONTRACT § 3.8: needs an id (the answer is `intent.result {re}`)
      if (!id || typeof d.intent !== "string" || !INTENT_NAME.test(d.intent) || !d.intent.includes(".") || !isObj(d.data)) return null;
      let size = Infinity;
      try { size = JSON.stringify(d.data).length; } catch { /* cyclic: drop */ }
      if (size > INTENT_DATA_MAX) return null;
      // Living seams: where in the app the send was made (`mini.seam.place`, ids only), for the seam's ledger to lead back to.
      const place = parseSeamPlace(d.place);
      const to = str(d.to, 128);
      return { type: "intent.send", id, intent: d.intent, data: d.data, choose: d.choose === true, ...(d.replyTo === undefined ? {} : { replyTo: str(d.replyTo, 128) ?? "" }), ...(to ? { to } : {}), ...(place ? { place } : {}), ...(d.arrive === "glow" ? { arrive: "glow" as const } : {}) };
    }
    case "links.of": { // CONTRACT § 3.8 "Went to": needs an id (the answer is `links.result {re}`)
      const ask = parseLinksOf(id, d);
      return ask ? { type: "links.of", ...ask } : null;
    }
    case "links.open": {
      const handle = parseLinkOpen(d);
      return handle ? { type: "links.open", handle } : null;
    }
    case "addons.menu": { // needs an id (the answer is `addons.menu.result {re}`)
      const point = str(d.point, 64);
      return id && point ? { type: "addons.menu", id, point } : null;
    }
    case "addons.run": { // needs an id (the answer is `addons.run.result {re}`); `input` is what the app hands the add-on
      const point = str(d.point, 64), item = str(d.item, 300);
      if (!id || !point || !item) return null;
      let size = Infinity;
      try { size = (JSON.stringify(d.input) ?? "").length; } catch { /* cyclic: drop */ }
      return size > ADD_ON_DATA_MAX ? null : { type: "addons.run", id, point, item, input: d.input };
    }
    case "open.outside": { // needs an id (the answer is `open.outside.result {re}`)
      const url = outsideUrl(d.url);
      return id && url ? { type: "open.outside", id, url } : null;
    }
    case "developerMode.ask": // the Browser's Inspect Element while developer mode is off: the shell asks the person
      return id ? { type: "developerMode.ask", id } : null;
    case "room.ask": { // Customs (labs): needs an id (the answer is `room.ask.result {re}`); a Room id and a question, both bounded
      const room = str(d.room, ROOM_ASK_ID_MAX), text = str(d.text, ROOM_ASK_TEXT_MAX);
      if (d.fresh !== undefined && d.fresh !== true) return null;
      return id && room && text !== undefined ? { type: "room.ask", id, room, text, ...(d.fresh === true ? { fresh: true as const } : {}) } : null;
    }
    case "room.paste": { // Customs (labs): needs an id (the answer is `room.paste.result {re}`) and a bounded paste
      const text = str(d.text, ROOM_PASTE_TEXT_MAX);
      return id && text ? { type: "room.paste", id, text } : null;
    }
    case "beside.list": return id ? { type: "beside.list", id } : null; // the answer is `beside.list.result {re}`
    case "appRecords.kinds": return id ? { type: "appRecords.kinds", id } : null;
    case "appRecords.read": return id && isAppId(d.app) && isFieldName(d.table) ? { type: "appRecords.read", id, app: d.app, table: d.table } : null; // both go into an address
    case "appRecords.change": {
      const fields = parseAppFields(d.fields), expect = d.expect === undefined ? undefined : parseAppFields(d.expect);
      if (!id || !isAppId(d.app) || !isFieldName(d.table) || !isRecordId(d.record) || !fields || expect === null) return null;
      return { type: "appRecords.change", id, app: d.app, table: d.table, record: d.record, fields, ...(expect ? { expect } : {}) };
    }
    case "appPins.read": case "appPins.change": {
      const context = parseOpenContext(d.context);
      if (!id || !context) return null;
      if (d.type === "appPins.read") return { type: "appPins.read", id, context };
      const add = d.add === undefined ? undefined : parsePinWhat(d.add), off = d.remove as { app?: unknown; id?: unknown } | null | undefined;
      if (add) return off === undefined ? { type: "appPins.change", id, context, add } : null;
      return add === undefined && off && isAppId(off.app) && isPinId(off.id) ? { type: "appPins.change", id, context, remove: { app: off.app, id: off.id } } : null;
    }
    case "places.count": return id ? { type: "places.count", id } : null; // the answer is `places.count.result {re}`
    case "places.read": // a room name goes into an address and a storage key, so nothing but a plain one passes
      return id && typeof d.room === "string" && PLACE_ROOM.test(d.room) ? { type: "places.read", id, room: d.room } : null;
    case "places.look": {
      const context = parseOpenContext(d.context);
      return id && context && typeof d.room === "string" && LOOK_ROOM.test(d.room) ? { type: "places.look", id, context, room: d.room } : null;
    }
    case "places.take": {
      const view = typeof d.view === "string" && TAKE_VIEW.test(d.view) ? d.view : undefined, what = takeWhat(d.what);
      if (!id || !view || !what || (d.carries !== "words" && d.carries !== "shape")) return null;
      const params = plainParams(d.params, d.carries === "shape" ? TAKE_SHAPE_BYTES_MAX : TAKE_PARAMS_BYTES_MAX);
      if (!params) return null;
      if (d.withWords === undefined) return { type: "places.take", id, view, params, carries: d.carries, what };
      const withWords = d.carries === "shape" ? plainParams(d.withWords, TAKE_NAMED_BYTES_MAX) : null;
      return withWords ? { type: "places.take", id, view, params, carries: d.carries, withWords, what } : null;
    }
    case "work.move": {
      const ask = parseWorkAsk(d);
      return id && ask ? { type: "work.move", id, ...ask } : null;
    }
    case "beside.note": { // an id and a title, both bounded and free of control characters; null says no note is open
      if (d.note === null) return { type: "beside.note", note: null };
      if (!isObj(d.note)) return null;
      const nid = str(d.note.id, 200), title = str(d.note.title, 400);
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
      return nid && !/[\u0000-\u001f\u007f]/.test(nid) && title !== undefined ? { type: "beside.note", note: { id: nid, title } } : null;
    }
    case "beside.item": { // a thing by its kind, ids and title, read as any source is, and nothing else of it; null says none is open
      if (d.item === null) return { type: "beside.item", item: null };
      const item = readBesideItem(d.item);
      return item ? { type: "beside.item", item } : null;
    }
    case "widgets.suggest": { // needs an id (the answer is `widgets.suggest.result {re}`); the words are cut and cleaned by the shell
      const widget = str(d.widget, 80), reason = str(d.reason, 400), level = optStr(d.level, 20);
      if (!id || !widget || !reason || level === null) return null;
      const until = d.until === undefined ? undefined : num(d.until);
      if (d.until !== undefined && until === undefined) return null;
      return { type: "widgets.suggest", id, widget, reason, until, level };
    }
    case "suggestion.act": { // the Dashboard shelf's buttons; the shell checks the sender is the Dashboard
      const card = str(d.card, 300);
      if (!card || typeof d.op !== "string" || !(SUGGESTION_OPS as readonly string[]).includes(d.op)) return null;
      return { type: "suggestion.act", card, op: d.op as SuggestionOp };
    }
    case "suggestions.watch":
      return typeof d.visible === "boolean" ? { type: "suggestions.watch", visible: d.visible } : null;
    case "dashwrite.clear":
      return { type: "dashwrite.clear" };
    case "widget.place": { // the Dashboard catalog's "Add to sidebar" and "Get app"; the shell checks the sender is the Dashboard
      const app = str(d.app, LIMITS.id), widget = str(d.widget, LIMITS.id);
      const target = d.target === "sidebar" || d.target === "gallery" ? d.target : null;
      const size = d.size === "s" || d.size === "m" || d.size === "l" || d.size === "xl" ? d.size : null;
      return app && widget && target && size ? { type: "widget.place", target, app, widget, size } : null;
    }
    case "request.review": {
      const requestId = str(d.requestId, LIMITS.id);
      return requestId && REQUEST_ID.test(requestId) ? { type: "request.review", requestId } : null;
    }
    case "question.answer": {
      const requestId = str(d.requestId, LIMITS.id);
      if (!requestId || !REQUEST_ID.test(requestId) || (d.decision !== "answer" && d.decision !== "deny")) return null;
      if (d.decision === "deny") return { type: "question.answer", id, requestId, decision: "deny" }; // a cancel carries nothing else
      const choiceId = optStr(d.choiceId, ANSWER_LIMITS.choiceId);
      const text = optStr(d.text, ANSWER_LIMITS.text);
      if (choiceId === null || text === null || (d.done !== undefined && typeof d.done !== "boolean")) return null;
      const t = text?.trim() ? text : undefined;
      if (!choiceId && !t && d.done !== true) return null;
      return { type: "question.answer", id, requestId, decision: "answer", ...(choiceId ? { choiceId } : {}), ...(t ? { text: t } : {}), ...(d.done === true ? { done: true as const } : {}) };
    }
    case "mic.start": case "mic.stop": case "mic.cancel": case "mic.devices":
      return parseMicMessage(d); // needs an id (every answer is addressed to it)
    case "island.mode": {
      const r = parseModeRequest(d);
      return r ? { type: "island.mode", id: r.id, mode: r.mode } : null;
    }
    case "island.dock": { // the size the presenter wants in the band's centre (px, capped)
      const w = num(d.w), h = num(d.h);
      if (w === undefined || h === undefined) return null;
      return { type: "island.dock", w: Math.max(0, Math.min(DOCK_MAX.w, Math.round(w))), h: Math.max(0, Math.min(DOCK_MAX.h, Math.round(h))) };
    }
    case "island.act": {
      const key = str(d.key, 160), op = str(d.op, 20), action = optStr(d.action, 64);
      if (!key || !op || action === null) return null;
      return { type: "island.act", op, key, action };
    }
    case "island.start":
      return { type: "island.start" };
    case "island.hold": // a gesture only: no position, key or entry; acted on only from the Island app's own frame with labs.islandcc on
      return isIslandHoldPhase(d.phase) ? { type: "island.hold", phase: d.phase } : null;
    case "link.hello": case "link.bye": case "link.ping": case "link.publish": case "link.call":
      return parseLinkMessage(d);
    case "collab.scope.get": // a request: the answer is `collab.scope {re}`
      return id ? { type: "collab.scope.get", id } : null;
    case "events.sub": {
      if (!Array.isArray(d.types) || d.types.length > 64) return null;
      const types: string[] = [];
      for (const t of d.types) {
        if (typeof t !== "string" || !t || t.length > 80) return null;
        types.push(t);
      }
      return { type: "events.sub", types };
    }
    case "collab.local": {
      const room = str(d.room, 64), scopeKey = str(d.scopeKey, LIMITS.id * 4);
      if (!room || !scopeKey || !isObj(d.payload)) return null;
      try { if (JSON.stringify(d.payload).length > COLLAB_LOCAL_MAX) return null; } catch { return null; }
      return { type: "collab.local", room, scopeKey, payload: d.payload };
    }
    case "collab.status": {
      const room = str(d.room, 64), status = str(d.status, 20);
      if (!room || !status || !COLLAB_STATUSES.includes(status) || typeof d.readOnly !== "boolean" || !Array.isArray(d.peers) || d.peers.length > COLLAB_PEERS_MAX) return null;
      const peers: CollabStatusPeer[] = [];
      for (const p of d.peers) {
        if (!isObj(p)) return null;
        const pid = str(p.id, LIMITS.id), name = str(p.name, LIMITS.title), role = str(p.role, 20), hue = num(p.hue), editing = optStr(p.editing, LIMITS.id);
        if (!pid || name === undefined || !role || !(COLLAB_ROLES as readonly string[]).includes(role) || hue === undefined || editing === null) return null;
        peers.push({ id: pid, name, role: role as CollabRole, hue, ...(editing ? { editing } : {}) });
      }
      const waiting = d.waiting === undefined ? 0 : num(d.waiting);
      if (waiting === undefined || waiting < 0 || !Number.isInteger(waiting)) return null;
      return { type: "collab.status", room, status: status as CollabStatusReport["status"], readOnly: d.readOnly, peers, ...(waiting ? { waiting } : {}) };
    }
    case "collab.mode":
      return d.mode === "personal" || d.mode === "team" ? { type: "collab.mode", mode: d.mode } : null;
    case "collab.who": { // a name that cannot be shown reads as none: the view still says who can see the place
      const item = parseSharedItem({ key: "n", title: d.item })?.title;
      return { type: "collab.who", ...(item ? { item } : {}), ...(d.ask === true ? { ask: true } : {}) };
    }
    case "collab.away": { // days that are none open nothing; words or a cover that cannot be shown are left out
      if (dayStart(d.from) === null || dayStart(d.to) === null || (d.to as string) < (d.from as string)) return null;
      const words = cleanStatus(d.words), cover = parseCover(d.cover, "");
      return { type: "collab.away", from: d.from as string, to: d.to as string, ...(words ? { words } : {}), ...(cover ? { cover: { id: cover.id, name: cover.name } } : {}) };
    }
    case "collab.keeps": { // team changes an app keeps outside its rooms
      const room = str(d.room, 64), waiting = num(d.waiting);
      return room && waiting !== undefined && waiting >= 0 && Number.isInteger(waiting) ? { type: "collab.keeps", room, waiting } : null;
    }
    case "announce": {
      const text = str(d.text, ANNOUNCE_MAX)?.trim();
      if (!text || (d.priority !== undefined && d.priority !== "polite" && d.priority !== "assertive")) return null;
      return { type: "announce", text, priority: d.priority === "assertive" ? "assertive" : "polite" };
    }
    case "app.error": {
      if ((d.kind !== "error" && d.kind !== "rejection") || typeof d.blank !== "boolean") return null;
      // Only a short plain sentence reaches the interface: longer text is cut, not refused, since the page's own message is not ours to police.
      const message = typeof d.message === "string" ? d.message.replace(/\s+/g, " ").trim().slice(0, APP_ERROR_MAX) : "";
      return { type: "app.error", kind: d.kind, blank: d.blank, message };
    }
    case "unsaved":
      return typeof d.on === "boolean" ? { type: "unsaved", on: d.on } : null;
    case "typing":
      return typeof d.on === "boolean" ? { type: "typing", on: d.on } : null;
    case "toolbar.state": {
      if (d.state === null) return { type: "toolbar.state", state: null };
      const state = parseToolbarState(d.state);
      return state ? { type: "toolbar.state", state } : null;
    }
    case "toolbar.omnibox":
      return d.op === "focus" ? { type: "toolbar.omnibox", op: "focus" } : null;
    case "toolbar.page":
      return d.op === "focus" || d.op === "button" || d.op === "shown" || d.op === "leave" ? { type: "toolbar.page", op: d.op } : null;
    default:
      return null; // includes messages meant for the app (init, theme …) bounced back at us
  }
}

// ---------------------------------------------------------------- layout editing (app → shell)
/** The keys a region patch may carry (the model's `RegionOverride`). */
export const LAYOUT_PATCH_KEYS = ["padding", "margin", "gap", "border", "radius", "width", "height", "bold", "order", "hidden"] as const;
const LABEL_MAX = 120;
/** The most patches one `layoutEdit.changes` carries (a reorder of a long list). */
export const LAYOUT_CHANGES_MAX = 64;
const PATH_MAX = 24;
const BOX_MAX = 100_000;
const clampNum = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);

/**
 * A region patch from an app: only known keys, each value one the model accepts after clamping (checked by `sanitizeOverride`),
 * `null` (or `hidden: false`) clears a key. Anything else drops the whole message.
 */
export function parseRegionPatch(v: unknown): Record<string, unknown> | null {
  if (!isObj(v)) return null;
  const keys = Object.keys(v);
  if (!keys.length || keys.length > LAYOUT_PATCH_KEYS.length) return null;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (!(LAYOUT_PATCH_KEYS as readonly string[]).includes(k)) return null;
    const raw = v[k];
    if (raw === null || raw === undefined || (k === "hidden" && raw === false)) { out[k] = null; continue; }
    if ((k === "padding" || k === "margin") && (!isObj(raw) || Object.keys(raw).some((s) => !["t", "r", "b", "l"].includes(s)))) return null;
    const clean = sanitizeOverride({ [k]: raw }) as Record<string, unknown> | null;
    if (!clean || !(k in clean)) return null;
    out[k] = clean[k];
  }
  return out;
}

const sidesOf = (v: unknown, min: number, max: number): Sides | null => {
  if (!isObj(v)) return null;
  const o: Partial<Sides> = {};
  for (const k of ["t", "r", "b", "l"] as const) { const n = clampNum(v[k], min, max); if (n === undefined) return null; o[k] = n; }
  return o as Sides;
};

/** A measured region (`layoutEdit.selected`): a valid id, short words, finite numbers clamped to the model's limits. */
export function parseRegionInfo(v: unknown): RegionInfo | null {
  if (!isObj(v) || !isRegionId(v.id)) return null;
  const label = str(v.label, LABEL_MAX), owner = str(v.owner, LABEL_MAX);
  if (label === undefined || owner === undefined) return null;
  if (!Array.isArray(v.path) || v.path.length > PATH_MAX || v.path.some((p) => typeof p !== "string" || p.length > LABEL_MAX)) return null;
  const b = v.box;
  if (!isObj(b)) return null;
  const x = clampNum(b.x, -BOX_MAX, BOX_MAX), y = clampNum(b.y, -BOX_MAX, BOX_MAX), w = clampNum(b.w, 0, BOX_MAX), h = clampNum(b.h, 0, BOX_MAX);
  if (x === undefined || y === undefined || w === undefined || h === undefined) return null;
  const padding = sidesOf(v.padding, EDIT_LIMITS.space.min, EDIT_LIMITS.space.max * 10), margin = sidesOf(v.margin, EDIT_LIMITS.margin.min * 10, EDIT_LIMITS.margin.max * 10);
  const gap = clampNum(v.gap, 0, EDIT_LIMITS.gap.max * 10), border = clampNum(v.border, 0, EDIT_LIMITS.border.max * 10), radius = clampNum(v.radius, 0, EDIT_LIMITS.radius.max * 10);
  if (!padding || !margin || gap === undefined || border === undefined || radius === undefined) return null;
  if (typeof v.bold !== "boolean" || typeof v.reorderable !== "boolean" || typeof v.auto !== "boolean") return null;
  if ((v.gapable !== undefined && typeof v.gapable !== "boolean") || (v.hideable !== undefined && typeof v.hideable !== "boolean")) return null;
  return {
    id: v.id, label, owner, path: v.path as string[], box: { x, y, w, h }, padding, margin, gap, border, radius, bold: v.bold, reorderable: v.reorderable, auto: v.auto,
    ...(typeof v.gapable === "boolean" ? { gapable: v.gapable } : {}), ...(typeof v.hideable === "boolean" ? { hideable: v.hideable } : {}),
  };
}

/**
 * What a website's runtime said, relayed by the Browser (`layoutEdit.page {site, msg}`). The same validation as an app's message,
 * stricter: only the runtime's own types, only `auto:` region ids, and of the shell's keys only Escape (undo, redo, Delete, Enter and
 * ⌘⇧E act on the whole editor, so a page may not send them).
 */
export function parsePageMessage(v: unknown): LayoutEditFromApp | null {
  if (!isObj(v) || typeof v.type !== "string" || !(LAYOUT_EDIT_APP_TYPES as readonly string[]).includes(v.type)) return null;
  const m = parseLayoutEditMessage(v) as LayoutEditFromApp | null;
  if (!m) return null;
  if (m.type === "layoutEdit.change" && !isAutoRegion(m.id)) return null;
  if (m.type === "layoutEdit.changes" && m.changes.some((c) => !isAutoRegion(c.id))) return null;
  if (m.type === "layoutEdit.selected" && m.region && !isAutoRegion(m.region.id)) return null;
  if (m.type === "layoutEdit.key" && m.combo !== "Escape") return null;
  return m;
}

/** `layoutEdit.*` from an app's edit runtime (sdk/js/src/layoutEdit.ts). Validated hard: any doubt drops the message. */
export function parseLayoutEditMessage(d: Record<string, unknown>): LayoutEditFromApp | SiteLayoutFromBrowser | null {
  switch (d.type) {
    case "layoutEdit.sitesWanted":
      return { type: "layoutEdit.sitesWanted" };
    case "layoutEdit.siteRevert":
      return isSiteKey(d.site) ? { type: "layoutEdit.siteRevert", site: d.site } : null;
    case "layoutEdit.siteEdit":
      return { type: "layoutEdit.siteEdit" };
    case "layoutEdit.page": {
      const msg = parsePageMessage(d.msg);
      return isSiteKey(d.site) && msg ? { type: "layoutEdit.page", site: d.site, msg } : null;
    }
    case "layoutEdit.ready":
      return d.supported === true ? { type: "layoutEdit.ready", supported: true } : null;
    case "layoutEdit.selected": {
      if (d.region === null) return { type: "layoutEdit.selected", region: null };
      const region = parseRegionInfo(d.region);
      return region ? { type: "layoutEdit.selected", region } : null;
    }
    case "layoutEdit.change": {
      if (!isRegionId(d.id)) return null;
      const patch = parseRegionPatch(d.patch);
      return patch ? { type: "layoutEdit.change", id: d.id, patch } : null;
    }
    case "layoutEdit.changes": { // one undo step for several regions (a reorder): every entry must pass, or the message is dropped
      if (!Array.isArray(d.changes) || !d.changes.length || d.changes.length > LAYOUT_CHANGES_MAX) return null;
      const changes: { id: string; patch: Record<string, unknown> }[] = [];
      for (const c of d.changes) {
        if (!isObj(c) || !isRegionId(c.id)) return null;
        const patch = parseRegionPatch(c.patch);
        if (!patch) return null;
        changes.push({ id: c.id, patch });
      }
      return { type: "layoutEdit.changes", changes };
    }
    case "layoutEdit.regions": {
      const n = clampNum(d.count, 0, 1_000_000);
      return n === undefined ? null : { type: "layoutEdit.regions", count: Math.round(n) };
    }
    case "layoutEdit.key":
      return typeof d.combo === "string" && (LAYOUT_EDIT_KEYS as readonly string[]).includes(d.combo) ? { type: "layoutEdit.key", combo: d.combo as (typeof LAYOUT_EDIT_KEYS)[number] } : null;
    default:
      return null;
  }
}

/** The request was made by `appId` itself (as the app, or as its agent run). */
export const requestFromApp = (r: Pick<ApprovalRequest, "actor">, appId: string): boolean =>
  (r.actor?.kind === "agent" || r.actor?.kind === "app") && r.actor.appId === appId;

export const AGENT_APP = MINI.agent, CANVAS_APP = MINI.canvas;
/** `forAgent`: Live board is on, so Canvas holds the board on which the Agent asks (a chat's own, apps/canvas useRun.tsx). */
export interface AskPlace { forAgent?: boolean }
/** The request is `appId`'s own, or the Agent's while Canvas shows it on the chat's board. No other app speaks for another. */
export const requestFrom = (r: Pick<ApprovalRequest, "actor">, appId: string, place: AskPlace = {}): boolean =>
  requestFromApp(r, appId) || (place.forAgent === true && appId === CANVAS_APP && requestFromApp(r, AGENT_APP));

export type QuestionDecision = { ok: true; decision: "answer" | "deny"; answer?: QuestionAnswer } | { ok: false; reason: string };

/**
 * May the app `appId` answer request `r` the way `msg` says, and with what? Only a pending `question` that this very app
 * asked (or that the Agent asked, from its board in Canvas: `requestFrom`), routed to the person; the answer must fit the question (one of its choices, text only when it takes text, Done
 * only when it waits for a tab). Everything else is refused: an app can never approve permissions, actions, installs or
 * credentials through this, nor answer another app's question.
 */
export function questionDecision(r: ApprovalRequest | undefined, msg: Pick<QuestionAnswerMsg, "requestId" | "decision" | "choiceId" | "text" | "done">, appId: string, place: AskPlace = {}): QuestionDecision {
  const gone = "This question has already been answered or has expired.";
  if (!r || r.id !== msg.requestId) return { ok: false, reason: gone };
  if (r.kind !== "question") return { ok: false, reason: "Only a question can be answered from here. Review this request in Mini." };
  if (!requestFrom(r, appId, place)) return { ok: false, reason: "This question was asked by another app." };
  if (r.status !== "pending") return { ok: false, reason: gone };
  if (r.routedTo && r.routedTo !== "user") return { ok: false, reason: "An admin of your organisation answers this question." };
  if (msg.decision === "deny") return { ok: true, decision: "deny" };
  const d = (r.detail ?? {}) as { choices?: unknown; allowText?: unknown; waitFor?: unknown };
  const choices = Array.isArray(d.choices) ? d.choices.filter((c): c is { id: string } => !!c && typeof (c as { id?: unknown }).id === "string").map((c) => c.id) : [];
  const answer: QuestionAnswer = {};
  if (msg.choiceId) {
    if (!choices.includes(msg.choiceId)) return { ok: false, reason: "That is not one of the choices." };
    answer.choiceId = msg.choiceId;
  }
  const text = msg.text?.trim();
  if (text) {
    if (d.allowText !== true) return { ok: false, reason: "This question does not take a typed answer." };
    if (text.length > ANSWER_LIMITS.text) return { ok: false, reason: `Keep the answer under ${ANSWER_LIMITS.text} characters.` };
    answer.text = text;
  }
  if (msg.done) {
    if (!d.waitFor) return { ok: false, reason: "This question is not waiting for a tab." };
    answer.done = true;
  }
  if (!answer.choiceId && !answer.text && !answer.done) return { ok: false, reason: "Choose an option or write an answer." };
  return { ok: true, decision: "answer", answer };
}
