// One session: its board of cards, with the live-session bar and the people list of the kit on top.
//
// With Doorway on (Labs), people arriving and leaving move in both the stack and the people list (kit doorway.tsx).
// With Light up on (Labs), cards glow with their votes and carry their voters' faces on the edge (lightUp.ts).
//
// The board is always usable. Starting the session adds what a room of people needs while they are together: a host,
// a countdown, raised hands, reactions, and one card put on screen for everyone. All of that is the SDK's live layer.
import { Fragment, type JSX } from "preact";
import { memo } from "preact/compat";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, CollabError, liveSession, mini, MiniApiError, type LiveSession } from "@mini/sdk";
import {
  ariaKeyShortcuts, AutoChunkSentinel, Banner, Button, CollabStatusPill, Dialog, DoorwayStack, doorwayLab, Icon, IconButton, LinkButton, LIVE_REACTION_MARKS, LiveBar, LivePeople, liveSpan, liveRefusalText, MenuItem, MenuSep, modPressed, motionLevel, frameHidden, mayWriteHere, Popover, Spinner,
  Trail, TRAIL_APP_ICON, TRAIL_APP_NAME, TRAIL_HERE_WHERE, useAutoChunk, useCollabRoom, useDoorway, useLiveSession, withTrail, type CollabPeerLike, type TrailStop,
  useMenuGroups,
} from "@mini/kit";
import {
  hangsOn, appCardSource, boardOf, cardOrigin, LAST_ID, budgetText, cardIdsOf, cardMatches, endsView, FIND_FROM, findCards, finding, isKind, isLabel, keepViews, KIND_ICON, KIND_LABEL, labelCounts, LABEL_ICON, LABEL_TEXT, LABELS, laneOf, LANE_ICON, LANES, lanesOf, LIMITS, movedCards, newCards, nextEndsTick, nextLabel, NO_FIND, TIMER_LAST_SAID, timerLast, oneLine, recapDay, RECAP_LANE_CARDS, removalOf, roomOf, RULES_ID, rulesOf,
  overLimitText, spentText, STARTERS, storedCard, tallyOf, topOf, ranksOf, RANK_WORDS, writersOnBoard, type Rank, validItem, veil, VOTE_BUDGETS, VOTE_STACK_MAX, voteId, votesLeft, votesLeftText, votesGiven, votesThatFit, votesUsed, writerOf,
  cardCount, voteCount, votedBy, reactId, stackId, stackNameId, STACK_NAME_MAX, reactionLabel, reactionsOf, REACTION_NAME, REACTIONS, type ReactionKind, type ReactionView, type Board, type Card, type CardAbout, type CardFind, type CardView, type Item, type Kind, type Label, type Lane, type LaneView, type Opening, type Recap, type RecapCard, type SessionInfo, type VoteRules,
} from "./model";
import { LateIn, Lobby, type LobbyRoom } from "./WaitingRoom";
import { OpenFailed } from "./OpenFailed";
import { lobbyLab } from "./lobby";
import { COPY_KEYS, DELETE_KEYS, keyLabel, KEYS, laneOfKey, PICK_ALL_KEYS, sessionShortcuts } from "./shortcuts";
import { CardMedia } from "./CardMedia";
import { mediaLab, type CardMedia as CardMediaValue } from "./media";
import { useMediaDrop } from "./mediaDrop";
import { COMMANDS_TITLE, SessionCommands, useCommandsLab, type SessionKeys } from "./CommandBar";
import { BRING_LABEL, commandsFor, REACT_TEXT, type CommandCard, type CommandDo, type CommandPerson, type CommandWorld } from "./commands";
import { cut } from "./cut";
import { AWARD_TITLE, awardsOf, awardsText, peopleCount, reactionsLab, reactWho, REACT_WIDTH, REACT_LABEL, type Award } from "./reactions";
import { KeyboardSheet, SHORTCUTS_TITLE, useHelpKey } from "./KeyboardSheet";
import { recapFileName, saveText } from "./saveFile";
import { ReportDialog } from "./ReportDialog";
import type { ReportSource } from "./report";
import { copyText, explain, ME, sessionPeople, SessionScope, useRoom, type Room } from "./rooms";
import { LivePhone } from "./livePhone";
import { ReactionFloat } from "./liveSignals";
import { CardInk, DrawMenuItem, InkGhosts, InkScope, SketchButton, useCanDraw, useInkLab } from "./InkLayer";
import { INK_KEY } from "./ink";
import { PlayAir, PlayTray, sendWave, usePlayLab } from "./PlayLayer";
import { openSay, PlayMoments, PlaySayBox, PlaySays } from "./PlayMore";
import { OccasionLights, useOccasion, useOccasionsLab } from "./OccasionLights";
import { HeardChip, useHeardLab } from "./HeardRing";
import { deviceZone, localDay, occasionMomentsOf } from "./occasions";
import type { Moment } from "./play";
import { onSoundChange, setSoundOn, soundOn } from "./playSound";
import { drop as dropHeld, landOn, letGo, pickUp, restTilt, TactileOn, useTactile, useTactileOn } from "./tactile";
import { HuddleDock, HuddleHalos, inHuddle, joinHuddle, leaveHuddle, useHuddleLab } from "./HuddleLayer";
import { HUDDLE_KEY } from "./huddle";
import { LaunchSheet, useLaunchCardLab } from "./LaunchSheet";
import { SessionSound } from "./useSound";
import { PeopleHere } from "./PeopleHere";
import { useAwayBeacon } from "./away";
import { type FaceInfo, facesLab, writerHue } from "./faces";
import { PointerLayer, usePointersLab } from "./PointerLayer";
import { canPointHere, pointHere } from "./PointMarks";
import { Reconnecting } from "./Reconnecting";
import { Steady, useSteadyLab } from "./SteadyLayer";
import { CardField, PASTE_CARDS, pastedCards, pasteGroup, pasteOffer } from "./CardField";
import { SessionTitle, useSaveState } from "./SessionTitle";
import { LaneSwitch, laneStep, useNarrow, useSwipe, useTouchOnly } from "./LaneSwitch";
import { LastTimeLine, useLastTime } from "./LastTimeLine";
import { addedText, broughtCards, broughtText, lastMarkOf, markTaken, untouched } from "./lastTime";
import { broughtOps } from "./lastTimeTasks";
import { HoldMoveSaid, useHoldMove, useHoldMoveLab } from "./HoldCarry";
import { useLaneLife, useLaneLifeLab } from "./LaneLifeWatch";
import { ThumbDock, useThumbReachLab } from "./ThumbDock";
import { copiesOf, copyTargets, inSession, type Copied, type CopyTarget } from "./copyCards";
import { carriedCards, carryShape, carryWords, hasPictures, placeName, takeCarry, TAKE_PICTURES, TAKE_SHAPE, type CarryCard } from "./carry";
import { useCarryLab } from "./CarrySheet";
import { BRING, BRING_FAILED } from "./bring";
import { BringSheet, usePlacesCount } from "./BringSheet";
import { useHoldPick } from "./holdPick";
import { NEXT_FAILED, OPEN_NEXT, START_NEXT } from "./nextSession";
import { FrontRows, RestRows, rowsOf, type MenuRow, type RowGroup } from "./menuRows";
import { namedLink, shortLinks } from "./CardWords";
import { topLine } from "./topLine";
import { useHoldPress, WhoVoted } from "./WhoVoted";
import { NoticeSlot, RENAMED, RENAME_PASSED, RENAME_UNDO_FAILED, UndoNotice, useUndo } from "./undo";
import { arranged, byPlace, gapAt, NO_PLACES, placeAt, placesAt, placeKey, placesOf, type Places } from "./places";
import { cardsText, NO_PICKS, pickedCards, pickedSaid, pickedStay, pickedText, pickLane, pickNext, pickRange, togglePick, tooFewVotes, type Picks } from "./picked";
import { PickedBar, type SendPicked } from "./PickedBar";
import { keptEdit, NOTES_LEFT, unsentKey, type CardDraft } from "./unfinished";
import { onDevice } from "./kept";
import { keepOrder, keptOrder, type Order } from "./cardOrder";
export { orderKey } from "./cardOrder";
import { undoTogetherLab } from "./history";
import { useHistory } from "./useHistory";
import { HISTORY_TITLE, HistoryPanel } from "./ChangesPanel";
import { appCardTimes, letCardGo, onSessionTold, refreshedAppCards } from "./sessionInStep";
import { sessionDid } from "./sharedSession";
import { focusLost, useKeepFocus } from "./keepFocus";
import { useFlipSettled } from "./flipSettled";
import { RecapSent } from "./RecapSent";
import { RecapBack, RecapRow, type GoToCard, type RecapLeft } from "./RecapGo";
import { stillLooking } from "./recapLooks";
import { useLookArrival } from "./lookArrive";
import { mayPass } from "./tryAgain";
import { appOfHandler, keepCame, readCame, type Came } from "./cameOf";
import { ADD_TO_TASK, TASK_ICON, toTask } from "./addToTask";
import { APP_ID, APP_NAME, cardPrefill, handoffId, pickedToCanvas, sendTo, sessionBlueprint, sessionPrefill, toBuilder, toCanvas, type AppKey, type Back, type SendApp, type SendHost } from "./handoff";
import { pickedAskAgent, sendAskAgent, sessionAskAgent } from "./askAgent";
import { toNotes } from "./recapNote";
import { outlineText, partText, recapGroups, recapParts, recapText, type RecapGroup, type Says } from "./recapOrder";
import { useLaneFlight } from "./laneFlight";
import { useCardLeave } from "./cardLeave";
import { useFoundFromTop } from "./foundFromTop";
import { SHOW_SAME, sameIdea, sameIdeaText } from "./sameIdea";
import { laneWithStacks, moreLikeThis, namedText, NO_STACKS, spreadText, stackChoices, stackedText, stackFacts, stackNamesOf, stacksLab, stacksOf, themesOf, themesText, unnamedText, unstackedText, type Stacks, type Theme } from "./stacks";
import { markWhen, onNow, rememberCards } from "./marks";
import { SessionMark, useMarksLab } from "./SessionMark";
import { AloneLine } from "./AloneLine";
import { InviteButton, InviteSheet, useInviteLab } from "./InviteSheet";
import { RemixLine, useRemixLab, type RemixHooks } from "./RemixLine";
import { downOf, finished, isFaceDown, minutesText, newRound, overText, pilesOf, ROUND_ID, ROUND_MINUTES, roundCount, roundOf, withoutDown, type Down, type Pile, type Round } from "./round";
import { FacePile, RoundBar, useRoundLab, useRoundLive } from "./RoundBar";
import { goTo, PLAN_ID, planOf, type Plan } from "./hostPlan";
import { calledLane, HostPlan, useHostPlanLab } from "./SessionPlan";
import { LEAD_ID, leading, leadOf, type Lead } from "./lead";
import { LeadControls, LeadMark, useFollowHostLab } from "./SessionLead";
import { FLOOR_ID, floorOf, handedBack, type Floor } from "./floor";
import { FloorControls, useGiveFloorLab } from "./SessionFloor";
import { BREAKOUT_FAILED, BreakoutHere, useBreakout, type BreakoutWrite } from "./BreakoutGroups";
import { breakoutOf, BREAKOUT_ID, bringBack as bringTablesBack, cardTables, withoutOtherTables } from "./breakout";
import { DecideSpace, useDecideLab } from "./DecideSpace";
import { decisionsText } from "./decide";
import { anonCard, anonPlaceholder, canTurnNamesOff, isAnonCard, NAMES_ID, NAMES_NEEDS_PORTAL, NAMES_OFF_SAID, NAMES_ON_SAID, namesOffIn, SIGN, signPatch, TURN_OFF, TURN_ON, wroteIt } from "./namesOff";
import { AddMask, CardWriter, NamesPill, useMineAnon, useNamesLab } from "./NamesMask";
import { GameStage, useGamesLab } from "./GameStage";
import { gameOf } from "./games";
import { DraftStrip, EchoLine, RevealCount, useDraftPeople, useEchoes, useMyDraft, useRevealLab, WritingGhost } from "./RevealTogether";
import { allDone, COUNT_MS, endSoon, finisherOf, writingByLane } from "./reveal";
import { SessionHelper, useHelperLab } from "./SessionHelper";
import { ActionItemsContext, ActionItemsLayer, ActionItemsRecap, ActionStamp, useActionItems, useActionItemsHere, useActionItemsLab } from "./ActionStamps";
import { actionItemsText, type ActionView } from "./actionItems";
import { helperInvite, helperOf, HELPER_ID } from "./helper";
import { useRoomTempo } from "./motion";
import { BuildTogether, TogetherMenuRow, useTogetherLab } from "./BuildTogether";
import { BuildAlong, useAlongLab } from "./BuildAlong";
import { ALONG_ID, type Along } from "./along";
import { asOf, momentsOf, spanOf, tallyAt, ticksOf, type Moment as RewindMoment } from "./rewind";
import { RewindBar, useRewindLab } from "./RewindBar";
import { backSaid, drawOne, laneTitle, parkedSummary, parkId, parkSaid, ticketsOf, withoutParked, type Ticket } from "./park";
import { agreeId, agreementOf, CALL_ID, decidedLane, SEALED_MAX, sealedId, sealedSummary, sealSaid, type Agreement, type Sealed } from "./agree";
import { AgreeBar, SealMark, useAgreeLab } from "./AgreeBar";
import { addVoteLabel, canAddVote, coinsSaid, mineOn, voteLabel, yourVotesText } from "./coins";
import { CoinStack, useCoinsLab } from "./CoinStack";
import { ParkLot, useParkLab } from "./ParkLot";
import { LookField, LookPicker, LookShift, lookIdOf, useLooksLab, useSessionLook, type Origin } from "./SessionLook";
import { DARK_LOOKS, LOOK_ID, LOOK_NAME, lookOf, newLook, type LookId } from "./looks";
import { CardStickers, StickerPick, StickerSheet } from "./StickerSheet";
import { newSticker, peelText, putText, stampsText, stickerId, stickersLab, stickersOf as cardStickersOf, type StickerKind, type StickerView } from "./stickers";
import { PathSheet, PresentLayer, usePresentLab } from "./PresentShow";
import { endShow, moveTo, PRESENT_LABEL, SHOW_FAILED, SHOW_ID, showOf, startShow, viewOf, type Show, type Stop } from "./present";
import { goneText, putBackGone, useMineGone } from "./mineGone";
import { answerId, answersOf, endOf as warmEndOf, finishedWarm, GAME_HINT, GAME_ICON, GAME_NAME, GAMES, LATE_MS, landedWarm, newWarmup, nextDeal, overText as warmOverText, RESULT_LANE, RESULT_MS, resultCard, resultCardId, startedText, warmKey, warmupOf, WARMUP_ID, type Game, type Warmup } from "./warmup";
import { useLiveWaiting, useWarmLive, useWarmupLab, WarmDeal, WarmOffer, WarmPanel, type WarmGive } from "./WarmPanel";

import { KudosLayer, useKudosSwitch, type KudosOpener } from "./KudosLayer";
import { DIM_LABEL, DIM_OFF_SAID, DIM_ON_SAID, heatOf, huesByName, lightUpLab, mostVotes, stickersOf } from "./lightUp";
import { CatchMeUp } from "./CatchMeUpPanel";
import { WRAP_UP_BUTTON, WrapUp } from "./WrapUpDialog";
import { wrapUpLab, wrapUpShownKey } from "./wrapUp";
import { openOverDays, SessionOverDays, useOverDaysLab } from "./OverDaysStrip";
import type { VoteGate } from "./overDays";
import { CATCH_UP_LABEL, catchUpLab, catchUpOf, catchUpText, facesOf, lastSeen, markSeen, markText, stepLabel, type CatchUp } from "./catchUp";
import { BUILDING, FAN_OUT_INTENT, fanOutLab, fanOutLabel, handOffOf, sentText, toBuildOf } from "./fanOut";
import { SessionPour, usePourSwitch } from "./SessionPour";
import { keepOpenRoom, trailLab, useStopsHere } from "./trail";
import { togetherLab } from "./together";
import { cardIdOf } from "./cardsLink";
import { COPY_LIVE_WINDOW, LIVE_WINDOW_COPIED, LIVE_WINDOW_NOT_COPIED, useLiveWindowLab } from "./glanceLink";
import { inviteLink, invitePlaceOf } from "./invite";
import { calmPresence, keepOffBoard, rawRoom, sameMapOr } from "./calmPresence";
import { PLAY_KEY, SAY_KEY } from "./play";
import { HostNotesDialog, useHostNotesLab, useSeenWhileHosting } from "./HostNotesDialog";
import { hostNotesOf } from "./hostNotes";
import { ChangedMark } from "./ChangedMark";
import { ScreenPeek } from "./ScreenPeek";
import { useSessionWhere } from "./SessionWhereChip";
import { OnTasksChip, useOnTasks, type OnBoard } from "./OnTasks";
import { CardPlanChip, FollowUpChip, PlansProvider, usePlans } from "./PlanChips";
import { nextLine, SCHEDULE_APP, type Plan as Planned } from "./plans";
import { CardCover, CardDetailMarks, CardDetailsDialog, RecapDetails } from "./CardDetails";
import { CARD_DETAILS_ROW, copiedText, detailLines, detailsOf, detailText, NO_DETAILS, searchText } from "./cardDetailRules";
import { CardDetailsContext, useCardDetails } from "./useCardDetails";
import { BoardTotal, LaneTotal, SizeSetup, SizeStage, SizingNow, SIZE_WORK, STOP_SIZING } from "./SizeStage";
import { sizeLine, totalOf } from "./sizes";
import { SizesContext, useSizes } from "./useSizes";
import { answerLines, NO_QUESTIONS, openIn, questionsOf } from "./answers";
import { AnswersProvider, CardAnswers, CardTop, LaneOpen, startAnswer, useAnswers } from "./CardAnswers";
import { CardTaskChip, CardTasksProvider, useCardTasks, type CardTasks, type CardTaskStep } from "./CardTask";
import { doneOnBoard, doneOnBoardText, moveDoneLabel } from "./doneOnBoard";
import { CARD_GONE, takeLanding } from "./landing";
import { useKeepCameTo } from "./cameTo";
import { useLanding, useLooked } from "./WaitingLine";
import { lateIn, lookedTo, numbered } from "./late";
import { roomNow, useRoomClock, useRoomTime } from "./roomClock";
import { lookedAt } from "./waitingFor";
import { ASK_TO_LOOK, CardLooks, SessionLooks, useAskToLook } from "./CardLooks";
import { LooksProvider, useLooks } from "./useLooks";
import { AboutChip, AboutDraftChip, AboutLab } from "./AboutChip";
import { LanePicture } from "./EmptyPicture";
import { FindCards } from "./FindCards";
import { useBoardBack } from "./BoardBack";
import { aboutFieldLabel, aboutLane, type AboutAsk } from "./aboutPart";
import { layoutOf, shownLane as laneShownIn } from "./laneItems";
import { shapeOf } from "./laneShape";
import { EDIT_LANES, LaneMenu, LaneNameField, LanesSheet, NewLane, useLaneDrag, useLaneSlide } from "./LaneEdit";
import { laneOvertaken, useLaneTools, type LaneTools } from "./useLaneTools";
import { LanesHere } from "./lanesHere";
import { seededNotice, type SeedCard } from "./talkOver";
import { cardShare, followUpShare, pickedShare, pickedTaskCards, recapShare, taskCards, tasksShare, weekOn, type NextCard, type Share } from "./nextJobs";
import { OPEN_FOLLOW_UP, PLAN_FOLLOW_UP, SendOrSave, WhatNext, type NextJobs, type ShareJobs } from "./WhatNext";
import { useMakeTasks } from "./MakeTasks";
import { couldBeTasks, couldWords, marksOf, outcomeLine, outcomesOf, type Outcomes, type TaskOutcome } from "./taskOutcome";
import { unseenSeeds } from "./talkAgain";
import { CalmBand, CalmChip, CalmPanel, LaneLockLine, useCalm, type Away, type LaneLock } from "./CalmRoom";
import { calmLiveRoom } from "./calmLive";
import { CONNECT_TO, LinksLayer } from "./LinksLayer";
import { IdeaMap, SHOW_MAP } from "./IdeaMap";
import { CardWhenChip, Timeline, TimelineMenuRow, TimelineRecap, useTimelineOpen } from "./TimelineDoor";
import { TIMELINE, timelineText, whensOf, worthTelling, type Row as TimelineRow } from "./cardDays";
import { TimelineProvider, useTimeline } from "./useTimeline";
import { linksLab, linksOf, linksText } from "./links";
import { SessionPins } from "./PinBoard";
import { GUIDE_ID, guideOf, type Guide } from "./guide";
import { GuideLine } from "./GuideLine";
import { useTemplatesLab } from "./TemplateGallery";
import { SAVE_TITLE, SAVED_SAID, SaveTemplate } from "./SaveTemplate";
import { DoorKnocks, DoorScreen, useDoor } from "./KnockDoor";
import { playHop, takeHop } from "./hop";
import { useFirstField } from "./firstField";
import { pressWithoutWords } from "./pressWords";
import { isGuest } from "./door";
import { RecordBlock, RecordWords } from "./RecordBlock";
import { pastedRecord, type CardRecord } from "./cardRecord";
import { Records, sharedHere, useCardRecords, useCardText, useRecordNames } from "./useCardRecords";
import { openSourceOf, SourceChip, Sources, useCardSources } from "./SourceChip";
import { useCardsSent, type CardsSent } from "./cardsSent";
import { keysMark } from "./keysMark";
import { useBringIn } from "./BringIn";
import type { NewCard } from "./arrivals";
import type { CardSource } from "./cardSource";
import { sortTogetherLab, type HandPeer } from "./hands";
import { HandsLayer, useMyHold } from "./HandsLayer";
import { findGroups, foldedText, groupedText, groupWrites, unfoldedText, type Found } from "./clusters";
import { FindGroups } from "./FindGroups";
import { PeerGathers, shareGather } from "./PeerGathers";
import { startedNotice, type TemplateSeed } from "./welcome";
import { BoardZoom, useBoardMapLab } from "./BoardZoom";
import { FIND_LABEL } from "./find";
import { findKeys, openFind, SessionFind, useFindLab } from "./SessionFind";
import "./find.css";

/** No moments: what Occasions adds while its lab is off. */
const NO_OCCASION_MOMENTS: readonly Moment[] = [];

// Waves and notes being typed change many times a minute in a crowd; only the play layer shows them (calmPresence.ts).
keepOffBoard(PLAY_KEY, SAY_KEY, HUDDLE_KEY, INK_KEY);
import { doingOf } from "./liveNow";
import { ActivityLine, NO_WRITERS, useActivity, useCardWriters, useWritingPresence, WritingLine, writersOf, type Writer } from "./ActivityLine";
import { activityLab, type WritingAt } from "./activity";
import { SessionTips, showTipsAgain, useTipMemory, useTipsLab } from "./SessionTips";
import { TIPS_AGAIN_LABEL } from "./tips";
import { LiveVoice, RECENT_KEYS, RECENT_TITLE, useBoardVoice, useVoiceLab, VoiceLine } from "./LiveVoice";

/** The line in the notice slot when starting the live session did not go through. */
export const START_FAILED = "Could not start the session. Try again.";
/** The session went from the list while it is open here, and what comes of putting it back. */
export const OFF_LIST = "This session was taken off the list. Its cards are still here.";
const BACK_ON_LIST = "The session is back on the list";
const RELIST_FAILED = "The session was not put back on the list";
const VOTE_FAILED = "Your vote was not counted";
const UNVOTE_FAILED = "Your vote could not be taken back";
const VOTES_FAILED = "Your votes were not counted";
const UNVOTES_FAILED = "Your votes could not be taken back";
/** Undo, once a vote it would put back has gone to another card: more than the limit is not given. */
export const VOTES_SPENT = "A vote you have given to another card since was not put back.";
const REACT_FAILED = "Your reaction did not go through";
const STICKER_FAILED = "The sticker did not go on";
const PEEL_FAILED = "The sticker did not come off";
const STACK_FAILED = "The stack did not change";
/** Undo of "Find groups", when someone has changed one of its stacks or names since: theirs stays. */
export const GROUPS_PASSED = "Someone changed part of these stacks after you grouped them, so that part stays as it is.";
const NO_THEMES: readonly Theme[] = [];
const DELETE_FAILED = "The card was not deleted";
const COPY_CARD_FAILED = "The card could not be copied";
/** Undo of a move, when someone has moved or deleted the card meanwhile: their change stays. */
export const MOVE_PASSED = "Someone changed this card after you moved it, so it stays where it is.";
/** Undo of a pasted list, when cards of it have been changed or answered since: those stay. */
export const listKept = (kept: number): string =>
  kept === 1 ? "1 card was changed or voted on since you added it, so it stays." : `${kept} cards were changed or voted on since you added them, so they stay.`;
const UNDO_FAILED = "The card was not moved back";
const MOVE_FAILED = "The card was not moved";
const LAST_FAILED = "The actions were not brought in";
/** Undo of a card put in another place of its lane, when someone has moved it since: their place stays. */
export const PLACE_PASSED = "Someone moved this card after you did, so it stays where it is.";
/** Alt with an arrow key while the cards go by votes, an order nobody sets by hand. */
export const BY_VOTES_SAID = "The cards go by their votes now. Choose Oldest first in More to put them in your own order.";
const LIST_UNDO_FAILED = "The cards were not taken off the board";
const EDIT_FAILED = "The card was not changed";
const EDIT_UNDO_FAILED = "The card was not put back as it was";
/** Undo of an edit, when someone has changed the words or deleted the card meanwhile: their change stays. */
export const EDIT_PASSED = "Someone changed this card after your edit, so it stays as it is.";
/** A delete that met a change somebody made to the card in the same moment, or while this person was offline: their change stays, and the card with it. */
export const DELETE_PASSED = "Someone changed a card while you were deleting it, so it is still here. Look at it again before you delete it.";
const PUT_BACK_FAILED = "The cards could not be put back";
const LABEL_FAILED = "The label was not changed";
const LABEL_UNDO_FAILED = "The label was not put back";
/** Undo of a label, when someone has changed the card's label or deleted the card meanwhile: their change stays. */
export const LABEL_PASSED = "Someone changed this card after you labelled it, so it stays as it is.";
const RULES_FAILED = "The voting rules were not changed";
const ROUND_FAILED = "The writing round was not changed";
const PLAN_FAILED = "The session plan was not changed";
const LEAD_FAILED = "The lead was not changed";
const FLOOR_FAILED = "The floor was not changed";
const LOOK_FAILED = "The session's look was not changed";
const NAMES_FAILED = "Names were not turned on or off";
const SIGN_FAILED = "Your name was not put on the card";
/** Session templates (Labs): moving the session on to its next step failed. */
const GUIDE_FAILED = "The step was not changed";
const WARM_FAILED = "The warm-up was not changed";
const WARM_ANSWER_FAILED = "Your answer did not go through";
const WARM_LAND_FAILED = "The warm-up's result did not go on the board";
/** Writing round (Labs): no card turning over. */
const NO_TURN: ReadonlyMap<string, number> = new Map();
const NO_TICKS: readonly number[] = [];
const NO_MOMENTS: readonly RewindMoment[] = [];
const NO_TALLY = { cards: 0, people: 0 };
const REWIND_SAID = "Looking back at the session. The board is read only until you go back to now.";
const NOW_SAID = "Back to now.";
const PARK_FAILED = "The card was not parked";
const BACK_FAILED = "The card did not come back";
const NO_TICKETS: readonly Ticket[] = [];
const CALL_FAILED = "The card was not put on the table";
const AGREE_FAILED = "Your agreement was not saved";
const DECIDE_FAILED = "The card was not decided";
const NO_AGREEMENT: Agreement = { call: null, agreed: [], sealed: new Map() };
/** The rows of the two long menus that wait one step behind (menuRows.tsx). */
export const MORE_SESSION = "More for this session", MORE_CARD = "More for this card";
/** The names the waiting rows of More stand under when most of Labs is on (menuRows.tsx), in the order they are drawn. */
const MORE_NAMES: readonly RowGroup[] = [
  { id: "run", label: "Do something together", icon: "play" },
  { id: "people", label: "Talk and join in", icon: "chat" },
  { id: "room", label: "Set up the room", icon: "sliders" },
  { id: "board", label: "See the cards another way", icon: "columns" },
  { id: "keep", label: "Keep and share", icon: "upload" },
  { id: "find", label: "Find and shortcuts", icon: "search" },
];
/** The line near the cards while the votes are hidden; whoever runs the session also gets Show votes beside it. */
export const VOTES_HIDDEN = "Votes are hidden until they are shown.";
/** What the session menu and the line near the cards call showing hidden votes, and how long the counts take to come in. */
export const SHOW_VOTES = "Show votes";
export const HIDE_VOTES = "Hide votes for now";
export const REVEAL_MS = 900;
/** The line over the draft of a card that someone deleted while it was being edited here. */
export const EDIT_GONE = "This card was deleted while you were editing it. Copy your draft if you still need it.";
/** Said in a card's edit on a phone when someone else moved the card to a lane not shown; the lane's name follows. */
export const EDIT_MOVED = "This card moved to";
/** The lines over the words of a card edit made offline that did not survive reconnecting: someone else's change, or a delete, came first. */
export const EDIT_OVERTAKEN = "Someone changed this card while you were offline, so your edit was not saved. Copy your words if you still need them.";
export const EDIT_GONE_OFFLINE = "This card was deleted while you were offline, so your edit was not saved. Copy your words if you still need them.";
const ORDERS: { value: Order; label: string }[] = [{ value: "written", label: "Oldest first" }, { value: "votes", label: "Most votes first" }];

/** Where a ⋯ menu opens: under its button, right edges lined up. */
const MENU_WIDTH = 248;
/** With more lanes to go to than this, they are one step behind "Move to" in a card's menu. */
const MOVES_IN_MENU = 3;
/** The session menu with the longer words of Use this shape in another project (Labs) in it. */
const TAKE_WIDTH = 288;
type MenuAt = { x: number; y: number };
const menuAt = (e: MouseEvent): MenuAt => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - MENU_WIDTH, y: r.bottom + 4 };
};

/** Card reactions: the row of reactions opens under the React button, its right edge lined up. */
const reactMenuAt = (e: MouseEvent): MenuAt => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - REACT_WIDTH, y: r.bottom + 4 };
};
/** The reactions sit in one row, so Left and Right move along it too (the menu itself answers Up, Down, Home and End). */
const rowKeys = (e: KeyboardEvent) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const here = e.currentTarget as HTMLElement;
  const row = [...(here.parentElement?.querySelectorAll<HTMLElement>("button") ?? [])];
  const i = row.indexOf(here);
  if (i < 0) return;
  e.preventDefault();
  const rtl = getComputedStyle(here).direction === "rtl";
  const step = (e.key === "ArrowRight") !== rtl ? 1 : -1;
  row[(i + step + row.length) % row.length]?.focus();
};

/** For a failed change to a card, the change (`what`) and the card (`of`): doing it again to that card puts the line away. */
interface Notice {
  text: string; tone: "ok" | "error"; what?: string; of?: string;
  /** Makes the same change once more (tryAgain.ts): the line then has a Try again button. */
  again?: () => void;
  /** Something this person can do about it, on a button of its own. */
  offer?: { label: string; run: () => void };
}

/** How long a card that moved to another lane stays marked, so the eye can find where it went. */
export const LANDED_MS = 1600;
/** How long the card taken off screen takes to leave; the CSS exit is a little shorter. */
export const STAGE_EXIT_MS = 200;
/** How long the old card's text stays on the stage while the new one fades in over it (CSS: --dur-enter). */
export const STAGE_SWAP_MS = 200;
/** The quiet line read out to people who are not the host when the host puts another card on screen. */
export const ON_SCREEN_SAID = "The host put a card on screen.";
/** The lines read out to everyone when the live session starts and when it ends. */
export const SESSION_STARTED_SAID = "The session has started.";
export const SESSION_ENDED_SAID = "The session has ended.";
/** How long a card someone else just added stays marked as new. */
export const ARRIVED_MS = 3000;
/** How long the quiet "Saved" tick stays on a card after its new text is saved (its CSS fade is --dur-loop-fast). */
export const SAVED_MS = 1200;
/** What the line under a lane's field says once Escape has left words in it, and for how long. */
export const DRAFT_KEPT = "Kept as a draft";
export const DRAFT_KEPT_MS = 2500;
/** The line on a card whose edit Escape closed with its words kept: only this person sees it, and a press opens the edit again. */
export const CHANGE_KEPT = "Kept your change";
const NONE: ReadonlySet<string> = new Set();
const NO_ORDER: readonly string[] = [];
/** Writing round (Labs): no card face down. */
const NO_DOWN: readonly Down[] = [];
/** How long the cards of a round that ended keep turning over, the last of them included. */
const TURN_MS = 2400;

interface CardActions {
  /** `said`: pressed from the keyboard on the card, so the result is read out once it lands. */
  vote(c: CardView, said?: boolean): void;
  /** Several votes on a card (Labs): puts one more of this person's votes on a card they voted for. */
  addVote(c: CardView): void;
  /** Gives the card one label, or takes it off (null). */
  label(c: CardView, label: Label | null): void;
  /** Card reactions (Labs): adds this person's reaction of that kind, or takes it back when it is already theirs. */
  react(c: CardView, kind: ReactionKind): void;
  /** Stickers and stamps (Labs): puts this person's sticker of that kind on the card ("toggle" takes it off again when it
   *  is there; a spot puts it, or moves it, where the card was pressed), or takes it off ("off"). */
  sticker(c: CardView, kind: StickerKind, how: "toggle" | "off" | { x: number; y: number }): void;
  move(c: CardView, lane: string): void;
  /** Puts the card one place up (-1) or down (1) in its lane. */
  step(c: CardView, by: -1 | 1): void;
  /** Settles true once the new text is stored, false when it was not (the board says why). */
  rewrite(c: CardView, text: string): Promise<boolean>;
  /** Copies the card's words. Settles true once they are on the clipboard; the board says why when they are not. */
  copy(c: CardView): Promise<boolean>;
  /** Opens the card's details (CardDetails.tsx). */
  details(c: CardView): void;
  remove(c: CardView): void;
  /** Selects the card, or lets it go; `range`: with every card between it and the last one pressed in its lane. */
  pick(c: CardView, range: boolean): void;
  /** Selects every card of the card's lane. */
  pickLane(c: CardView): void;
  /** Takes the selection on from this card to the one the keyboard goes to, or begins it. */
  pickNext(c: CardView, to: string): void;
  /** Whether any card is selected, so a plain press on another one selects it too. */
  picking(): boolean;
  /** The cards that go when this one is dragged: every selected card when it is one of them, else it alone. */
  going(c: CardView): readonly CardView[];
  /** The same steps for every selected card, each as one step that Undo takes back. `only`: for these cards and no others. */
  moveMany(lane: string, only?: readonly CardView[]): void;
  labelMany(label: Label | null): void;
  removeMany(): void;
  /** One vote on each selected card without one of this person's, if there are enough left; with a vote on all, takes them back. */
  voteMany(): void;
  copyMany(): Promise<boolean>;
  /** What the card can do about its task now (CardTask.tsx): open it on the Board, or make one. Null for neither. */
  task(c: CardView): CardTaskStep | null;
  /** Parking lot (Labs): whether a card can be parked now, and parking it (with any stack under it). */
  canPark(): boolean;
  park(c: CardView): void;
  /** Agree together (Labs): whether this person may put a card on the table, and doing so. */
  canCall(): boolean;
  /** Somebody has put a card of this session on its timeline: the menu offers it for this one too. */
  dated(): boolean;
  call(c: CardView): void;
  /** Make an app from this card: its words go to Builder's prompt box (handoff.ts). */
  app(c: CardView): void;
  /** Send to… (nextJobs.ts): this card's words to an app the person picks. */
  send(c: CardView): void;
  /** Kudos (Labs, Kudos.tsx): whether the card's writer can be thanked from it now, and opening the give sheet for it. */
  canKudos(c: CardView): boolean;
  kudos(c: CardView): void;
  /** Card stacks (Labs): puts the card (and any stack under it) into the stack `onto` is in, or under `onto`. */
  stack(c: CardView, onto: CardView): void;
  /** Card stacks: takes the card out of its stack; `spread` takes every card out of the stack this card is on top of. */
  unstack(c: CardView): void;
  spread(top: CardView): void;
  /** Idea maps (Labs): opens "Connect to…" for the card; left out while the lab is off. */
  connect?(c: CardView): void;
  /** Card stacks: names the stack this card is on top of; null or blank takes the name off. */
  nameStack(top: CardView, name: string | null): void;
  show(id: string | null): void;
  look(id: string): void;
  /** Keep the room calm (Labs): the host takes a card off everyone's board, with a way to bring it back. Absent otherwise. */
  hide?(c: CardView): void;
  /** Names off (Labs): puts this person's name on an anonymous card they wrote on this device. */
  sign(c: CardView): void;
  /** A card's open edit, kept by the session so it outlives the card's place on screen: a card moved to another lane
   *  while it is being edited opens there with the same draft, and one deleted meanwhile leaves its draft to copy. */
  kept(id: string): CardDraft | null;
  /** Shows only the cards with this label, or by this person, on this screen (FindCards.tsx). */
  only(what: { label: Label } | { by: string }): void;
  /** An edit that Escape closed with its words kept, waiting for Edit. */
  aside(id: string): CardDraft | null;
  keep(id: string, draft: CardDraft | null): void;
}

type LaneOption = { value: string; label: string };

/** The plain words for the card keys: on the card's own tooltip, and in the line under the board. */
export const CARD_KEYS = "Arrow keys move between cards. V votes, E edits, L labels, X selects, number keys pick the lane";
const READ_KEYS = "Arrow keys move between cards";
const cardTitle = (readonly: boolean) => readonly ? READ_KEYS : CARD_KEYS;

/** The menu row, and what a press on a card's label does. */
export const onlyLabel = (l: Label): string => `Show only ${LABEL_TEXT[l]} cards`;
export const onlyBy = (name: string): string => `Show only cards by ${name}`;

/** Whether a menu or a dialog has the keyboard, so card keys leave it alone. */
const overlayOpen = () => document.querySelector('[role="menu"], [role="dialog"]') !== null;

const cardsIn = (parent: Element | null | undefined): HTMLElement[] =>
  parent ? [...parent.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains("card")) : [];

/**
 * Where an arrow key goes from a card: up and down within its lane, left and right to the nearest card of the next lane
 * that has cards (nearest by height on screen, then by place in the list). `null`: nowhere further; `undefined`: not an
 * arrow key.
 */
export function cardStep(from: HTMLElement, key: string): HTMLElement | null | undefined {
  if (key === "ArrowUp" || key === "ArrowDown") {
    const list = cardsIn(from.parentElement);
    return list[list.indexOf(from) + (key === "ArrowUp" ? -1 : 1)] ?? null;
  }
  if (key !== "ArrowLeft" && key !== "ArrowRight") return undefined;
  const lanes = [...(from.closest(".lanes")?.querySelectorAll<HTMLElement>("section.lane:not([hidden])") ?? [])];
  const here = from.closest<HTMLElement>("section.lane");
  if (!here) return null;
  const rtl = getComputedStyle(here).direction === "rtl";
  const step = (key === "ArrowRight") !== rtl ? 1 : -1;
  const index = cardsIn(from.parentElement).indexOf(from);
  const r = from.getBoundingClientRect();
  const mid = r.top + r.height / 2;
  for (let i = lanes.indexOf(here) + step; i >= 0 && i < lanes.length; i += step) {
    const list = cardsIn(lanes[i]?.querySelector("ul"));
    const first = list[0];
    if (!first) continue;
    let best = first, bestDistance = Infinity, bestOffset = Infinity;
    list.forEach((c, j) => {
      const b = c.getBoundingClientRect();
      const distance = Math.abs(b.top + b.height / 2 - mid), offset = Math.abs(j - index);
      if (distance < bestDistance || (distance === bestDistance && offset < bestOffset)) {
        best = c; bestDistance = distance; bestOffset = offset;
      }
    });
    return best;
  }
  return null;
}

/** A card being dragged to another lane: which card, the lane it is leaving, and every card that goes when it is one of several
 *  selected ones. */
export interface Dragging { id: string; from: string; all?: ReadonlySet<string> }

/** Whether a lane takes the card being dragged: a writable board, and a lane other than the one it is in. */
export const dropsOn = (drag: Dragging | null, lane: string, readonly: boolean): boolean =>
  drag !== null && !readonly && drag.from !== lane;

/**
 * Where a card dropped on another lane will stand among its cards: how many come before it in the board's order (by when
 * they were written or where they were put by hand, or by votes). The drop line is drawn there, so it shows where the card really goes.
 */
export function dropIndex(cards: readonly CardView[], c: CardView, byVotes: boolean): number {
  let n = 0;
  for (const o of cards) {
    if (o.id === c.id) continue;
    const first = byVotes && o.votes !== c.votes ? o.votes > c.votes : byPlace(o, c) < 0;
    if (first) n++;
  }
  return n;
}

/** Where, from the top of a lane's list, the drop line goes for a card that will stand at `index`: in the gap above
 *  the card now there, or under the last one. */
function dropLineY(ul: HTMLElement, index: number): number {
  const cards = [...ul.children].filter((n): n is HTMLElement => n instanceof HTMLElement && n.classList.contains("card"));
  const half = (parseFloat(getComputedStyle(ul).rowGap) || 0) / 2;
  const at = cards[Math.min(index, cards.length)];
  const last = cards[cards.length - 1];
  const y = at ? at.offsetTop - half : last ? last.offsetTop + last.offsetHeight + half : 0;
  return Math.max(0, Math.round(y - 1));
}

/** How near an edge the pointer has to be, while dragging, for a lane's list to scroll, and the most it scrolls a frame. */
const EDGE_ZONE = 48;
const EDGE_MAX = 14;
/**
 * How far to scroll a list this frame while a card is dragged near one of its edges: towards that edge, faster the
 * closer the pointer is, never more than `max`; nothing away from the edges.
 */
export function edgeStep(pos: number, start: number, end: number, zone = EDGE_ZONE, max = EDGE_MAX): number {
  const z = Math.min(zone, (end - start) / 4);
  if (z <= 0 || pos < start - z || pos > end + z) return 0;
  const intoTop = start + z - pos;
  if (intoTop > 0) return -Math.min(max, Math.ceil((max * intoTop) / z));
  const intoBottom = pos - (end - z);
  if (intoBottom > 0) return Math.min(max, Math.ceil((max * intoBottom) / z));
  return 0;
}

/**
 * Whether pressing here may start dragging the card: a mouse or a pen (touch keeps the card's menu), and never from
 * its buttons, its edit field or anything else in it a person presses or types in.
 */
export function grabbable(target: EventTarget | null, card: Element, pointerType: string): boolean {
  if (pointerType === "touch") return false;
  if (!(target instanceof Element) || !card.contains(target)) return false;
  const control = target.closest("button, a, input, textarea, select, form, [contenteditable], [role=menu]");
  return control === null || !card.contains(control);
}

/**
 * Whether a right click here opens the card's own menu. Where a person writes, on a link and over words they have marked, the
 * browser's menu is the useful one (paste, copy the address, copy).
 */
export function ownMenu(target: EventTarget | null, card: Element, marked: Pick<Selection, "isCollapsed" | "anchorNode"> | null): boolean {
  if (!(target instanceof Element) || !card.contains(target) || target.closest("a, input, textarea, [contenteditable], [role=menu]")) return false;
  return !marked || marked.isCollapsed || !card.contains(marked.anchorNode);
}

interface CardProps {
  view: CardView; laneOptions: LaneOption[]; /** Every lane in order, for the 1 2 3 keys, when `laneOptions` leaves out the lanes a card cannot move to (Keep the room calm). */ laneKeys?: LaneOption[]; lane: Lane; readonly: boolean; onScreen: boolean; canShow: boolean; act: CardActions;
  /** Keep the room calm (Labs, calm.ts): the card's lane is locked, so it can still be voted on and reacted to, but not
   *  edited, labelled, moved, stacked or deleted. */
  fixed?: boolean;
  /** Dragging this card starts (a view) or ends (null); not given where cards cannot be dragged. */
  onDrag?: (c: CardView | null) => void;
  /** Selected, with others or alone (picked.ts). */
  picked?: boolean;
  /** This card is the one being dragged. */
  dragged?: boolean;
  /** The lane's clear leader by votes (see topOf). */
  top?: boolean;
  /** While the lane goes by votes: the card's place among its first three (see ranksOf), in place of "Top". */
  rank?: Rank;
  /** The card has just arrived in this lane from another one. */
  landed?: boolean;
  /** This person moved it here: the lane scrolls so it is in sight. */
  follow?: boolean;
  /** Someone else has just added it: marked as new for a moment, without moving focus or scrolling. */
  arrived?: boolean;
  /** The lane's one card that Tab stops on; the arrow keys reach the others. */
  current?: boolean;
  /** Someone else moved the card to this lane, not shown, while it is being edited here (one lane at a time). */
  away?: string;
  /** The votes are hidden: the card says only whether this person voted for it. */
  veiled?: boolean;
  /** This person has no votes left: why, said on a vote they have not given (it stays pressable and says so again). */
  spent?: string;
  /** Several votes on a card (Labs): the session has a vote limit and the lab is on, so a card can take more votes. */
  coins?: boolean;
  /** Hidden votes are being shown: the card's place in its lane, so the counts come in one after another. */
  reveal?: number;
  /** Light up (Labs): the most votes any card on the board has; left out while the lab is off. */
  most?: number;
  /** Light up: each person here by name, to draw a voter's face in the colour they have in the header. */
  hues?: ReadonlyMap<string, number>;
  /** Catch up (Labs): what came in on this card since this person was last here ("New", "2 new votes"). */
  mark?: string;
  /** Catch up: the walk has just reached this card (a new number each time, so the card glows again). */
  pulse?: number;
  /** Card reactions (Labs): the card's reactions; left out while the lab is off, so no React button shows. */
  reactions?: readonly ReactionView[];
  /** Card reactions: this person, to say "you" in a reaction's names. */
  meId?: string;
  /** Stickers and stamps (Labs): the card's stickers; left out while the lab is off, so no Add a sticker row shows. */
  stuck?: readonly StickerView[];
  /** Card stacks (Labs): how many cards are under this one, and the votes of the whole stack; left out otherwise. */
  stackMore?: number;
  stackVotes?: number;
  /** The stack is open: the cards under this one are shown below it. */
  stackOpen?: boolean;
  /** This card is in a stack, shown while the stack is open. */
  tucked?: boolean;
  /** The cards the menu's "Stack onto" offers; left out while the lab is off. */
  stackChoices?: (id: string) => readonly CardView[];
  /** A card being dragged may be dropped on this one, to go into a stack with it. */
  stackable?: boolean;
  onStackToggle?: (id: string) => void;
  onStackDrop?: (onto: CardView) => void;
  /** The name of the stack this card is on top of, if it has one. */
  stackName?: string;
  /** Writing round (Labs): the round has just ended and this card was face down; its place in the order written, so the
   *  cards turn over one after another. */
  turn?: number;
  /** Agree together (Labs): the card was decided, and who agreed. */
  sealed?: Sealed;
  /** Names off (Labs): an anonymous card this person wrote on this device. Only they see that it is theirs, and only they
   *  can put their name on it. */
  ownAnon?: boolean;
}
const NO_HUES: ReadonlyMap<string, number> = new Map();
const NO_REACTS: readonly ReactionView[] = [];
const NO_STICKERS: readonly StickerView[] = [];
const ON_BOARD = () => true;
const NO_CHOICES: readonly CardView[] = [];
/** Drag events a card took as a drop into a stack: the lane under it then leaves them alone. */
const stackClaims = new WeakSet<Event>();
/** Light up: a flick or a sticker that has played is marked, so a move in the page (votes reordering the lane) does not
    play it again (the browser restarts a moved element's animations). */
const settled = (e: AnimationEvent) => { (e.target as HTMLElement).dataset.in = ""; };

const CardItem = memo(function CardItem({ view, laneOptions, laneKeys = laneOptions, lane, readonly, onScreen, canShow, act, onDrag, picked = false, dragged = false, top = false, rank, landed = false, follow = false, arrived = false, current = false, away, veiled = false, spent, coins = false, reveal, most, hues = NO_HUES, mark, pulse, reactions, meId = "", stuck, stackMore = 0, stackVotes = 0, stackOpen = false, tucked = false, stackChoices: choicesFor, stackable = false, onStackToggle, onStackDrop, stackName, turn, sealed, fixed = false, ownAnon = false }: CardProps) {
  const [draft, setDraftNow] = useState<CardDraft | null>(() => act.kept(view.id));
  const setDraft = (d: CardDraft | null) => { act.keep(view.id, d); setDraftNow(d); };
  const [aside, setAside] = useState<CardDraft | null>(() => act.aside(view.id));
  const el = useRef<HTMLLIElement>(null);
  // Cards you can pick up (Labs, tactile.ts): the card leans at rest and is carried by a picture that swings in the hand.
  const tactile = useTactileOn();
  // Set on each press: whether a drag that follows may pick the card up (see grabbable).
  const grab = useRef(true), touched = useRef(false);
  // Editing puts the pointer in the field, and Save, Cancel or Escape hands the keyboard back to the card.
  const keyEdit = useRef(false);
  const editing = draft !== null;
  // The card keeps the height it had while reading, so the field takes its place without the card jumping; any growth
  // then follows the field as it fades in.
  const [hold, setHold] = useState<number | null>(null);
  // The quiet "Saved" or "Copied" tick: a new key each time, so a second save plays it again.
  const [done, setDone] = useState<{ word: "Saved" | "Copied"; n: number } | null>(null);
  const tell = (word: "Saved" | "Copied") => { if (alive.current) setDone((d) => ({ word, n: (d?.n ?? 0) + 1 })); };
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), SAVED_MS);
    return () => clearTimeout(t);
  }, [done]);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // A card that moved lane while being edited opens in its new place with the draft; the keyboard follows if it was lost.
  // An edit found again on coming back to the session waits quietly: opening a session never starts in a field.
  useLayoutEffect(() => {
    const a = document.activeElement;
    if (draft !== null && !draft.back && (a === null || a === document.body)) el.current?.querySelector<HTMLTextAreaElement>(".card-edit textarea")?.focus();
  }, []);
  // Before the first paint, so the field's foot line shows with it and the card grows once, not twice.
  useLayoutEffect(() => {
    if (!keyEdit.current) return;
    if (editing) el.current?.querySelector<HTMLTextAreaElement>(".card-edit textarea")?.focus();
    else { keyEdit.current = false; el.current?.focus(); }
  }, [editing]);
  // The count rolls the way it changed, once per change; a card drawn for the first time does not roll.
  const seenVotes = useRef(view.votes);
  const tick = useRef<"up" | "down" | null>(null);
  // Light up: each vote that lands flicks the card once, like a bulb coming on (a new key each time, see .card-flick).
  const flick = useRef(0);
  if (view.votes !== seenVotes.current) {
    tick.current = view.votes > seenVotes.current ? "up" : "down";
    if (tick.current === "up") flick.current += 1;
    seenVotes.current = view.votes;
  }
  const lit = most !== undefined;
  const heat = lit ? heatOf(view.votes, most) : 0;
  const stickers = useMemo(() => (lit && view.voters.length > 0 ? stickersOf(view.id, view.voters, hues) : null), [lit, view.id, view.voters, hues]);
  useEffect(() => {
    if (!landed || !follow) return;
    el.current?.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [landed, follow]);
  // Kept here, not in the session, so opening one card's menu re-renders only that card.
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // The "On screen" tag fades out for a moment when the card is taken off screen (or another card replaces it).
  const tagLeaving = useLeaving(onScreen);
  const { card } = view;
  // Faces (Labs): the colour of the person who wrote the card (yours stay plain on your own screen); drawn only with the lab on.
  const byHue = card.by && !card.fromApp && card.by.id !== meId ? writerHue(card.by.name, hues) : undefined;
  // Keeping the session in step (Trail, Labs): what Builder wrote fades in gently, also when its words were written again.
  // Reduced motion (Settings, else the system) or a hidden frame: it simply appears.
  const told = arrived && !!card.fromApp && motionLevel() === "full" && !frameHidden();
  const short = oneLine(useCardText(card), 40);
  // A long card shows its first few lines; "Show more" opens the rest in place, and "Show less" folds it again.
  const textEl = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const p = textEl.current;
    if (!p || open) return;
    const measure = () => setLong(p.scrollHeight > p.clientHeight + 1);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(p);
    return () => ro.disconnect();
  }, [card.text, open, draft === null]);
  const textId = `card-text-${view.id}`;
  // A room refresh must not turn a peer's newer text into the base of our older draft.
  const changed = draft !== null && draft.base.text !== card.text;
  const startEdit = () => {
    const h = el.current?.getBoundingClientRect().height;
    setHold(h ? Math.round(h) : null);
    keyEdit.current = true;
    setDraft(aside ? { base: aside.base, text: aside.text } : { base: card, text: card.text });
    setAside(null);
  };
  const stopEdit = () => { keyEdit.current = true; setHold(null); setDraft(null); };
  // Escape closes the edit but not the words: a change made in it waits on this device, and Edit opens it again.
  const leaveEdit = () => {
    const left = draft !== null && draft.text.trim() !== "" && draft.text.trim() !== draft.base.text ? { base: draft.base, text: draft.text, aside: true } : null;
    stopEdit();
    if (left) { act.keep(view.id, left); setAside(left); }
  };
  const save = () => {
    if (!draft || changed || readonly) return;
    const text = draft.text.trim();
    if (text !== "" && text !== card.text) {
      const kept = { base: draft.base, text };
      void act.rewrite({ ...view, card: draft.base }, text).then((ok) => {
        if (!alive.current) return;
        if (ok) tell("Saved");
        // Not stored: the edit opens again with what was written, so Save tries again and nothing has to be retyped.
        else setDraftNow((d) => { if (d !== null) return d; act.keep(view.id, kept); return kept; });
      });
    }
    stopEdit();
  };
  const copyWords = () => { void (picked ? act.copyMany() : act.copy(view)).then((ok) => { if (ok) tell("Copied"); }); };
  const votes = veiled ? "votes hidden" : view.votes === 1 ? "1 vote" : `${view.votes} votes`;
  // A vote this person has not given, with no votes left: still pressable, so it can say why, but not offered as a press.
  const held = spent !== undefined && !view.mine && !readonly;
  const label = isLabel(card.label) ? card.label : null;
  // Selected and On screen say more than the marks after them, which wait.
  const calm = picked || onScreen;
  // The menu of a card that is selected with others acts on all of them, as the keys and the bar do.
  const several = menu && picked ? act.going(view).length : 1;
  // Each row closes the menu first, then acts.
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  // Action items (Labs; ActionStamps.tsx): the card's stamp, and "Make it an action" in its menu.
  const actionItems = useActionItemsHere(), actionStep = menu ? actionItems?.step(view.id) : null;
  // Card reactions (Labs): the row of reactions to pick from, under the card's React button.
  const [reactAt, setReactAt] = useState<MenuAt | null>(null);
  const reactPick = (k: ReactionKind) => () => { setReactAt(null); act.react(view, k); };
  // Who voted (WhoVoted.tsx): from the menu's row, or by holding the vote button.
  const [votersAt, setVotersAt] = useState<MenuAt | null>(null);
  const holdVote = useHoldPress(view.voters.length > 0, (b) => { const r = b.getBoundingClientRect(); setVotersAt({ x: r.left, y: r.bottom + 4 }); });
  // Stickers and stamps (Labs): the set to pick from, opened from the card's menu.
  const [stickAt, setStickAt] = useState<MenuAt | null>(null);
  // Replace rows in place; Back returns to the opener in this card's menu.
  const [menuView, setMenuView] = useState<"main" | "label" | "move" | "stack" | "more">("main");
  const canDraw = useCanDraw();
  const labelRow = useRef<HTMLSpanElement>(null), moveRow = useRef<HTMLSpanElement>(null), stackRow = useRef<HTMLSpanElement>(null), moreRow = useRef<HTMLSpanElement>(null), backRow = useRef<HTMLSpanElement>(null);
  const switched = useRef<typeof menuView | null>(null);
  /** The view the label, lane or stack choices were opened from: Back goes there. */
  const menuParent = useRef<"main" | "more">("main");
  const openMenu = (at: MenuAt | null) => { switched.current = null; setMenuView("main"); setMenu(at); };
  // The same menu by a right click or the context-menu key, where it was asked for. A resting finger selects the card (holdPick.ts).
  const onRightClick = (e: MouseEvent) => {
    const card = e.currentTarget as HTMLElement;
    if ((touched.current && (e.clientX || e.clientY)) || e.defaultPrevented || !ownMenu(e.target, card, window.getSelection())) return;
    e.preventDefault();
    const r = card.getBoundingClientRect();
    openMenu(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.right - MENU_WIDTH, y: r.top + 28 });
  };
  useLayoutEffect(() => {
    const from = switched.current;
    if (!from || !menu) return;
    switched.current = null;
    const enabled = 'button[role="menuitem"]:not(:disabled)';
    const row = menuView === "label" || menuView === "move" || menuView === "stack" || (menuView === "more" && from === "main") ? backRow.current : from === "label" ? labelRow.current : from === "move" ? moveRow.current : from === "more" ? moreRow.current : stackRow.current;
    // A peer can remove the last stack target while those choices are open.
    (row?.closest<HTMLElement>(enabled) ?? labelRow.current?.closest('[role="menu"]')?.querySelector<HTMLElement>(enabled))?.focus();
  }, [menuView, menu]);
  const showMenu = (v: typeof menuView) => () => {
    switched.current = menuView;
    if (v === "label" || v === "move" || v === "stack") menuParent.current = menuView === "more" ? "more" : "main";
    setMenuView(v);
  };
  const menuBack = () => showMenu(menuParent.current)();
  // Its task on the Board (CardTask.tsx): open it or make one, read only while its menu is open.
  const taskStep = menu ? act.task(view) : null;
  const askToLook = useAskToLook(view.id);
  // Card stacks (Labs): the cards this one could go into a stack with, read only while its menu is open.
  const choices = menu && choicesFor && !tucked ? choicesFor(view.id) : NO_CHOICES;
  // A card dragged over the middle of this one goes into a stack with it; over its top or bottom edge, the lane takes it.
  const [stackOver, setStackOver] = useState(false);
  // Naming the stack this card is on top of: a short field in place of the name, opened from the menu.
  const [naming, setNaming] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => { if (naming !== null) nameField.current?.focus(); }, [naming !== null]);
  useEffect(() => { if (stackMore === 0 || readonly) setNaming(null); }, [stackMore, readonly]);
  const saveName = () => {
    if (naming === null) return;
    const name = naming.trim();
    setNaming(null);
    if (name !== (stackName ?? "")) act.nameStack(view, name === "" ? null : name);
    el.current?.focus();
  };
  const onNameKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat) return;
    e.preventDefault();
    e.stopPropagation();
    setNaming(null);
    el.current?.focus();
  };
  useEffect(() => { if (!stackable) setStackOver(false); }, [stackable]);
  const onStackOver = (e: DragEvent) => {
    if (!stackable) return;
    const r = el.current?.getBoundingClientRect();
    const y = r ? e.clientY - r.top : 0;
    // A card with no size on screen (a page being tested) takes the drop anywhere on it.
    const middle = !r || r.height === 0 || (y > r.height / 4 && y < (r.height * 3) / 4);
    if (!middle) { if (stackOver) setStackOver(false); return; }
    e.preventDefault();
    stackClaims.add(e);
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    if (!stackOver) setStackOver(true);
  };
  const onStackLeave = (e: DragEvent) => {
    const to = e.relatedTarget;
    if (to instanceof Node && el.current?.contains(to)) return;
    setStackOver(false);
  };
  const onStackDropHere = (e: DragEvent) => {
    if (!stackable || !stackOver) return;
    e.preventDefault();
    stackClaims.add(e);
    setStackOver(false);
    onStackDrop?.(view);
  };
  // Card keys work only on the card itself: never in its field or buttons, with a menu open, or with a modifier held.
  const onKeyDown = (e: KeyboardEvent) => {
    const self = el.current;
    if (!self || e.target !== self || e.defaultPrevented || e.isComposing || menu || draft !== null || overlayOpen()) return;
    if (modPressed(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c") {
      // Words someone has selected are what they mean to copy: the browser does that.
      if (e.repeat || (getSelection()?.toString() ?? "") !== "") return;
      e.preventDefault();
      copyWords();
      return;
    }
    if (modPressed(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      if (!e.repeat) act.pickLane(view);
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && !readonly) {
      e.preventDefault();
      if (!e.repeat) act.step(view, e.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const to = cardStep(self, e.key);
      act.pickNext(view, to?.dataset.card ?? view.id);
      to?.focus();
      return;
    }
    const next = cardStep(self, e.key);
    if (next !== undefined) { e.preventDefault(); next?.focus(); return; }
    const k = e.key.toLowerCase();
    if (k === KEYS.pick && !e.repeat) { e.preventDefault(); act.pick(view, e.shiftKey); return; }
    if (k === KEYS.details && !e.repeat && !e.shiftKey) { e.preventDefault(); act.details(view); return; }
    if (k === KEYS.source && !e.repeat) { if (openSourceOf(self)) e.preventDefault(); return; }
    if (k === KEYS.task && !e.repeat && !e.shiftKey) { const step = act.task(view); if (step) { e.preventDefault(); step.run(); } return; }
    if (k === KEYS.by && !e.repeat && !e.shiftKey) { if (card.by) { e.preventDefault(); act.only({ by: card.by.id }); } return; }
    if (readonly || e.repeat) return;
    if (k === KEYS.vote) { e.preventDefault(); if (picked && act.going(view).length > 1) act.voteMany(); else act.vote(view, true); }
    else if (k === KEYS.edit && !fixed) { e.preventDefault(); startEdit(); }
    else if (k === KEYS.label && !fixed) { e.preventDefault(); const next = nextLabel(card.label); if (picked) act.labelMany(next); else act.label(view, next); }
    else if (k === KEYS.answer) { if (startAnswer(self)) e.preventDefault(); }
    else if (DELETE_KEYS.includes(e.key) && !fixed) { e.preventDefault(); if (picked) act.removeMany(); else act.remove(view); }
    else if (!fixed) {
      const named = laneKeys[laneOfKey(e.key, laneKeys.length) ?? -1];
      const to = named && laneOptions.find((o) => o.value === named.value);
      if (to) { e.preventDefault(); if (picked) act.moveMany(to.value); else act.move(view, to.value); }
    }
  };
  // Shift, Ctrl or Command and a press select the card; once any is selected, a plain press does too, for a finger. Never from
  // its buttons or a field, and never in place of words someone has just selected in it.
  const picks = (e: MouseEvent) => draft === null && naming === null && grabbable(e.target, e.currentTarget as HTMLElement, "mouse");
  const onPress = (e: MouseEvent) => {
    if (e.defaultPrevented || !picks(e)) return;
    const asked = e.shiftKey || modPressed(e), words = (getSelection()?.toString() ?? "") !== "";
    // A plain press on the label or the writer's name shows only the cards that share it, unless cards are being selected.
    if (!asked && !act.picking() && !words) {
      const only = (e.target as Element).closest<HTMLElement>("[data-only]")?.dataset.only;
      if (only === "label" && label) act.only({ label });
      else if (only === "by" && card.by) act.only({ by: card.by.id });
      return;
    }
    if (!asked && words) return;
    e.preventDefault();
    act.pick(view, e.shiftKey);
    el.current?.focus();
  };
  // A second way to move a card, beside its menu: pick it up with a mouse or pen and drop it on another lane.
  const canDrag = onDrag !== undefined && !readonly && draft === null && menu === null && naming === null;
  // Picked up, the card is drawn lifted for the picture under the pointer (the browser takes it just after dragstart);
  // a frame later the place it left turns into a faint dashed outline, so the lane does not jump. If the drag is called
  // off (Escape, or let go away from a lane), the card settles back into that place.
  const [lift, setLift] = useState(0);
  const [back, setBack] = useState(false);
  const wasDragged = useRef(dragged);
  useEffect(() => {
    if (wasDragged.current === dragged) return;
    wasDragged.current = dragged;
    if (!dragged) setLift(0);
    // Carried (Cards you can pick up), the picture in the hand takes the card back itself.
    setBack(!dragged && motionLevel() === "full" && !tactile);
  }, [dragged]);
  const onDragStart = (e: DragEvent) => {
    const self = el.current;
    if (!canDrag || !grab.current || !self || e.target !== self) { e.preventDefault(); return; }
    // How many go: with several selected, the picture under the pointer says so.
    const going = act.going(view);
    setLift(going.length);
    requestAnimationFrame(() => { if (alive.current) setLift(0); });
    const dt = e.dataTransfer;
    if (dt) {
      dt.effectAllowed = "move";
      dt.setData("text/plain", going.length > 1 ? pickedText(going) : card.text);
      // The picture under the pointer is the card itself, held where it was pressed.
      const r = self.getBoundingClientRect();
      dt.setDragImage?.(self, Math.max(0, e.clientX - r.left), Math.max(0, e.clientY - r.top));
      // Cards you can pick up: the browser's still picture gives way to one that lifts and swings (tactile.ts).
      if (tactile) pickUp(self, view.id, e);
    }
    onDrag(view);
  };
  // Once its entrance has played, the card is marked (styles.css, `.card[data-in]`) so a move in the page, as when votes
  // reorder the lane, does not play it again: the browser restarts a moved element's animations.
  const onAnimationEnd = (e: AnimationEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.animationName === "creative-card-in" || e.animationName === "creative-stick" || e.animationName === "creative-deal") (e.currentTarget as HTMLElement).dataset.in = "";
    else if (back && e.animationName === "creative-back") setBack(false);
  };
  // The rows of the card's menu, in the order they are drawn. A row that does not apply is left out, not greyed; `rank` says which
  // stay in sight when there are more than ten (menuRows.tsx): the card itself and where it goes, then where it leads, then the rest.
  // A card in a locked lane (Keep the room calm) keeps only what does not change it, and a card selected with others acts on them all.
  // The lanes it can go to: each a row of the menu while they are few, and one step behind "Move to" in a session with more lanes.
  const lanesToMove = (): { key: string; row: JSX.Element }[] => {
    const one = several === 1, whose = act.going(view);
    return (fixed ? [] : laneOptions.filter((o) => (one ? o.value !== lane.id : whose.some((c) => c.card.lane !== o.value)))).map((o) => ({
      key: `move-${o.value}`, row: <MenuItem icon={LANE_ICON[o.value] ?? "move"} onClick={pick(() => (one ? act.move(view, o.value) : act.moveMany(o.value)))}>{menuView === "move" ? o.label : `Move to ${o.label}`}</MenuItem>,
    }));
  };
  const menuRows = (): MenuRow[] => {
    const one = several === 1, moves = lanesToMove(), labelNow = one && label ? LABEL_TEXT[label] : undefined;
    return rowsOf([
      !one && { key: "picked", rank: 1, row: <div role="menuitem" aria-disabled="true" tabIndex={-1} class="voted-by"><span class="voted-by-ic" aria-hidden="true"><Icon name="check" size={14} /></span>{pickedSaid(several)}</div> },
      // Who voted, for people who cannot hover the vote button; it opens their names with their pictures.
      one && view.voters.length > 0 && { key: "voters", rank: 1, row: <MenuItem icon="up" onClick={pick(() => setVotersAt(menu))}>{votedBy(view.voters)}</MenuItem> },
      one && canShow && { key: "screen", rank: 1, sep: true, row: <MenuItem icon={onScreen ? "eyeoff" : "eye"} onClick={pick(() => act.show(onScreen ? null : view.id))}>{onScreen ? "Take off screen" : "Put on screen"}</MenuItem> },
      one && !fixed && { key: "edit", rank: 1, sep: !canShow, row: <MenuItem icon="edit" onClick={pick(startEdit)}>Edit</MenuItem> },
      one && { key: "details", rank: 1, sep: fixed && !canShow, row: <MenuItem icon="list" shortcut={KEYS.details.toUpperCase()} onClick={pick(() => act.details(view))}>{CARD_DETAILS_ROW}</MenuItem> },
      { key: "copy", rank: 2, sep: !one, row: <MenuItem icon="copy" shortcut={keyLabel(COPY_KEYS)} onClick={pick(copyWords)}>Copy</MenuItem> },
      { key: "select", rank: 3, row: <MenuItem icon="check" shortcut={KEYS.pick.toUpperCase()} onClick={pick(() => act.pick(view, false))}>{picked ? "Unselect" : "Select"}</MenuItem> },
      !fixed && { key: "label", rank: 1, row: <MenuItem icon="tag" sub={labelNow} onClick={showMenu("label")}><span ref={labelRow}>Label</span></MenuItem> },
      ...(moves.length > MOVES_IN_MENU ? [{ key: "move", rank: 1 as const, row: <MenuItem icon="move" onClick={showMenu("move")}><span ref={moveRow}>Move to</span></MenuItem> }] : moves.map((m) => ({ ...m, rank: 1 as const }))),
      one && !fixed && choices.length > 0 && { key: "stack", rank: 2, row: <MenuItem icon="layers" onClick={showMenu("stack")}><span ref={stackRow}>Stack onto</span></MenuItem> },
      one && !fixed && tucked && { key: "unstack", rank: 1, row: <MenuItem icon="minus" onClick={pick(() => act.unstack(view))}>Take out of the stack</MenuItem> },
      one && !fixed && stackMore > 0 && { key: "stack-name", rank: 1, row: <MenuItem icon="edit" onClick={pick(() => setNaming(stackName ?? ""))}>{stackName ? "Rename the stack" : "Name the stack"}</MenuItem> },
      one && !fixed && stackMore > 0 && { key: "spread", rank: 1, row: <MenuItem icon="grid" onClick={pick(() => act.spread(view))}>Spread out the stack</MenuItem> },
      // What one card leads on to: who does it and when, its task on the Board, an app, or any other app.
      one && !!actionStep && !readonly && { key: "action", rank: 2, sep: true, row: <MenuItem icon="flag" onClick={pick(() => actionItems?.edit(view.id, textEl.current))}>{actionStep}</MenuItem> },
      one && !!taskStep && { key: "task", rank: 2, sep: !actionStep, row: <MenuItem icon={TASK_ICON} shortcut={KEYS.task.toUpperCase()} onClick={pick(() => taskStep?.run())}>{taskStep?.label}</MenuItem> },
      one && !!askToLook && { key: "ask-look", rank: 2, sep: !taskStep && !actionStep, row: <MenuItem icon="user" onClick={pick(() => askToLook?.())}>{ASK_TO_LOOK}</MenuItem> },
      one && !readonly && act.dated() && { key: "timeline", rank: 3, row: <TimelineMenuRow card={view.id} pick={pick} /> },
      one && { key: "app", rank: 3, sep: !taskStep && !actionStep && !askToLook, row: <MenuItem icon="puzzle" onClick={pick(() => act.app(view))}>Make an app from this</MenuItem> },
      one && { key: "send", rank: 2, row: <MenuItem icon="send" onClick={pick(() => act.send(view))}>Send to…</MenuItem> },
      one && !!stuck && { key: "sticker", rank: 2, row: <MenuItem icon="star" onClick={pick(() => setStickAt(menu))}>Add a sticker</MenuItem> },
      one && label && { key: "only", rank: 3, row: <MenuItem icon="filter" onClick={pick(() => act.only({ label }))}>{onlyLabel(label)}</MenuItem> },
      one && canDraw && { key: "draw", rank: 3, row: <DrawMenuItem card={view.id} pick={pick} /> },
      one && !!act.connect && !readonly && { key: "connect", rank: 2, row: <MenuItem icon="link" onClick={pick(() => act.connect?.(view))}>{CONNECT_TO}</MenuItem> },
      one && ownAnon && !view.card.by && { key: "sign", rank: 2, row: <MenuItem icon="user" onClick={pick(() => act.sign(view))}>{SIGN}</MenuItem> },
      one && canPointHere() && { key: "point", rank: 3, row: <MenuItem icon="cursor" onClick={pick(() => pointHere(view.id))}>Point here for everyone</MenuItem> },
      one && act.canKudos(view) && { key: "kudos", rank: 2, row: <MenuItem icon="sun" onClick={pick(() => act.kudos(view))}>{`Give ${view.card.by?.name ?? ""} kudos`}</MenuItem> },
      one && act.canCall() && !sealed && { key: "table", rank: 2, row: <MenuItem icon="flag" onClick={pick(() => act.call(view))}>Put on the table</MenuItem> },
      one && act.canPark() && { key: "park", rank: 2, row: <MenuItem icon="box" onClick={pick(() => act.park(view))}>{stackMore > 0 ? "Park the stack for later" : "Park for later"}</MenuItem> },
      one && !!act.hide && { key: "hide", rank: 1, foot: true, sep: true, row: <MenuItem icon="eyeoff" onClick={pick(() => act.hide?.(view))}>Hide from everyone</MenuItem> },
      !fixed && { key: "delete", rank: 1, foot: true, sep: !act.hide || !one, row: <MenuItem icon="trash" danger onClick={pick(() => (one ? act.remove(view) : act.removeMany()))}>{one ? "Delete" : `Delete ${cardsText(several)}`}</MenuItem> },
    ]);
  };

  const onEditKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
    e.preventDefault();
    leaveEdit();
  };

  return (
    <li
      ref={el} style={hold !== null || reveal !== undefined || turn !== undefined || tactile ? { ...(hold !== null ? { minHeight: `${hold}px` } : {}), ...(reveal !== undefined ? { "--ri": Math.min(reveal, 12) } : {}), ...(turn !== undefined ? { "--ti": Math.min(turn, 16) } : {}), ...(tactile ? { "--rest": `${restTilt(view.id)}deg` } : {}) } as JSX.CSSProperties : undefined} class={`card${onScreen ? " on" : ""}${landed ? " landed" : ""}${arrived ? " arrived" : ""}${told ? " told" : ""}${menu ? " menu-open" : ""}${dragged ? " dragging" : ""}${dragged && lift ? " lifting" : ""}${back ? " back" : ""}${stackMore > 0 ? " stack-top" : ""}${stackMore > 0 && stackOpen ? " stack-open" : ""}${tucked ? " tucked" : ""}${stackOver ? " stack-over" : ""}${turn !== undefined ? " turning" : ""}${picked ? " picked" : ""}`} data-card={view.id} data-flip-key={view.id} data-heat={lit ? heat : undefined} data-by-hue={byHue}
      onAnimationEnd={onAnimationEnd}
      tabIndex={current ? 0 : -1} title={cardTitle(readonly)} aria-keyshortcuts={`ArrowUp ArrowDown ArrowLeft ArrowRight Shift+ArrowUp Shift+ArrowDown ${ariaKeyShortcuts(COPY_KEYS) ?? ""} ${ariaKeyShortcuts(PICK_ALL_KEYS) ?? ""}${card.by ? " W" : ""}${readonly ? " X T D" : " X T D V E L 1 2 3 Delete Alt+ArrowUp Alt+ArrowDown"}`}
      draggable={canDrag} onDragStart={onDragStart} onDragEnd={() => { if (tactile) letGo(); onDrag?.(null); }}
      onDragEnter={stackable ? onStackOver : undefined} onDragOver={stackable ? onStackOver : undefined} onDragLeave={stackable ? onStackLeave : undefined} onDrop={stackable ? onStackDropHere : undefined}
      onMouseDown={(e) => { if ((e.shiftKey || modPressed(e)) && picks(e)) e.preventDefault(); /* no words selected on the way */ else if (canDrag && grab.current && e.button === 0) pressWithoutWords(e.currentTarget, e.detail); }} onClick={onPress}
      onPointerDown={(e) => { touched.current = e.pointerType === "touch"; grab.current = grabbable(e.target, e.currentTarget, e.pointerType); act.look(view.id); }} onContextMenu={!readonly && draft === null ? onRightClick : undefined} onFocusIn={() => act.look(view.id)} onKeyDown={onKeyDown}
    >
      {lift > 1 && <span class="drag-count" aria-hidden="true">{cardsText(lift)}</span>}
      {/* Its cover (CardDetails.tsx), and below its words what its details hold. */}
      <CardCover id={view.id} />
      {/* What the card is, on one line at its top: its label, and Answered beside it once somebody has answered. */}
      <CardTop id={view.id}>{label && <span class="label-chip" data-label={label} data-only="label" title={onlyLabel(label)}><Icon name={LABEL_ICON[label]} size={12} />{LABEL_TEXT[label]}</span>}</CardTop>
      {/* A card about a part (Trail, Labs; AboutChip.tsx): which part of the app's screen it is about. */}
      <AboutChip about={card.about} />
      {mark && <span class="catch-mark">{mark}</span>}
      {pulse !== undefined && <span key={pulse} class="catch-pulse" aria-hidden="true" onAnimationEnd={settled} />}
      {lit && flick.current > 0 && heat > 0 && <span key={flick.current} class="card-flick" aria-hidden="true" onAnimationEnd={settled} />}
      {stickers && (
        // The names are already said by the vote button and the card's menu; these are only pictures of them.
        <span class="vote-stickers" aria-hidden="true" onAnimationEnd={settled}>
          {stickers.shown.map((s) => (
            <span key={s.name} class="vote-sticker" data-peer-hue={s.hue} style={{ "--tilt": `${s.tilt}deg` } as JSX.CSSProperties}>{s.initials}</span>
          ))}
          {stickers.more > 0 && <span key="+" class="vote-sticker more">+{stickers.more}</span>}
        </span>
      )}
      {stackMore > 0 && naming !== null ? (
        <form class="stack-name-edit" onSubmit={(e) => { e.preventDefault(); saveName(); }} onKeyDown={onNameKey}>
          <input
            ref={nameField} class="inp stack-name-field" type="text" aria-label="Name of the stack" placeholder="A theme, in a few words"
            value={naming} maxLength={STACK_NAME_MAX} onInput={(e) => setNaming(e.currentTarget.value)}
          />
          <Button size="sm" kind="primary" type="submit">Save</Button>
          <Button size="sm" onClick={() => { setNaming(null); el.current?.focus(); }}>Cancel</Button>
        </form>
      ) : stackMore > 0 && stackName && (
        <p class="stack-name"><span class="stack-name-mark" aria-hidden="true"><Icon name="layers" size={12} /></span><span>{stackName}</span></p>
      )}
      {/* Pictures, links and files on the board (Labs; CardMedia.tsx): the card's preview, for everyone in the session. */}
      <CardMedia media={card.media} at={card.at} words={card.text} />
      <CardInk card={view.id} />
      {draft === null ? (
        <>
          <p ref={textEl} id={textId} dir="auto" class={`card-text${open ? "" : " clamped"}`}><RecordWords card={card} /></p>
          {(long || open) && (
            <button type="button" class="card-text-toggle" aria-expanded={open} aria-controls={textId} onClick={() => setOpen(!open)}>
              {open ? "Show less" : "Show more"}
            </button>
          )}
          {aside && !readonly && <button type="button" class="card-text-toggle change-kept" title="Only you can see it. Press to go on with it" onClick={startEdit}>{CHANGE_KEPT}</button>}
          <ActionStamp card={view.id} view={card} />
        </>
      ) : (
        <form class="card-edit" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={onEditKey}>
          <CardField ariaLabel="Card text" value={draft.text} onInput={(v) => setDraft({ base: draft.base, text: cut(v, LIMITS.text) })} onEnter={save} />
          {away !== undefined && <p class="card-text card-away" role="status">{EDIT_MOVED} {away}.</p>}
          {changed && <p class="card-text" role="alert">This card changed. Copy your draft before cancelling to review the new text: {card.text}</p>}
          <Button size="sm" kind="primary" type="submit" disabled={readonly || changed || draft.text.trim() === ""}>Save</Button>
          <Button size="sm" onClick={stopEdit}>Cancel</Button>
        </form>
      )}
      {/* A record of an app the team made (RecordBlock.tsx): how it is now, for the person here. */}
      <RecordBlock card={card} />
      <CardDetailMarks id={view.id} text={card.text} />
      <SizingNow id={view.id} />
      {/* Answers (CardAnswers.tsx): what people answered on a card that asks something, and Answer. */}
      <CardAnswers id={view.id} text={card.text} />
      {/* The task this card became (CardTask.tsx), and where it stands on the Board; and when it is planned (PlanChips.tsx). */}
      <div class="card-led"><CardTaskChip id={view.id} /><CardWhenChip id={view.id} /><CardPlanChip id={view.id} /></div>
      {/* Who was asked to look at it, and what they said (CardLooks.tsx). */}
      <CardLooks id={view.id} text={card.text} />
      {reactions && reactions.length > 0 && (
        <ul class="card-reacts" aria-label={`Reactions to ${short}`}>
          {reactions.map((r) => (
            <li key={r.kind}>
              <button
                type="button" class="react-pill" aria-pressed={r.mine} disabled={readonly}
                aria-label={reactionLabel(r, meId, veiled)} title={reactWho(r, meId, veiled)}
                onClick={() => act.react(view, r.kind)} onAnimationEnd={settled}
              >
                <span class="react-glyph" aria-hidden="true">{LIVE_REACTION_MARKS[r.kind].glyph}</span>
                {!veiled && <span key={r.count} class="react-n">{r.count}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {stackMore > 0 && (
        <button
          type="button" class="stack-more" aria-expanded={stackOpen} onClick={() => onStackToggle?.(view.id)}
          aria-description={veiled ? undefined : `${stackVotes === 1 ? "1 vote" : `${stackVotes} votes`} in this stack`}
        >
          <Icon name="layers" size={12} /><span key={stackMore} class="stack-n">{moreLikeThis(stackMore)}</span>
        </button>
      )}
      {stackMore > 0 && !stackOpen && <>
        {/* Only a picture of the cards under this one: their edges, below its own. */}
        <span class="stack-edge" aria-hidden="true" />
        {stackMore > 1 && <span class="stack-edge second" aria-hidden="true" />}
      </>}
      {/* Stickers and stamps (Labs; Stickers.tsx): what people put on the card, where they put it. */}
      {stuck && stuck.length > 0 && <CardStickers list={stuck} onPeel={readonly ? undefined : (s) => act.sticker(view, s.kind, "off")} />}
      <div class="card-foot">
        {/* Keeping the session in step (Trail, Labs): Builder's own card names its app the way a Trail chip does. */}
        {card.fromApp
          ? <span class="by from-app"><Icon name={TRAIL_APP_ICON.builder} size={12} /><span class="ell">{appCardSource(card)}</span></span>
          : card.anon ? <CardWriter card={card} mine={ownAnon} />
          : <span class="by" data-only={card.by ? "by" : undefined} title={card.by ? `${onlyBy(card.by.name)} (W)` : undefined}>{card.by ? card.by.name : `From ${writerOf(card)}`}</span>}
        {/* Carry on from last time (lastTime.ts): the day this action was agreed, beside the name of who wrote it then. */}
        {card.last && <span class="from-last" title="Brought in from an earlier session"><Icon name="history" size={12} /><span class="ell">{cardOrigin(card)}</span></span>}
        {/* Where it came from in another app, and the way back there (SourceChip.tsx). */}
        <SourceChip id={view.id} card={card} />
        {/* One mark at a time, the one that matters most now: in a narrow lane two of them push the name and the vote out. */}
        {picked && <span class="picked-mark"><Icon name="check" size={12} />Selected</span>}
        {stackOver && <span class="stack-here"><Icon name="layers" size={12} />Stack here</span>}
        {picked ? null : onScreen ? <span class="on-screen"><Icon name="eye" size={12} />On screen</span>
          : tagLeaving && <span class="on-screen leaving" aria-hidden="true"><Icon name="eye" size={12} />On screen</span>}
        {/* One from last time says so already, and beside its day "New" would cut both short. */}
        {arrived && !card.last && !calm && <span class="new-mark" title={card.anon && !card.by ? "Just added, without a name" : `Just added by ${writerOf(card)}`}><span class="new-dot" aria-hidden="true" />New</span>}
        {landed && !arrived && !calm && <span class="landed-mark"><Icon name="move" size={12} />Moved here</span>}
        {rank && !arrived && !landed && !calm && <span class="top-mark rank-mark" data-rank={rank} title={RANK_WORDS[rank]}><span aria-hidden="true">{rank}</span><span class="sr-only">{RANK_WORDS[rank]}</span></span>}
        {top && !rank && !arrived && !landed && !calm && <span class="top-mark" title={RANK_WORDS[1]}><Icon name="star" size={12} />Top</span>}
        {sealed && <SealMark sealed={sealed} />}
        {/* Closing the loop (Trail, Labs): dealt with in Builder. */}
        <ChangedMark mark={card.changed} />
        {/* Last before the gap, so coming and going it moves none of the marks beside it. */}
        {done && <span key={done.n} class="saved-mark"><Icon name="check" size={12} />{done.word}</span>}
        <span class="grow" />
        {/* The vote and the menu stay together: in a narrow lane on touch they move to their own line as one. */}
        <span class="card-acts">
          {reactions && !readonly && draft === null && (
            <span class="card-react">
              <IconButton icon="plus" label={`${REACT_LABEL} ${short}`} haspopup="menu" expanded={reactAt !== null} onClick={(e) => setReactAt(reactAt ? null : reactMenuAt(e))} />
            </span>
          )}
          <button
            type="button" class={`vote${held ? " spent" : ""}${veiled ? " veiled" : ""}`} aria-pressed={view.mine} disabled={readonly} aria-disabled={held ? "true" : undefined}
            aria-label={coins ? voteLabel(mineOn(view), short, votes) : `${view.mine ? "Take back your vote for" : "Vote for"} ${short}, ${votes}`}
            title={held ? spent : veiled ? (view.mine ? "You voted for this card. Votes are hidden until they are shown." : "Votes are hidden until they are shown") : view.voters.length ? `Voted by ${view.voters.join(", ")}` : readonly ? "No votes yet" : "Vote for this card"}
            aria-description={held ? spent : votedBy(view.voters) || undefined}
            onClick={() => act.vote(view)} {...holdVote}
          >
            {coins && view.mine ? <CoinStack n={mineOn(view)} /> : <Icon name="up" size={12} />}
            {veiled ? <span class="vote-n vote-veil">{view.mine ? "Voted" : <span class="sr-only">Hidden</span>}</span>
              : <span class="vote-n"><span key={view.votes} class={tick.current ? `tick-${tick.current}` : undefined}>{view.votes}</span></span>}
          </button>
          {coins && view.mine && !readonly && mineOn(view) < VOTE_STACK_MAX && (
            <button
              type="button" class={`vote-more${spent !== undefined ? " spent" : ""}`} aria-label={addVoteLabel(mineOn(view), short)}
              aria-disabled={spent !== undefined ? "true" : undefined} title={spent ?? `${yourVotesText(mineOn(view))} on this card. Put another on it`}
              onClick={() => act.addVote(view)}
            >
              <Icon name="plus" size={12} />
            </button>
          )}
          {!readonly && draft === null && (
            <span class="card-more">
              <IconButton icon="more" label={`More for ${short}`} haspopup="menu" expanded={menu !== null} onClick={(e) => openMenu(menu ? null : menuAt(e))} />
            </span>
          )}
        </span>
      </div>
      {reactAt && reactions && (
        <Popover x={reactAt.x} y={reactAt.y} width={REACT_WIDTH} label={`${REACT_LABEL} ${short}`} onClose={() => setReactAt(null)}>
          <div class="react-pick">
            {REACTIONS.map((k) => (
              <button
                key={k} type="button" role="menuitemcheckbox" class="react-choice" aria-checked={reactions.some((r) => r.kind === k && r.mine)}
                aria-label={REACTION_NAME[k]} title={REACTION_NAME[k]} onClick={reactPick(k)} onKeyDown={rowKeys}
              >
                <span aria-hidden="true">{LIVE_REACTION_MARKS[k].glyph}</span>
              </button>
            ))}
          </div>
        </Popover>
      )}
      {votersAt && view.voters.length > 0 && <WhoVoted x={votersAt.x} y={votersAt.y} voters={view.voters} votes={view.votes} hues={hues} onClose={() => setVotersAt(null)} />}
      {stickAt && stuck && (
        <StickerPick x={stickAt.x} y={stickAt.y} label={`Stickers for ${short}`} list={stuck} onClose={() => setStickAt(null)}
          onPick={(k) => { setStickAt(null); act.sticker(view, k, "toggle"); }} />
      )}
      {menu && menuView === "label" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={menuBack}><span ref={backRow}>Back</span></MenuItem>
          <MenuSep />
          {LABELS.map((l) => (
            <MenuItem key={l} icon={LABEL_ICON[l]} check={several > 1 ? act.going(view).every((c) => c.card.label === l) : label === l} onClick={pick(() => (several > 1 ? act.labelMany(l) : act.label(view, l)))}>{LABEL_TEXT[l]}</MenuItem>
          ))}
          <MenuSep />
          <MenuItem icon="x" check={several > 1 ? act.going(view).every((c) => !c.card.label) : label === null} onClick={pick(() => (several > 1 ? act.labelMany(null) : act.label(view, null)))}>No label</MenuItem>
        </Popover>
      )}
      {menu && menuView === "move" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={menuBack}><span ref={backRow}>Back</span></MenuItem>
          <MenuSep />
          {lanesToMove().map((m) => <Fragment key={m.key}>{m.row}</Fragment>)}
        </Popover>
      )}
      {menu && menuView === "stack" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={menuBack}><span ref={backRow}>Back</span></MenuItem>
          <MenuSep />
          {choices.map((c) => (
            <MenuItem key={c.id} icon="layers" onClick={pick(() => act.stack(view, c))}>{oneLine(c.card.text, 36)}</MenuItem>
          ))}
        </Popover>
      )}
      {menu && (menuView === "main" || menuView === "more") && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          {menuView === "main"
            ? <FrontRows rows={menuRows()} more={MORE_CARD} moreRef={moreRow} onMore={showMenu("more")} />
            : <RestRows rows={menuRows()} backRef={backRow} onBack={showMenu("main")} />}
        </Popover>
      )}
    </li>
  );
});

interface LaneProps {
  /** Writing round (Labs): the lane's face-down pile while a round is on, and the cards turning over once it ends. */
  pile?: Pile;
  turning?: ReadonlyMap<string, number>;
  /** Reveal together (Labs): how many other people are writing in this lane right now. */
  writingCount?: number;
  /** The session plan's step calls this lane now (Labs, hostPlan.ts): its floor is lit. */
  called?: boolean;
  view: LaneView; laneOptions: LaneOption[]; laneKeys?: LaneOption[]; readonly: boolean; /** Keep the room calm (Labs): this lane is locked, or the whole board is paused. */ lock?: LaneLock; spot: string | null; canShow: boolean; act: CardActions;
  onAdd: (lane: string, text: string, about?: CardAbout) => void;
  /** A pasted list, as one step that Undo takes back; `undone` runs when it took back every card of it. */
  onAddList: (lane: string, texts: readonly string[], about: CardAbout | undefined, undone: () => void) => unknown;
  /** The words typed here and not added yet, kept while the person is away from the session (SessionProps.unsent). */
  unsent?: Map<string, string>;
  session: string;
  /** A card about a part (Trail, Labs): the part the next card written here is about; `n` changes on each press of a part. */
  about?: AboutAsk;
  onAboutClear?: () => void;
  /** First cards to offer while the whole board is empty; pressing one adds it here. */
  starters?: readonly string[];
  /** The lane that "/" jumps to: its add field says so with a small key hint. */
  shortcut?: boolean;
  /** Cards that have just moved from another lane, and the one this person moved (kept in sight). */
  landed?: ReadonlySet<string>;
  follow?: string | null;
  /** Cards someone else has just added. */
  arrived?: ReadonlySet<string>;
  /** The card being dragged, if any; dropped here, it moves the way the menu's "Move to" does. `after`: the card it was let go
   *  after, or null for first; left out where the lane's own order says where it goes. */
  drag?: Dragging | null;
  onDrag?: (c: CardView | null) => void;
  onDrop?: (lane: string, after?: string | null) => void;
  /** A card of this lane was let go in another place in it: after the card `after`, or first (null). Left out where the lane is
   *  not in an order people can change (by votes, or while a card is being looked for). */
  onSort?: (id: string, after: string | null) => void;
  /** A card carried by a finger is over this lane (Move cards by holding them, Labs): it shows as a pointer drop would. */
  holdOver?: boolean;
  /** Where the dragged card would stand among this lane's cards (see dropIndex): the drop line is drawn there. */
  dropAt?: number;
  /** The lane's id in the page, for the lane switch that names it; set while lanes show one at a time. */
  panel?: string;
  /** Changing the lanes (LaneEdit.tsx); left out for who cannot, and while looking back. */
  tools?: LaneTools;
  onLaneAfter?: (index: number) => void;
  onAllLanes?: () => void;
  /** Another lane is the one shown (one lane at a time). */
  hidden?: boolean;
  /** The board has cards in other lanes: an empty lane then says, in one quiet line, what belongs in it. */
  others?: boolean;
  /** Cards kept here while they are edited, though someone moved them on: the title of the lane each went to. */
  away?: ReadonlyMap<string, string>;
  /** The votes are hidden (see CardProps.veiled). */
  veiled?: boolean;
  /** The cards go by their votes, so the first three say their place. */
  byVotes?: boolean;
  /** This person has no votes left, and why (see CardProps.spent). */
  spent?: string;
  /** Several votes on a card (see CardProps.coins). */
  coins?: boolean;
  /** Hidden votes are being shown: each card's count comes in after the one above it. */
  revealing?: boolean;
  /** Light up (Labs): the most votes any card on the board has, and the colour of each person here by name. */
  most?: number;
  hues?: ReadonlyMap<string, number>;
  /** Catch up (Labs): each marked card's words, and the card the walk has just reached. */
  marks?: ReadonlyMap<string, string>;
  /** The cards selected on this screen; left out while there is none. */
  picked?: ReadonlySet<string>;
  /** Card reactions (Labs): each card's reactions, by card id; left out while the lab is off. */
  reacts?: ReadonlyMap<string, readonly ReactionView[]>;
  /** Stickers and stamps (Labs): each card's stickers, by card id; left out while the lab is off. */
  stuck?: ReadonlyMap<string, readonly StickerView[]>;
  meId?: string;
  /** Whether a card is still somewhere on the board: one that left this lane for another does not fold away here. */
  onTheBoard?: (id: string) => boolean;
  /** Card stacks (Labs): the board's stacks and the ones open; left out while the lab is off. */
  stacks?: Stacks;
  /** Each stack's name, by its top card. */
  stackNames?: ReadonlyMap<string, string>;
  /** Agree together (Labs): the decided cards, by id. */
  sealed?: ReadonlyMap<string, Sealed>;
  openStacks?: ReadonlySet<string>;
  onStackToggle?: (id: string) => void;
  onStackDrop?: (onto: CardView) => void;
  pulse?: { id: string; n: number } | null;
  /** Someone is looking for a card (FindCards.tsx), so `view` holds only the cards that match: every card of the lane. */
  every?: readonly CardView[];
  /** What's happening (Labs): the people writing in this lane's Add box right now. */
  writing?: readonly Writer[];
  /** Names off (Labs): new cards here go in without a name; the anonymous cards this person wrote on this device. */
  namesOff?: boolean;
  mineAnon?: ReadonlySet<string>;
}
const NO_AWAY: ReadonlyMap<string, string> = new Map();

/** The longest a lane out of sight waits for an idle moment before it draws its cards. */
const COLD_LANE_MS = 1500;
const NO_CARDS: CardView[] = [];
const NO_KEYS: string[] = [];

/** How long folded-away suggestions may stay if their fade never reports its end (a hidden tab, a test page). */
const FOLD_MAX_MS = 1000;
type Folding = { list: readonly string[]; top: number; left: number; width: number; height: number };

const LaneColumn = memo(function LaneColumn({ view, laneOptions, laneKeys, readonly: viewOnly, lock, spot, canShow, act, onAdd, onAddList, starters, shortcut, landed = NONE, follow = null, arrived = NONE, drag = null, onDrag, onDrop, onSort, dropAt, holdOver = false, panel, tools, onLaneAfter, onAllLanes, hidden = false, others = false, away = NO_AWAY, veiled = false, byVotes = false, spent, coins = false, revealing = false, most, hues, marks, pulse, reacts, stuck, meId, onTheBoard = ON_BOARD, stacks, stackNames, sealed, openStacks = NONE, onStackToggle, onStackDrop, about, onAboutClear, pile, turning, unsent, session, every, picked, writing, called = false, namesOff = false, mineAnon, writingCount }: LaneProps) {
  // Keep the room calm (Labs): a lane the host locked takes no new cards and no changes from anyone else, but its cards
  // can still be voted on and reacted to. The host's own board stays open.
  const shut = lock !== undefined && !lock.free;
  const readonly = viewOnly || shut;
  const keptAt = unsentKey(session, view.lane.id);
  const [text, setText] = useState(() => unsent?.get(keptAt) ?? "");
  useLayoutEffect(() => {
    if (text.trim() === "") unsent?.delete(keptAt); else unsent?.set(keptAt, text);
  }, [text, unsent, keptAt]);
  const form = useRef<HTMLFormElement>(null);
  // A card about a part: a press on a part in the sketch brings the person here, to write the card.
  useEffect(() => {
    if (!about) return;
    const input = field();
    input?.focus();
    input?.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [about?.n]);
  const { lane, cards } = view;
  // Its name being changed in place (LaneEdit.tsx); the keyboard goes back to its menu.
  const [naming, setNaming] = useState(false);
  const head = useRef<HTMLElement>(null);
  const rename = (title: string | null) => {
    setNaming(false);
    if (title !== null) tools?.rename(lane.id, title);
    setTimeout(() => { if (focusLost()) head.current?.querySelector<HTMLElement>(".lane-more button")?.focus({ preventScroll: true }); }, 0);
  };
  // A lane that can take the dragged card shows it softly; the one under the pointer says "Drop here" in a dashed edge.
  const takes = dropsOn(drag, lane.id, readonly);
  const [overByPointer, setOver] = useState(false);
  const over = overByPointer || holdOver;
  useEffect(() => { if (!takes) setOver(false); }, [takes]);
  // A card of this lane, dragged within it: the gap the pointer is over, unless that is where the card already is.
  const sorts = !!onSort && !readonly && drag?.from === lane.id && !stacks?.under.has(drag.id);
  // A card of another lane goes in at the gap under the pointer too, while the lane is in an order people can change.
  const exact = takes && !!onSort;
  const [gap, setGap] = useState<number | null>(null);
  useEffect(() => { if (!sorts && !exact) setGap(null); }, [sorts, exact]);
  const gapUnder = (e: DragEvent): number | null => {
    const ul = list.current;
    if (!ul || !drag || stackClaims.has(e)) return null;
    const n = gapAt(ul, e.clientY);
    if (exact || drag.all) return n;
    const at = visibleCards.findIndex((c) => c.id === drag.id);
    return n === at || n === at + 1 ? null : n;
  };
  /** The card before a gap, or null for first; one under a stack's top card stands for its stack. */
  const cardBefore = (n: number): string | null => {
    const id = visibleCards[n - 1]?.id;
    return id === undefined ? null : stacks?.under.get(id) ?? id;
  };
  const onDragOver = (e: DragEvent) => {
    if (sorts) {
      const n = gapUnder(e);
      if (n !== gap) setGap(n);
      if (n === null) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      return;
    }
    if (!takes) return;
    // Over the middle of a card, the drop goes into a stack with that card (Card stacks), not into the lane.
    if (stackClaims.has(e)) { if (overByPointer) setOver(false); return; }
    if (exact) { const n = gapUnder(e); if (n !== gap) setGap(n); }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    if (!overByPointer) setOver(true);
  };
  const onDragLeave = (e: DragEvent) => {
    const to = e.relatedTarget;
    if (to instanceof Node && (e.currentTarget as HTMLElement).contains(to)) return;
    setOver(false);
    setGap(null);
  };
  const onLaneDrop = (e: DragEvent) => {
    setOver(false);
    if (sorts && drag) {
      const n = gapUnder(e);
      setGap(null);
      if (n === null) return;
      e.preventDefault();
      onSort?.(drag.id, cardBefore(n));
      return;
    }
    const n = exact ? gapUnder(e) : null;
    setGap(null);
    if (!takes || stackClaims.has(e)) return;
    e.preventDefault();
    // Let go where the lane's own order would put it anyway, the card needs no place of its own.
    if (n === null || (n === dropAt && !drag?.all)) onDrop?.(lane.id); else onDrop?.(lane.id, cardBefore(n));
  };
  // Card stacks (Labs): a stack shows its top card, and the cards under it only while it is open.
  const shown = useMemo(() => (stacks ? laneWithStacks(cards, stacks, openStacks) : cards), [cards, stacks, openStacks]);
  const chunk = useAutoChunk(shown.length, { initial: 40, step: 40, resetKey: lane.id });
  // A lane out of sight (one lane at a time, on a phone) draws its cards once the screen is idle, not in the same moment
  // as the lane that is shown: opening a big session on a slow phone then draws a third of the cards before its first
  // frame. Shown, a lane draws its cards at once, and keeps them when it is hidden again.
  const [warm, setWarm] = useState(!hidden);
  useEffect(() => {
    if (warm) return;
    if (!hidden) { setWarm(true); return; }
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback : null;
    if (idle) {
      const h = idle(() => setWarm(true), { timeout: COLD_LANE_MS });
      return () => cancelIdleCallback(h);
    }
    const t = setTimeout(() => setWarm(true), 0);
    return () => clearTimeout(t);
  }, [warm, hidden]);
  const cold = hidden && !warm;
  const visibleCards = cold ? NO_CARDS : chunk.hasMore ? shown.slice(0, chunk.shown) : shown;
  // Looking for a card changes what shows, not what is so: the lane's leader, its count and what is new go by every card.
  const inLane = every ?? cards;
  const still = hidden || every !== undefined;
  const top = useMemo(() => topOf(inLane), [inLane]);
  const ranks = useMemo(() => (byVotes && !veiled ? ranksOf(inLane) : undefined), [inLane, byVotes, veiled]);
  // The card Tab stops on in this lane: the last one focused while it is still here, else the first.
  const [focused, setFocused] = useState<string | null>(null);
  const current = focused !== null && visibleCards.some((c) => c.id === focused) ? focused : visibleCards[0]?.id ?? null;
  const onCardFocus = (e: FocusEvent) => {
    const id = (e.target as HTMLElement | null)?.dataset?.card;
    if (id && (e.target as HTMLElement).classList.contains("card")) setFocused(id);
  };
  const field = () => form.current?.querySelector<HTMLTextAreaElement>("textarea") ?? null;
  useEffect(() => {
    const input = field();
    if (!input) return;
    if (shortcut) input.setAttribute("aria-keyshortcuts", "/");
    else input.removeAttribute("aria-keyshortcuts");
  }, [shortcut, readonly]);
  // A paste of several lines offers to add them as separate cards, a group at a time when the list is long; typing after
  // it, or sending, puts the offer away. `cut`: the field could not hold the whole list, so sending adds the cards too
  // rather than one card that stops mid-list. `more`: a group of this list is on the board already.
  const [offer, setOffer] = useState<{ lines: string[]; cut: boolean; more?: boolean } | null>(null);
  const pasting = useRef(false);
  // The cards of one group come above the field and push it down, and what is left of the list waits in it: it stays in sight,
  // in the middle, clear of the message about the cards that were added.
  const waits = !!offer?.more;
  useLayoutEffect(() => {
    if (waits && document.activeElement === field()) form.current?.scrollIntoView?.({ block: "center" });
  }, [waits, visibleCards.length]);
  // What the field holds now, for an Undo pressed later; nothing once the lane has gone.
  const textNow = useRef<{ text: string } | null>(null);
  useLayoutEffect(() => { textNow.current = { text }; return () => { textNow.current = null; }; }, [text]);
  const onPaste = (e: ClipboardEvent) => {
    const input = field();
    const replacesDraft = input !== null && input.selectionStart === 0 && input.selectionEnd === input.value.length;
    const pasted = replacesDraft && !e.defaultPrevented ? e.clipboardData?.getData("text/plain") ?? "" : "";
    const lines = pastedCards(pasted);
    const list = lines.length >= PASTE_CARDS.min;
    // A link copied with its page's name goes in as both, so the card reads as the page and not as an address.
    const named = pasted !== "" && !list ? namedLink(pasted, e.clipboardData?.getData("text/html") ?? "") : null;
    if (named !== null && named.length <= LIMITS.text) {
      e.preventDefault();
      setOffer(null);
      setText(named);
      return;
    }
    pasting.current = list;
    setOffer(list ? { lines, cut: pasted.length > LIMITS.text } : null);
  };
  const onType = (v: string) => {
    if (pasting.current) pasting.current = false;
    else if (offer) setOffer(null);
    setLeft(false);
    setText(cut(v, LIMITS.text));
  };
  const addAll = () => {
    if (!offer) return;
    wrote.current = true;
    const n = pasteGroup(offer.lines.length), rest = offer.lines.slice(n);
    // What is left of a long list stays in the field, and the offer goes on to its next group.
    const all = rest.join("\n"), left = cut(all, LIMITS.text);
    // Undo puts the list back in the field too, offered again, unless something else has been typed there since.
    const back = () => {
      if (!textNow.current || textNow.current.text !== left) return;
      setOffer(offer);
      setText(text);
      field()?.focus();
    };
    onAddList(lane.id, offer.lines.slice(0, n), about?.about, back);
    if (about) onAboutClear?.();
    setOffer(rest.length > 0 ? { lines: rest, cut: all.length > LIMITS.text, more: true } : null);
    setText(left);
    field()?.focus();
  };
  const add = () => {
    const t = text.trim();
    if (t === "") return;
    if (offer?.cut) { addAll(); return; }
    wrote.current = true;
    onAdd(lane.id, t, about?.about);
    if (about) onAboutClear?.();
    setOffer(null);
    setText("");
    // The + button goes away with the text it sent: the field keeps focus so the next card can follow straight away.
    field()?.focus();
  };
  // Escape lets go of the field. The words typed in it stay there as a draft (`unsent`), and the line under it says so for a moment.
  const [leftWords, setLeft] = useState(false);
  useEffect(() => {
    if (!leftWords) return;
    const t = setTimeout(() => setLeft(false), DRAFT_KEPT_MS);
    return () => clearTimeout(t);
  }, [leftWords]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.target !== field()) return;
    e.preventDefault();
    setOffer(null);
    if (text === "" && about) { onAboutClear?.(); return; }
    setLeft(text.trim() !== "");
    field()?.blur();
  };
  const offered = !readonly && cards.length === 0 && starters !== undefined && starters.length > 0;
  // A card written here is brought into sight in its lane (smoothly, or at once under reduced motion); the field
  // keeps the keyboard so the next card can follow.
  const wrote = useRef(false);
  const seen = useRef<ReadonlySet<string>>(new Set(inLane.map((c) => c.id)));
  const list = useRef<HTMLUListElement>(null);
  // When votes reorder the lane, or a card comes or goes, the cards slide to their new places instead of jumping
  // (transform only; under reduced motion they are simply there).
  // A hidden lane (one lane at a time) is not measured: its cards have no place on screen, and places taken there made
  // the first reorder after it was shown fly every card in from the top. Shown again, it measures afresh.
  // Nor is a lane while a card is being looked for: typing just shows the cards that match, with nothing moving.
  const flipKeys = useMemo(() => (still ? NO_KEYS : visibleCards.map((c) => c.id)), [visibleCards, still]);
  const unseen = useRef<HTMLUListElement>(null);
  useFlipSettled(flipKeys, still ? unseen : list, { selector: ".card[data-flip-key]" });
  // A card that leaves the board folds away where it stood while the others close up (cardLeave.ts).
  const stacksNow = useRef(stacks);
  stacksNow.current = stacks;
  const cardsHere = useRef(cards);
  cardsHere.current = cards;
  // A card that goes into a stack, or is folded back into one, slides under its top card (cardLeave.ts).
  const tuckedUnder = useCallback((id: string) => stacksNow.current?.under.get(id), []);
  useCardLeave(list, flipKeys, onTheBoard, still, tuckedUnder);
  const choicesOf = useCallback((id: string) => (stacksNow.current ? stackChoices(cardsHere.current, id, stacksNow.current) : NO_CHOICES), []);
  const views = useMemo(() => new Map(cards.map((c) => [c.id, c] as const)), [cards]);
  // Where the dragged card's stack is: a card can't be dropped into the stack it is already in.
  const dragTop = drag && stacks ? stacks.under.get(drag.id) ?? drag.id : null;
  // The lane under a dragged card draws a line where the card will go; it glides (transform only) if that place moves.
  const lineAt = sorts ? gap : takes && over && visibleCards.length > 0 ? gap ?? dropAt ?? null : null;
  const [lineY, setLineY] = useState<number | null>(null);
  useLayoutEffect(() => {
    const ul = list.current;
    setLineY(lineAt === null || !ul ? null : dropLineY(ul, lineAt));
  }, [lineAt, visibleCards]);
  useEffect(() => {
    const before = seen.current;
    seen.current = new Set(inLane.map((c) => c.id));
    if (!wrote.current) return;
    const added = inLane.find((c) => !before.has(c.id));
    if (!added) return;
    wrote.current = false;
    if (waits) return;
    const node = [...(list.current?.children ?? [])].find((n) => (n as HTMLElement).dataset.card === added.id);
    node?.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [inLane]);
  // When the first card lands, the suggestions fold away where they stood instead of vanishing (not under reduced
  // motion); they come back with their own entrance if the board is ever empty again.
  const offerList = useRef<HTMLUListElement>(null);
  const lastOffer = useRef<Folding | null>(null);
  const [folding, setFolding] = useState<Folding | null>(null);
  useLayoutEffect(() => {
    if (offered) {
      const el = offerList.current;
      lastOffer.current = el ? { list: starters, top: el.offsetTop, left: el.offsetLeft, width: el.offsetWidth, height: el.offsetHeight } : null;
      if (folding) setFolding(null);
      return;
    }
    const was = lastOffer.current;
    lastOffer.current = null;
    if (was && !readonly && motionLevel() === "full") setFolding(was);
  });
  useEffect(() => {
    if (!folding) return;
    const t = setTimeout(() => setFolding(null), FOLD_MAX_MS);
    return () => clearTimeout(t);
  }, [folding]);
  return (
    <section
      class={`lane${takes ? " can-drop" : ""}${takes && over ? " drop-over" : ""}${called ? " called" : ""}`} aria-label={lane.title} id={panel} hidden={hidden} data-lane={lane.id} ref={head} data-color={lane.color} data-editable={tools ? "" : undefined} data-calm-lock={lock ? "" : undefined}
      role={panel ? "tabpanel" : undefined}
      onDragEnter={onDragOver} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onLaneDrop}
    >
      {/* keys-ok: Rename in the menu beside it does the same */}
      {naming && tools ? <LaneNameField value={lane.title} label={`Name of ${lane.title}`} onDone={rename} /> : <h2 draggable={tools && !hidden && !panel ? true : undefined} title={tools ? "Double-click to rename, drag to move" : undefined} onDblClick={tools ? () => setNaming(true) : undefined}><span class="lane-ic" aria-hidden="true"><Icon name={LANE_ICON[lane.id] ?? "list"} size={14} /></span><span class="lane-name">{lane.title}</span>{inLane.length > 0 && <span class="count">{every ? `${cards.length} of ${every.length}` : cards.length}</span>}{takes && over && <span class="drop-here">Drop here</span>}</h2>}
      {tools && !naming && <LaneMenu lane={lane} tools={tools} onRename={() => setNaming(true)} onAddAfter={(i) => onLaneAfter?.(i)} onAll={() => onAllLanes?.()} />}
      <LaneOpen cards={inLane} lane={lane.id} />
      <LaneTotal cards={inLane} />
      {/* Once the board has cards elsewhere, an empty lane says what belongs in it; a brand-new board stays quiet. */}
      {!readonly && inLane.length === 0 && others && !offered && <p class="lane-hint muted">{lane.hint}</p>}
      {folding && (
        <div
          class="lane-starters-fold" aria-hidden="true" inert onAnimationEnd={() => setFolding(null)}
          style={{ top: `${folding.top}px`, left: `${folding.left}px`, width: `${folding.width}px`, height: `${folding.height}px` }}
        >
          {folding.list.map((s) => <span key={s} class="starter"><Icon name="plus" size={12} /><span>{s}</span></span>)}
        </div>
      )}
      {/* An empty lane you can write to shows no button: its add field is the way in, kept at the foot where it stays.
          The dashed space above it is only a picture of where cards go (a small pile of blank cards, EmptyPicture.tsx);
          pressing it puts the pointer in that field.
          On a new board, a lane with suggested first cards shows them there instead, one press each. */}
      {cards.length === 0 ? inLane.length > 0 ? <p class="lane-empty no-find muted">No matches in this lane</p> : (readonly ? <p class="lane-empty muted"><LanePicture lane={lane.id} readonly />Nothing here yet. {lane.hint}</p> : offered ? (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={offerList} class="lane-starters" role="list" aria-label={`Suggested cards for ${lane.title}`}>
          {starters.map((s) => (
            <li key={s}>
              {/* The suggestions go once the board has a card: the pointer moves on to this lane's add field. */}
              <button type="button" class="starter" title="Add this card" onClick={() => { onAdd(lane.id, s); field()?.focus(); }}>
                <Icon name="plus" size={12} /><span>{s}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div class="lane-well" aria-hidden="true" onClick={() => field()?.focus()}><LanePicture lane={lane.id} typed={text.trim().length} /></div>
      )) : (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={list} role="list" aria-label={`Cards in ${lane.title}`} onFocusIn={onCardFocus}>
          {visibleCards.map((c, i) => (
            <CardItem
              key={c.id} view={c} laneOptions={laneOptions} laneKeys={laneKeys} lane={lane} readonly={viewOnly} fixed={shut} onScreen={spot === c.id} canShow={canShow} act={act}
              top={top === c.id} rank={ranks?.get(c.id)} landed={landed.has(c.id) && !away.has(c.id)} follow={follow === c.id} arrived={arrived.has(c.id)} current={current === c.id}
              onDrag={readonly ? undefined : onDrag} picked={picked?.has(c.id)} dragged={drag?.id === c.id || drag?.all?.has(c.id) === true} away={away.get(c.id)}
              veiled={veiled} spent={spent} coins={coins} reveal={revealing ? i : undefined} most={most} hues={hues}
              mark={marks?.get(c.id)} pulse={pulse?.id === c.id ? pulse.n : undefined}
              reactions={reacts ? reacts.get(c.id) ?? NO_REACTS : undefined} meId={meId}
              stuck={stuck ? stuck.get(c.id) ?? NO_STICKERS : undefined}
              {...(stacks ? stackProps(c, stacks, views, openStacks, dragTop, readonly) : null)} stackName={stackNames?.get(c.id)}
              stackChoices={stacks && !readonly ? choicesOf : undefined} onStackToggle={onStackToggle} onStackDrop={onStackDrop}
              turn={turning?.get(c.id)} sealed={sealed?.get(c.id)} ownAnon={mineAnon?.has(c.id) ?? false}
            />
          ))}
          {lineY !== null && <li class="drop-line" aria-hidden="true" style={{ transform: `translateY(${lineY}px)` }} />}
          {chunk.hasMore && <li aria-hidden="true" style={{ listStyle: "none", padding: 0, margin: 0 }}><AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore} /></li>}
        </ul>
      )}
      <InkGhosts lane={lane.id} />
      {pile && <FacePile pile={pile} />}
      {writing && writing.length > 0 && <WritingLine writers={writing} />}
      {writingCount ? <WritingGhost n={writingCount} /> : null}
      {!readonly && about && <AboutDraftChip about={about.about} onRemove={() => { onAboutClear?.(); field()?.focus(); }} />}
      {!readonly && (
        <form ref={form} class={`lane-add${namesOff ? " names-off" : ""}`} data-waits={waits ? "" : undefined} onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={onKeyDown}>
          {namesOff && <AddMask />}
          <CardField
            ariaLabel={about ? aboutFieldLabel(lane.add, about.about) : namesOff ? anonPlaceholder(lane.add) : lane.add}
            placeholder={namesOff ? anonPlaceholder(lane.add) : lane.add} rests value={text} onInput={onType} onEnter={add} onPaste={onPaste}
            offer={offer ? <Button size="sm" onClick={addAll}>{pasteOffer(offer.lines.length, !!offer.more)}</Button> : leftWords && text !== "" ? <span class="draft-kept">{DRAFT_KEPT}</span> : undefined}
            trailing={shortcut && text === "" ? <span class="kbd key-hint" aria-hidden="true" title="Press / to add a card here">/</span> : undefined}
          />
          {/* In the page before its words are: the offer under the field came without a sound. */}
          <span class="sr-only lane-add-said" role="status">{offer ? `This is a list. Press Tab for “${pasteOffer(offer.lines.length, !!offer.more)}”.` : leftWords && text !== "" ? DRAFT_KEPT : ""}</span>
          {/* A sketch keeps who drew it, so with names off there is none to start here. */}
          {text.trim() !== "" ? <IconButton icon="plus" label={lane.add} onClick={add} /> : !namesOff && <SketchButton lane={lane.id} title={lane.title} />}
        </form>
      )}
      {lock && !viewOnly && <LaneLockLine lock={lock} />}
    </section>
  );
});

/** Card stacks (Labs): what a card in a lane shows about its stack, all plain values so an unchanged card stays as it was. */
function stackProps(c: CardView, stacks: Stacks, views: ReadonlyMap<string, CardView>, open: ReadonlySet<string>, dragTop: string | null, readonly: boolean) {
  const facts = stackFacts(c, stacks.piles.get(c.id), views);
  const top = stacks.under.get(c.id) ?? c.id;
  return {
    stackMore: facts?.more ?? 0, stackVotes: facts?.votes ?? 0, stackOpen: open.has(c.id), tucked: stacks.under.has(c.id),
    stackable: dragTop !== null && !readonly && top !== dragTop,
  };
}

let laneSeq = 0;

/** Whether a key press belongs to something the person is typing in, so a shortcut must leave it alone. */
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Whether the person is part way through writing something: the page must not scroll that field out of sight. */
function writing(): boolean {
  const at = document.activeElement;
  if (!typingIn(at)) return false;
  return (at as HTMLElement).isContentEditable || ((at as HTMLInputElement | HTMLTextAreaElement).value ?? "") !== "";
}

interface LiveBoardState {
  running: boolean;
  liveKind: string | undefined;
  spot: string | null;
  canShow: boolean;
}

function readLiveBoardState(live: LiveSession | null): LiveBoardState {
  const snap = live?.snapshot() ?? null;
  const running = snap?.phase === "live";
  return {
    running,
    liveKind: running ? snap?.state?.kind : undefined,
    spot: running ? snap?.state?.spotlight ?? null : null,
    canShow: running && !!snap?.canControl,
  };
}

/** Subscribes only to the board-relevant slice of a live session so reactions, hands and focus changes do not re-render card lanes. */
function useLiveBoardState(live: LiveSession | null): LiveBoardState {
  const [state, setState] = useState<LiveBoardState>(() => readLiveBoardState(live));
  useEffect(() => {
    const sync = () => {
      const next = readLiveBoardState(live);
      setState((prev) =>
        prev.running === next.running && prev.liveKind === next.liveKind && prev.spot === next.spot && prev.canShow === next.canShow
          ? prev
          : next,
      );
    };
    sync();
    if (!live) return;
    return live.subscribe(sync);
  }, [live]);
  return state;
}

/** The time now, moved on each time the words of `endsView` change: each whole minute before `ends`, then once at it. */
function useEndsNow(ends: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const step = () => {
      const at = Date.now();
      setNow(at);
      const wait = nextEndsTick(ends, at);
      if (wait !== null) t = setTimeout(step, wait);
    };
    step();
    return () => clearTimeout(t);
  }, [ends]);
  return now;
}

/**
 * How much of a scheduled session's time is left, under the live bar: "12 min left" in words, with a slim line that
 * shrinks as the time goes. Under two minutes it says "Almost out of time"; at the end, one calm "Time is up" line.
 * Only a session with an end time (one from the Schedule) has it. A screen reader hears the two changes, not each minute.
 */
function SessionTime({ starts, ends }: { starts: number; ends: number }) {
  const now = useEndsNow(ends);
  const v = endsView(starts, ends, now);
  const at = new Date(ends).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  // Only a change is said: a session joined with little time left shows it, and the status line stays quiet.
  const firstTone = useRef<string | null>(v.tone);
  if (firstTone.current !== null && firstTone.current !== v.tone) firstTone.current = null;
  const say = firstTone.current === null;
  // The minutes cross-fade quietly when they change (once a minute at most), never on the first render.
  const firstText = useRef<string | null>(v.text);
  if (firstText.current !== null && firstText.current !== v.text) firstText.current = null;
  const ticked = firstText.current === null;
  return (
    <div class="session-time" data-tone={v.tone} title={`Planned to end at ${at}`}>
      <span class="session-time-text">{v.tone !== "ok" && <span class="session-time-clock" aria-hidden="true"><Icon name="clock" size={12} /></span>}<span key={v.text} class={ticked ? "session-time-tick" : undefined}>{v.text}</span></span>
      {v.tone !== "up" && (
        <span class="session-time-line" aria-hidden="true"><span style={{ transform: `scaleX(${v.share})` }} /></span>
      )}
      <VoiceLine text={!say ? "" : v.tone === "low" ? "Almost out of time" : v.tone === "up" ? "Time is up" : ""} level={v.tone === "up" ? "alert" : "status"} />
    </div>
  );
}

/** Beside the live bar while its timer runs: says the last minute once, and marks it so the timer shows it (styles.css). */
function TimerLast({ timer, onSaid }: { timer: { startedAt: number; endsAt: number } | null; onSaid: (text: string) => void }) {
  const [now, setNow] = useState(() => Date.now());
  const { last, next } = timerLast(timer, now);
  // A timer joined in its last minute shows that, and is not read out.
  const was = useRef(last);
  useEffect(() => {
    if (last && !was.current) onSaid(TIMER_LAST_SAID);
    was.current = last;
  }, [last]);
  useEffect(() => {
    if (next === null) return;
    const t = setTimeout(() => setNow(Date.now()), next);
    return () => clearTimeout(t);
  }, [next, now]);
  useEffect(() => { setNow(Date.now()); }, [timer?.startedAt, timer?.endsAt]);
  return <span hidden class="timer-last" data-last={last ? "" : undefined} />;
}

interface Stage { starts: number; ends: number }
/** `write` that ends the stage `want`, taken as done when it is refused because somebody else ended it at the same moment. */
const endingOnce = (write: Promise<unknown>, want: Stage, now: () => Stage | null): Promise<void> => write.then(() => {}, (e: unknown) => {
  const is = now(), over = want.ends <= roomNow() + COUNT_MS && is !== null && is.starts === want.starts && is.ends <= want.ends + COUNT_MS;
  if (!over || !(e instanceof CollabConflictError)) throw e;
});

const START_ADDS = "Starting adds a timer, raised hands and reactions.";
const START_ALONE = "Starting keeps the time and adds a timer.";

// Memo: it follows the live session on its own, so a vote or a lane change on the board does not draw it again.
const LiveHeader = memo(function LiveHeader({ live, opening, onPeople, onStart, onSaid, next, readonly = false, cards = false, alone = false, lobby = null, onScreen = null, waits = false, invites = false, onLine }: {
  live: LiveSession; opening: Opening; onPeople: () => void; onStart: () => unknown; /** Said in the screen's one status line. */ onSaid: (text: string) => void; /** What the session leads on to, once it has ended. */ next?: NextJobs; readonly?: boolean; /** The board holds cards. */ cards?: boolean; /** On this device only, with nobody else in it. */ alone?: boolean;
  /** Waiting room (Labs): the room to read presence from, or null when the switch is off (WaitingRoom.tsx). */
  lobby?: LobbyRoom | null; onScreen?: string | null;
  /** Another line has the one place above the board (topLine.ts): the slim line waits. `onLine`: whether there is a slim line. */
  waits?: boolean; onLine?: (on: boolean) => void;
  /** Others can join here, and nothing else on the screen offers an invite (AloneLine.tsx). */
  invites?: boolean;
}) {
  const snap = useLiveSession(live);
  // While a start is in flight the button says "Starting…" with the kit spinner and takes no second press. The two
  // labels share one slot (the unseen one is ::after), so the button keeps its width, and the new one fades in.
  const [starting, setStarting] = useState(false);
  const swapped = useRef(false);
  // Before the start, a board with cards is in use already: the section becomes one slim line. Not while words are being typed, so
  // the field someone is adding the first cards from does not move under them.
  const [slim, setSlim] = useState(cards);
  useLayoutEffect(() => {
    if (!cards) { setSlim(false); return; }
    const settle = () => { if (!typingIn(document.activeElement)) setSlim(true); };
    settle();
    let t: ReturnType<typeof setTimeout> | undefined;
    const left = () => { clearTimeout(t); t = setTimeout(settle, 0); };
    document.addEventListener("focusout", left);
    return () => { clearTimeout(t); document.removeEventListener("focusout", left); };
  }, [cards]);
  // The start section eases in when a running session ends here, not when the page opens on an ended one.
  const lastPhase = useRef<string | null>(null);
  const eased = useRef(false);
  const begin = (e: MouseEvent) => {
    if (starting) return;
    const button = e.currentTarget as HTMLElement, had = document.activeElement === button;
    swapped.current = true;
    setStarting(true);
    // The button is off while it starts, and a browser then takes the keyboard from it: when it did not start, it is given back.
    void Promise.resolve(onStart()).finally(() => { setStarting(false); if (had) setTimeout(() => { if (button.isConnected && focusLost()) button.focus({ preventScroll: true }); }, 0); });
  };
  const slimNow = slim && snap?.phase === "idle" && !lobby;
  useLayoutEffect(() => { onLine?.(slimNow); }, [slimNow, onLine]);
  if (!snap) return null;
  if (snap.phase === "live") eased.current = false;
  else if (lastPhase.current === "live" && snap.phase === "ended") eased.current = true;
  lastPhase.current = snap.phase;
  const running = snap.phase === "live" && snap.state !== null, line = slim && snap.phase === "idle";
  return (
    <>
      {/* That it has ended is said once: in the section below for whoever can start it again, else in the bar's ended row. */}
      <LiveBar session={live} kindLabels={KIND_LABEL} showEnded={!snap.canStart} onPeople={onPeople} />
      {running && <TimerLast timer={snap.state?.timer ?? null} onSaid={onSaid} />}
      {running && invites && <AloneLine live={live} session={opening.session} title={opening.title} />}
      {lobby && <LateIn live={live} onScreen={onScreen} />}
      {lobby && <Lobby live={live} room={lobby} opening={opening} readonly={readonly} onStart={onStart} />}
      {running && opening.starts !== undefined && opening.ends !== undefined && (
        <SessionTime starts={opening.starts} ends={opening.ends} />
      )}
      {/* After the end, someone who cannot start again already reads that in the bar's ended row. */}
      {snap.phase !== "live" && (snap.phase === "idle" || snap.canStart) && !(lobby && snap.phase === "idle") && !(waits && line) && (
        <section class={`start${eased.current ? " start-in" : ""}${line ? " slim" : ""}`} aria-label="Start the session">
          <div>
            <strong>{snap.phase === "ended" ? "This session has ended." : "This session has not started."}</strong>
            {(!line || !snap.canStart) && <span class="muted">
              {/* Someone sent a link before the start learns who starts it, and what they can do meanwhile. */}
              {!snap.canStart ? (readonly || line ? "The host starts it." : "The host starts it. You can add cards while you wait.")
                : snap.phase === "ended" ? `${snap.state?.endedAt ? `It ran ${liveSpan(snap.state.endedAt - snap.state.startedAt)}. ` : ""}The cards and the recap stay here.`
                : alone ? START_ALONE : START_ADDS}
            </span>}
          </div>
          {/* Once it has ended, What next leads on; starting again is there, and quieter. */}
          {snap.canStart && (() => {
            const idleLabel = snap.phase === "ended" ? "Start again" : "Start session";
            const label = starting ? "Starting…" : idleLabel;
            return (
              <Button size={line ? "sm" : undefined} title={line ? (alone ? START_ALONE : START_ADDS) : undefined} kind={line || (snap.phase === "ended" && next) ? undefined : "primary"} class="start-now" busy={starting} disabled={starting} onClick={begin}>
                <span class="start-go-icon" aria-hidden="true">{starting ? <Spinner size={14} color="currentColor" /> : <Icon name="play" size={14} />}</span>
                <span class="start-go-words" data-alt={starting ? idleLabel : "Starting…"}>
                  <span key={label} class={swapped.current ? "swap" : undefined}>{label}</span>
                </span>
              </Button>
            );
          })()}
          {snap.phase === "ended" && next && <WhatNext jobs={next} />}
        </section>
      )}
    </>
  );
});

interface StageView { id: string; text: string; lane: string; by: string; record?: CardRecord }

/** The label over the card on screen, on the stage and in Full view; the card menu says "Put on screen" and "Take off screen". */
export const STAGE_LABEL = "On screen for everyone";
/** The Full view button's hint: what it does and its key. */
export const FULL_VIEW_TITLE = "Show the card on screen big (F)";
/** The line shown when a card leaves Full view while the session is still running, and how long it stays. */
export const OFF_SCREEN_TEXT = "This card is no longer on screen.";
export const OFF_SCREEN_MS = 3000;
const PENDING_TEXT = "This edit is waiting for confirmation. Teammates may still see the previous version.";

/** How big Full view draws a card's text: the shorter the text, the larger the type (styles.css, `.focus-text`). */
export const focusSize = (text: string): "short" | "medium" | "long" => text.length <= 60 ? "short" : text.length <= 200 ? "medium" : "long";

/**
 * True for a moment after `on` turns false, so a mark can fade out instead of vanishing; never under reduced motion,
 * and never for something that was not on to begin with.
 */
function useLeaving(on: boolean): boolean {
  const was = useRef(on);
  const [leaving, setLeaving] = useState(false);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = on;
    if (on) { setLeaving(false); return; }
    if (!before || motionLevel() !== "full") return;
    setLeaving(true);
    const t = setTimeout(() => setLeaving(false), STAGE_EXIT_MS);
    return () => clearTimeout(t);
  }, [on]);
  return leaving && !on;
}

interface StageSwap { id: string; text: string; pending: boolean }

/**
 * The old text fading out under the new one on the stage: only a picture. It goes by itself when the fade is over and
 * then tells the stage. The stage itself never renders for a swap: each render of its own left a copy of its elements
 * behind that kept the card that had been on screen in memory after it left (about 6 DOM nodes a swap, measured).
 */
function StageGhost({ text, pending, onDone }: { text: string; pending: boolean; onDone: () => void }) {
  const [on, setOn] = useState(true);
  const done = useRef(onDone);
  done.current = onDone;
  useLayoutEffect(() => {
    const t = setTimeout(() => setOn(false), STAGE_SWAP_MS);
    return () => clearTimeout(t);
  }, []);
  useLayoutEffect(() => { if (!on) done.current(); }, [on]);
  return on ? <p dir="auto" class={`stage-text from${pending ? " pending" : ""}`} aria-hidden="true">{text}</p> : null;
}

/**
 * The card on screen for everyone: the moment the room looks at together. The stage settles in when a card is first
 * put on screen; when the host puts another card there, the old text fades out under the new one in the same box, and
 * the box eases to the new height: a longer card opens it at once, under the cross-fade; a shorter one keeps it until
 * the old text has gone (`.stage[data-settling]`, an attribute, which a render never wipes). Under reduced motion the
 * new card is simply there.
 */
function Stage({ view, pending, canShow, onTakeOff, onFull, box }: {
  view: StageView; pending: boolean; canShow: boolean; onTakeOff: () => void; onFull: () => void; box?: { current: HTMLElement | null };
}) {
  const own = useRef<HTMLElement | null>(null);
  const last = useRef({ view, pending, height: null as number | null });
  // The card that was there, chosen as the new one is drawn (StageGhost draws it; `.swapping` is set on the element).
  const swap = useRef<StageSwap | null>(null);
  if (last.current.view.id !== view.id) {
    const was = last.current;
    swap.current = motionLevel() === "full" ? { id: view.id, text: was.pending ? PENDING_TEXT : was.view.text, pending: was.pending } : null;
  }
  // The box's height is held and eased here, on the element itself, never through a render: `held` is set while this
  // manages it (a swap playing or its ease), and `settle` is the timer that lets go once the ease is over.
  const held = useRef<number | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const letGo = () => {
    const el = own.current;
    if (settle.current !== null) { clearTimeout(settle.current); settle.current = null; }
    held.current = null;
    if (!el) return;
    el.style.height = "";
    delete el.dataset.settling;
    last.current = { ...last.current, height: Math.round(el.offsetHeight) || null };
  };
  useEffect(() => letGo, []);
  // The box also changes height without a render of its own (the window or the board beside it resizes, a font loads),
  // so its resting height is followed as it changes; a swap reads it before this hears of the new card's height.
  useEffect(() => {
    const el = own.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => { if (held.current === null) last.current = { ...last.current, height: Math.round(el.offsetHeight) || null }; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const before = last.current;
    if (before.view.id === view.id) return;
    const el = own.current;
    if (motionLevel() !== "full" || !el) { el?.classList.remove("swapping"); letGo(); return; }
    // Mid-swap or mid-ease, the box is as tall as it looks now; at rest, as tall as it was before this card came.
    const hold = held.current !== null ? el.offsetHeight : before.height;
    if (settle.current !== null) { clearTimeout(settle.current); settle.current = null; }
    delete el.dataset.settling;
    el.style.height = "";
    const next = el.offsetHeight;
    held.current = hold ?? next;
    if (hold) {
      el.style.height = `${hold}px`;
      // A longer card eases the box open at once, under the cross-fade; a shorter one keeps the box until it is over.
      if (next > hold) { void el.offsetHeight; el.dataset.settling = ""; el.style.height = `${next}px`; }
    }
    el.classList.add("swapping");
  }, [view.id]);
  // The swap is over: from the height it has now, the box eases to the new text's own height, then lets go of it.
  const swapOver = () => {
    const el = own.current;
    el?.classList.remove("swapping");
    if (held.current === null || !el) return;
    const from = el.offsetHeight;
    delete el.dataset.settling;
    el.style.height = "";
    const to = el.offsetHeight;
    if (Math.abs(to - from) < 1) { letGo(); return; }
    el.style.height = `${from}px`;
    void el.offsetHeight;
    el.dataset.settling = "";
    el.style.height = `${to}px`;
    settle.current = setTimeout(letGo, STAGE_SWAP_MS);
  };
  // Remembered after every paint at rest, so a swap knows how tall the box was just before it (offsetHeight leaves out
  // the entrance's scale).
  useLayoutEffect(() => {
    const h = held.current === null ? own.current?.offsetHeight : undefined;
    last.current = { view, pending, height: h ? Math.round(h) : held.current === null ? null : last.current.height };
  });
  const ref = (el: HTMLElement | null) => { own.current = el; if (box) box.current = el; };
  return (
    <section
      ref={ref} class="stage"
      aria-label={pending ? `${STAGE_LABEL}, edit waiting for confirmation` : STAGE_LABEL}
    >
      <span class="stage-label"><Icon name="eye" size={12} />{STAGE_LABEL}</span>
      <div class="stage-swap">
        {/* Keyed by the card, so the new text fades in over the old one, which fades out and is only a picture. */}
        <p key={view.id} dir="auto" class={`stage-text${pending ? " pending" : ""}`}>{pending ? PENDING_TEXT : <RecordWords card={view} plain />}</p>
        {swap.current?.id === view.id && <StageGhost key={`from-${view.id}`} text={swap.current.text} pending={swap.current.pending} onDone={swapOver} />}
      </div>
      {!pending && <RecordBlock card={view} />}
      {!pending && <span key={view.id} class="muted stage-meta">{view.lane} · {view.by}</span>}
      <span class="stage-actions">
        <Button size="sm" icon="window" class="stage-full" title={FULL_VIEW_TITLE} haspopup="dialog" onClick={onFull}>Full view</Button>
        {canShow && <Button size="sm" icon="eyeoff" onClick={onTakeOff}>Take off screen</Button>}
      </span>
    </section>
  );
}

/** What Full view shows of a card on screen: the label, its text sized to its length, and its lane and author. */
function FocusFace({ view, pending }: { view: StageView; pending: boolean }) {
  const text = useCardText(view);
  return <>
    <span class="stage-label"><Icon name="eye" size={14} />{STAGE_LABEL}</span>
    {pending ? <p class="focus-text pending">{PENDING_TEXT}</p> : <p dir="auto" class={`focus-text ${focusSize(text)}`}>{text}</p>}
    {!pending && <RecordBlock card={view} />}
    <span class="muted focus-meta">{view.lane} · {view.by}</span>
  </>;
}

/** A picture of the card that was in Full view, fading out under the next one; it goes by itself (see StageGhost). */
function FocusGhost({ view, pending }: { view: StageView; pending: boolean }) {
  const [on, setOn] = useState(true);
  useLayoutEffect(() => {
    const t = setTimeout(() => setOn(false), STAGE_SWAP_MS);
    return () => clearTimeout(t);
  }, []);
  return on ? <div class="focus-swap from" aria-hidden="true"><FocusFace view={view} pending={pending} /></div> : null;
}

/**
 * Full view: the card on screen, drawn big over the whole window for people who want to read it from afar. It follows
 * the host: another card put on screen settles in here the way it does on the stage, and Session closes it when the
 * card goes off screen. Voting works as on the card itself, and only where the board can be written to.
 */
function FocusView({ view, card, pending, readonly, onVote, onClose, veiled = false, spent }: {
  view: StageView; card: CardView | undefined; pending: boolean; readonly: boolean; onVote: (c: CardView) => void; onClose: () => void; veiled?: boolean; spent?: string;
}) {
  const votes = veiled ? "votes hidden" : voteCount(card?.votes ?? 0);
  const held = spent !== undefined && card !== undefined && !card.mine && !readonly;
  const short = oneLine(useCardText(view), 40);
  // Another card put on screen cross-fades in over the last one, as on the stage, so the big text never blinks out.
  // As on the stage, the picture of the last one goes by itself (FocusGhost): Full view never renders for a swap.
  const last = useRef({ view, pending });
  const from = useRef<{ id: string; view: StageView; pending: boolean } | null>(null);
  if (last.current.view.id !== view.id) from.current = motionLevel() === "full" ? { id: view.id, ...last.current } : null;
  useLayoutEffect(() => { last.current = { view, pending }; });
  const swapping = from.current?.id === view.id ? from.current : null;
  // A different card has a different vote control. If the old one had the keyboard right
  // before removal, keep it in this dialog without arming the replacement vote.
  const voteButton = useRef<HTMLButtonElement | null>(null);
  const votePanel = useRef<HTMLElement | null>(null);
  const bindVote = useCallback((button: HTMLButtonElement | null) => {
    const previous = voteButton.current;
    if (!button && previous && previous.ownerDocument.hasFocus() && previous.ownerDocument.activeElement === previous) {
      votePanel.current = previous.closest<HTMLElement>('[role="dialog"]');
    }
    voteButton.current = button;
  }, []);
  useLayoutEffect(() => {
    const panel = votePanel.current;
    votePanel.current = null;
    if (panel?.isConnected && panel.ownerDocument.hasFocus() && panel.ownerDocument.activeElement === panel.ownerDocument.body) {
      panel.focus({ preventScroll: true });
    }
  });
  return (
    <Dialog
      label="Full view of the card on screen" class="creative-focus" onClose={onClose}
      footer={<>
        {card && (
          <button
            key={view.id} ref={bindVote} type="button" class={`vote focus-vote${held ? " spent" : ""}`} aria-pressed={card.mine} disabled={readonly} aria-disabled={held ? "true" : undefined}
            aria-label={`${card.mine ? "Take back your vote for" : "Vote for"} ${short}, ${votes}`}
            title={held ? spent : veiled ? (card.mine ? "You voted for this card. Votes are hidden until they are shown." : "Votes are hidden until they are shown") : card.voters.length ? `Voted by ${card.voters.join(", ")}` : readonly ? "No votes yet" : "Vote for this card"}
            aria-description={held ? spent : votedBy(card.voters) || undefined}
            onClick={() => onVote(card)}
          >
            <Icon name="up" size={14} />{veiled ? <span class="vote-n vote-veil">{card.mine ? "Voted" : <span class="sr-only">Hidden</span>}</span> : <span class="vote-n">{card.votes}</span>}
          </button>
        )}
        <span class="grow" />
        <Button onClick={onClose} title="Close Full view (Esc or F)">Close</Button>
      </>}
    >
      <div class="focus-body" aria-live="polite">
        {/* Keyed by the card, so another card put on screen fades in afresh over a picture of the last one. */}
        <div key={view.id} class={`focus-swap${swapping ? " in" : ""}`}><FocusFace view={view} pending={pending} /></div>
        {swapping && <FocusGhost key={`from-${view.id}`} view={swapping.view} pending={swapping.pending} />}
      </div>
    </Dialog>
  );
}

/** How long a board may take to load before placeholder lanes show: a fast load never flashes them. */
export const SKELETON_DELAY_MS = 250;
export const OFFLINE_TEXT = "You are offline. Changes are kept on this device and sent when you are back online.";
const OFFLINE_VIEW_TEXT = "You are offline. This view may not include teammates’ latest changes.";

/** True once `on` has held for `ms` without a break; false again as soon as it stops. */
function useLate(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!on) return;
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && late;
}

/** Three quiet lane shapes while the board loads. Only a picture: the status line beside it says what is happening. */
function BoardSkeleton() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <div key={i} class="lane-skel" aria-hidden="true">
          <span class="skel-bar head" />
          <span class="skel-bar" />
          <span class="skel-bar" />
          <span class="skel-bar short" />
        </div>
      ))}
    </>
  );
}

/**
 * The card that was just taken off screen, drawn once more while it leaves. It is only a picture: hidden from assistive
 * technology, with nothing to press, and only when motion is on in full.
 */
function useStageExit(view: StageView | null): StageView | null {
  const last = useRef<StageView | null>(null);
  const [leaving, setLeaving] = useState<StageView | null>(null);
  const id = view?.id ?? null;
  useLayoutEffect(() => {
    const was = last.current;
    if (id !== null) { setLeaving(null); return; }
    last.current = null;
    if (was === null || motionLevel() !== "full") return;
    setLeaving(was);
    const t = setTimeout(() => setLeaving(null), STAGE_EXIT_MS);
    return () => clearTimeout(t);
  }, [id]);
  if (view) last.current = view;
  return leaving;
}

/** For the away summary, read what is still fresh on return and apply the same person-level projection as the visible stack. */
function SessionDoorway({ room, peers, onOverflow }: { room: Room<Item>; peers: CollabPeerLike[]; onOverflow: () => void }) {
  const returnSource = useMemo(() => ({
    freshPresence: () => sessionPeople(room.freshPresence?.() ?? room.presence()),
  }), [room]);
  const door = useDoorway(peers, { returnSource });
  return <DoorwayStack door={door} onOverflow={onOverflow} />;
}

/** How long a "Could not copy" line stays by the recap's Copy as text before it goes quiet again. */
export const RECAP_SAID_MS = 4000;
/** How long the Copy as text button reads "Copied" after a copy. */
export const RECAP_COPIED_MS = 1500;
/** How many recap rows come in one after the other; the rest come in with the last of them. */
export const RECAP_STAGGER_ROWS = 6;
/** Where the recap remembers, for each session on this device, that it already opened itself at the end. */
export const recapShownKey = (session: string): string => `creative.recap.shown.${session}`;
const recapShown = new Set<string>();

/** Whether the live session has ended: "again" when this person could start it again, and so sees that section, else "over". */
function useLiveEnded(live: LiveSession | null): "over" | "again" | null {
  const read = (): "over" | "again" | null => { const s = live?.snapshot(); return s?.phase !== "ended" ? null : s.canStart ? "again" : "over"; };
  const [ended, setEnded] = useState(read);
  useEffect(() => {
    const sync = () => setEnded(read());
    sync();
    if (!live) return;
    return live.subscribe(sync);
  }, [live]);
  return ended;
}

/** Opens the recap once per session for this person when it ends; false while it should not, or already did. */
function firstEnd(session: string): boolean {
  const key = recapShownKey(session);
  if (recapShown.has(key)) return false;
  recapShown.add(key);
  if (onDevice.getItem(key)) return false;
  onDevice.setItem(key, "1");
  return true;
}

const wrapUpShown = new Set<string>();
/** Opens the wrap-up by itself once per session for this person (and tab) when it ends. */
function firstWrapUp(session: string): boolean {
  const key = wrapUpShownKey(session);
  if (wrapUpShown.has(key)) return false;
  wrapUpShown.add(key);
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
  } catch { /* no storage: the set above remembers it for this page */ }
  return true;
}

/** A recap number: the number itself is the text; styles.css counts it up from 0 on screen only (`.recap-n`). */
const RecapN = ({ n }: { n: number }) => <span class="recap-n" style={{ "--recap-to": n } as JSX.CSSProperties}><span>{n}</span></span>;
const rowIn = (i: number) => ({ "--i": Math.min(i, RECAP_STAGGER_ROWS - 1) } as JSX.CSSProperties);

/**
 * What the session came to, folded under the board, in one order (recapOrder.ts): what was agreed, the open questions, then the
 * rest, with one place to copy, send or save it. It reads the board only, so it works the same for someone who can only look.
 * When the session ends it opens itself once, without taking the keyboard from someone who is busy elsewhere.
 */
/** `arrive`: the board was empty on this screen, so the recap row eases in under the board with its first card instead of
 *  pushing the lanes up at once; a board that opens with cards shows it as it is. */
/** One card in the recap: words, app source where applicable, where its task stands, label, lane (where the heading does not say it) and votes. */
function RecapLine({ c, veiled = false, taken, task }: { c: RecapCard; veiled?: boolean; taken?: string; task?: TaskOutcome }) {
  return <>
    <span dir="auto" class="recap-text">{shortLinks(c.text)}</span>
    {(c.origin || taken || task || c.label || c.lane || (!veiled && c.votes > 0)) && <span class="recap-meta muted">
      {c.origin && <span class="recap-origin">{c.origin}</span>}
      {taken && <span class="recap-origin">Taken up in {taken}</span>}
      {task && <span class="recap-task" data-done={task.done ? "" : undefined}><Icon name={task.done ? "check" : TASK_ICON} size={12} />{task.words}</span>}
      {c.label && <span class="label-chip" data-label={c.label}><Icon name={LABEL_ICON[c.label]} size={12} />{LABEL_TEXT[c.label]}</span>}
      {c.lane && <span>{c.lane}{!veiled && c.votes > 0 ? " · " : ""}</span>}
      {!veiled && c.votes > 0 && <span class="recap-votes"><RecapN n={c.votes} />{c.votes === 1 ? " vote" : " votes"}</span>}
    </span>}
    {c.details && <RecapDetails lines={c.details} />}
    {c.answers && <ul class="recap-answers">{c.answers.map((a, i) => <li key={i}>{a}</li>)}</ul>}
  </>;
}

/** What Save as file says for a moment: the file is handed to the downloads, or this frame refused it. */
export const SAVED_FILE = "Sent to your downloads";
export const SAVE_FAILED = "Could not save a file here. Copy the summary instead.";

const NO_AWARDS: readonly Award[] = [];
const NO_SENT: readonly Came[] = [];
const NO_OUTCOMES: Outcomes = new Map();
const NO_PLANS: readonly Planned[] = [];

const RecapPanel = memo(function RecapPanel({ recap, groups, canCopy, onCopy, onCopyLane, onSave, share, next, onWrapUp, onLaunch, ended = false, session, arrive = false, offline = false, veiled = false, awards = NO_AWARDS, themes = NO_THEMES, taken = NO_AWAY, tasks = NO_OUTCOMES, could = 0, onCould, looking = null, onTasks = null, sentOn = NO_SENT, onSentOpen, followUps = NO_PLANS, onPlan, canVote = false, onNotes, onCard, timeline = null }: {
  /** The cards on the timeline (cardDays.ts), once somebody put one there, and the way to all of it. */
  timeline?: { rows: readonly TimelineRow[]; hues: ReadonlyMap<string, number>; today: string; open: () => void } | null;
  recap: Pick<Recap, "cards" | "votes">; canCopy: boolean; onCopy: () => Promise<boolean | null>;
  /** The recap's parts, in the order every copy of it has too (recapOrder.ts). */
  groups: readonly RecapGroup[];
  /** Copies one part alone, answering as `onCopy` does. */
  onCopyLane?: (lane: string) => Promise<boolean | null>; onSave?: () => boolean; ended?: boolean; session: string; arrive?: boolean; offline?: boolean; veiled?: boolean;
  /** Send to…, Make a note (WhatNext.tsx `SendOrSave`), which stand beside Copy summary. */
  share?: ShareJobs;
  /** What the session leads on to (WhatNext.tsx); absent while that is offered beside Start again. */
  next?: NextJobs;
  /** Asks to look that are still open (recapLooks.ts); null when none is. */
  looking?: string | null;
  /** The Board tasks this session is on (OnTasks.tsx); null shows nothing. */
  onTasks?: OnBoard | null;
  /** What this person sent on from here (RecapSent.tsx), and opening the app it went to. */
  sentOn?: readonly Came[]; onSentOpen?: (app: string) => void;
  /** The session's follow-ups on the Schedule (PlanChips.tsx), and what opens one. */
  followUps?: readonly Planned[]; onPlan?: (p: Planned) => void;
  /** Wrap-up (Labs): opens the end-of-session moment again, once the session has ended. */
  onWrapUp?: () => void;
  /** Launch cards (Labs): make a card for the session that credits everyone (LaunchSheet.tsx). */
  onLaunch?: () => void;
  /** Card reactions (Labs): each reaction's clear favourite, as small awards under the votes. None while votes are hidden. */
  awards?: readonly Award[];
  /** Card stacks (Labs): the board's stacks as themes, the ones with the most votes first. */
  themes?: readonly Theme[];
  /** Carry on from last time: the title of the later session that took an action up, by card. */
  taken?: ReadonlyMap<string, string>;
  /** Where the tasks these cards became stand on the Board (taskOutcome.ts), by card. */
  tasks?: Outcomes;
  /** How many more cards could be tasks (couldBeTasks), 0 while that is not said, and Make tasks… to make them. */
  could?: number; onCould?: () => void;
  /** The person can still vote here: with no votes yet, the recap says how in one line. */
  canVote?: boolean;
  /** How it went, for the host (Labs; hostNotes.ts): opens the host's notes once the session has ended. */
  onNotes?: () => void;
  /** Brings a card of the recap into sight on the board, lit for a moment. */
  onCard?: GoToCard;
}) {
  const [open, setOpen] = useState(false);
  const [arriving, setArriving] = useState(() => arrive && motionLevel() === "full");
  const [said, setSaid] = useState<{ ok: boolean; text: string; copy: boolean; lane?: string } | null>(null);
  const [copiedWidth, setCopiedWidth] = useState<number | null>(null);
  /** Lanes whose cards are all shown, past the first RECAP_LANE_CARDS. */
  const [whole, setWhole] = useState<ReadonlySet<string>>(NONE);
  const toggleWhole = (lane: string) => setWhole((was) => {
    const next = new Set(was);
    if (!next.delete(lane)) next.add(lane);
    return next;
  });
  const toggleRef = useRef<HTMLButtonElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => { setSaid(null); setCopiedWidth(null); }, said.ok ? RECAP_COPIED_MS : RECAP_SAID_MS);
    return () => clearTimeout(t);
  }, [said]);
  // Opened for the end below the fold (a phone, where it sits under the board and People), the recap is brought into
  // sight once it has opened, so the end shows what the session came to; never past a card being written.
  const reveal = useRef(false);
  const showRecap = () => {
    if (!reveal.current) return;
    reveal.current = false;
    const box = toggleRef.current?.closest<HTMLElement>("section.recap");
    if (!box || writing()) return;
    const r = box.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) box.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  };
  useEffect(() => {
    if (!ended || !firstEnd(session)) return;
    reveal.current = true;
    setOpen(true);
    // Only a keyboard that is nowhere in particular comes to the recap; a field being typed in keeps it.
    const at = document.activeElement;
    if (!at || at === document.body) toggleRef.current?.focus({ preventScroll: true });
  }, [ended, session]);
  // Under reduced motion the recap opens at once; otherwise it is brought into sight when its opening is over.
  useEffect(() => { if (open && motionLevel() !== "full") showRecap(); }, [open]);
  const copy = async () => {
    setSaid(null);
    setCopiedWidth(null);
    const cols = colsRef.current;
    if (!cols) return;
    const doc = cols.ownerDocument;
    const focus = doc.activeElement;
    const selectHere = focus === doc.body || copyRef.current?.contains(focus);
    const width = copyRef.current?.querySelector("button")?.offsetWidth ?? 0;
    const ok = await onCopy();
    if (ok === null || colsRef.current !== cols) return;
    if (ok) setCopiedWidth(width > 0 ? width : null);
    else if (selectHere && doc.hasFocus() && !frameHidden(doc) && doc.activeElement === focus) {
      // Help the person copy the recap, without replacing a newer selection or editor's keyboard.
      const selection = doc.getSelection();
      try { if (selection?.isCollapsed) selection.selectAllChildren(cols); } catch { /* no selection here */ }
    }
    setSaid({ ok, text: ok ? "Copied" : "Could not copy. Select the text instead.", copy: true });
  };
  const copyLane = async (lane: string, title: string) => {
    if (!onCopyLane) return;
    const cols = colsRef.current;
    setSaid(null);
    setCopiedWidth(null);
    const ok = await onCopyLane(lane);
    if (ok === null || !cols || colsRef.current !== cols) return;
    setSaid({ ok, text: ok ? `Copied ${title}` : "Could not copy. Select the text instead.", copy: false, lane });
  };
  const save = () => {
    if (!onSave) return;
    const ok = onSave();
    setCopiedWidth(null);
    setSaid({ ok, text: ok ? SAVED_FILE : SAVE_FAILED, copy: false });
  };
  const copied = !!said?.ok && said.copy, came = outcomeLine(tasks);
  // Action items (Labs): who leaves with what, under the themes.
  const actionItems = useActionItemsHere();
  // Rows come in one after another, in the order they are read.
  let row = 0;
  const rows = (n: number) => { const from = row; row += n; return (i: number) => rowIn(from + i); };
  const groupOf = (g: RecapGroup) => {
    const rest = g.cards.length - RECAP_LANE_CARDS, all = whole.has(g.id);
    return (
      <section key={g.id} class="recap-group" aria-label={g.title} style={rowIn(row++)}>
        <div class="recap-group-head">
          <h3><span>{g.title}</span><span class="muted recap-group-n">{cardCount(g.cards.length)}</span></h3>
          {/* One part alone: a meeting's actions for a message, without the rest of the summary. */}
          {canCopy && onCopyLane && (
            <IconButton icon={said?.ok && said.lane === g.id ? "check" : "copy"} size={14} label={`Copy ${g.title}`} onClick={() => { void copyLane(g.id, g.title); }} />
          )}
        </div>
        <ol class="recap-items">{(all ? g.cards : g.cards.slice(0, RECAP_LANE_CARDS)).map((c) => <RecapRow key={c.id} id={c.id} text={c.text} onGo={onCard} class="recap-item"><RecapLine c={c} veiled={veiled} taken={taken.get(c.id)} task={tasks.get(c.id)} /></RecapRow>)}</ol>
        {/* The rest of a long part opens in place; the button stays put, so the keyboard stays with it. */}
        {rest > 0 && (
          <button type="button" class="card-text-toggle recap-more" aria-expanded={all} aria-label={all ? `Show fewer cards in ${g.title}` : `Show ${rest} more in ${g.title}`} onClick={() => toggleWhole(g.id)}>
            {all ? "Show fewer" : `Show ${rest} more`}
          </button>
        )}
      </section>
    );
  };
  return (
    <section class={`recap${open ? " open" : ""}${arriving ? " arrive" : ""}`} aria-label="Recap"
      onAnimationEnd={(e) => { if (e.target === e.currentTarget && e.animationName === "creative-recap-in") setArriving(false); }}>
      <button ref={toggleRef} type="button" class="recap-toggle" aria-expanded={open} aria-controls="creative-recap" title={open ? "Hide the recap" : "Show the recap"} onClick={() => { reveal.current = false; setOpen(!open); }}>
        <Icon name="right" size={12} />
        <span class="recap-name">Recap</span>
        <span class="muted">{tallyOf(recap)}<BoardTotal /></span>
      </button>
      {open && (
        <div class="recap-body" id="creative-recap" onAnimationEnd={(e) => { if (e.target === e.currentTarget) showRecap(); }}>
          <div class="recap-inner">
            {offline && <p class="muted" role="note">Offline. This recap may not include teammates’ latest changes.</p>}
            {(came || could > 0) && <p class="muted recap-came">{came}{came && could > 0 && " · "}{could > 0 && <LinkButton size="inline" onClick={onCould}>{couldWords(could, came !== null)}</LinkButton>}</p>}
            {looking && <p class="muted recap-looking">{looking}</p>}
            {onSentOpen && <RecapSent came={sentOn} onOpen={onSentOpen} />}
            <div class="recap-cols" ref={colsRef}>
              {veiled ? <p class="muted">{VOTES_HIDDEN}</p>
                : recap.votes === 0 && canVote && <p class="muted recap-nudge">No votes yet. Press <span class="recap-nudge-vote" aria-hidden="true"><Icon name="up" size={12} /></span><span class="sr-only">Vote</span> on the cards you like most.</p>}
              <div class="recap-lanes">
                {groups.filter((g) => g.stage === "agreed").map(groupOf)}
                {actionItems && actionItems.actions.length > 0 && <ActionItemsRecap ai={actionItems} rowStyle={rows(actionItems.actions.length)} onCard={onCard} />}
                {timeline && timeline.rows.length > 0 && <TimelineRecap rows={timeline.rows} here={timeline} rowStyle={rows(Math.min(timeline.rows.length, 6))} onCard={onCard} onOpen={timeline.open} />}
                {groups.filter((g) => g.stage !== "agreed").map(groupOf)}
              </div>
              {!veiled && awards.length > 0 && <section aria-label="Reactions">
                <h3>Reactions</h3>
                <ul class="recap-awards">
                  {awards.map((a) => (
                    <RecapRow key={a.kind} id={a.card} text={a.text} onGo={onCard} class="recap-award" style={rowIn(row++)}>
                      <span class="recap-award-mark" aria-hidden="true">{LIVE_REACTION_MARKS[a.kind].glyph}</span>
                      <span class="recap-award-body">
                        <span class="recap-award-title">{AWARD_TITLE[a.kind]}</span>
                        <span dir="auto" class="recap-text">{a.text}</span>
                        <span class="recap-award-n muted">{peopleCount(a.count)}</span>
                      </span>
                    </RecapRow>
                  ))}
                </ul>
              </section>}
              {themes.length > 0 && <section aria-label="Themes">
                <h3>Themes</h3>
                <ul class="recap-themes">
                  {themes.map((t) => (
                    <RecapRow key={t.top} id={t.top} text={t.name} onGo={onCard} class="recap-theme" style={rowIn(row++)}>
                      <span class="recap-theme-mark" aria-hidden="true"><Icon name="layers" size={14} /></span>
                      <span class="recap-award-body">
                        <span dir="auto" class="recap-text">{t.name}</span>
                        <span class="recap-award-n muted">{`${t.lane}, ${cardCount(t.cards)}${veiled ? "" : `, ${voteCount(t.votes)}`}`}</span>
                      </span>
                    </RecapRow>
                  ))}
                </ul>
              </section>}
            </div>
            <div class="recap-foot">
              {onTasks && <OnTasksChip on={onTasks} up />}
              {onPlan && <FollowUpChip plans={followUps} open={onPlan} up />}
              <span class="grow" />
              {onWrapUp && <Button size="sm" icon="star" onClick={onWrapUp}>{WRAP_UP_BUTTON}</Button>}
              {onNotes && <Button size="sm" icon="chart" class="hn-open" haspopup="dialog" onClick={onNotes}>How it went</Button>}
              <span class={`recap-said${said && !said.ok ? " bad" : ""}${copied ? " sr-only" : ""}`} role="status">
                {said ? said.text : ""}
              </span>
              {canCopy && onLaunch && <Button size="sm" icon="send" haspopup="dialog" onClick={onLaunch}>Make a launch card</Button>}
              {canCopy && (
                <span class="recap-copy" ref={copyRef}>
                  <Button size="sm" icon={copied ? "check" : "copy"} style={copied && copiedWidth ? { minWidth: `${copiedWidth}px` } : undefined} onClick={() => { void copy(); }}>
                    {copied ? "Copied" : "Copy summary"}
                  </Button>
                </span>
              )}
              {canCopy && share && <SendOrSave jobs={{ ...share, save: onSave && save }} />}
              {canCopy && next && <WhatNext foot jobs={next} />}
            </div>
          </div>
        </div>
      )}
    </section>
  );
});

// The parts around the board that follow their own data (the people here, reactions, the title, the
// people list), drawn again only when what they are given changes: the board re-renders on every vote and lane change.
const SessionTitleM = memo(SessionTitle);
const PeopleHereM = memo(PeopleHere);
const ReactionFloatM = memo(ReactionFloat);
const ReconnectingM = memo(Reconnecting);
const SteadyM = memo(Steady);
const StatusPill = memo(CollabStatusPill);
const PeopleList = memo(LivePeople);

/** What the session's Voting row says beside its name: the limit and whether votes are hidden, nothing when voting is free. */
export function rulesSummary(rules: VoteRules): string | undefined {
  const parts = [rules.votes > 0 ? budgetText(rules.votes) : "", rules.hidden ? "hidden" : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

/**
 * Catch up (Labs): one quiet line over the board with the faces of who added things, what came in since this person
 * was last here, and a button that walks through those cards one at a time ("Show me", "Next (2 of 3)", "Done").
 */
function CatchUpLine({ caught, steps, walked, hues, onStep, onClose }: { caught: CatchUp; steps: number; walked: number; hues: ReadonlyMap<string, number>; onStep: () => void; onClose: () => void }) {
  const faces = facesOf(caught.people, hues);
  return (
    <section class="catch-up" aria-label={CATCH_UP_LABEL}>
      {faces.length > 0 && (
        // The names are in the sentence beside them; these are only pictures of them.
        <span class="catch-faces" aria-hidden="true">
          {faces.map((f) => <span key={f.name} class="catch-face" data-peer-hue={f.hue}>{f.initials}</span>)}
        </span>
      )}
      <span class="catch-text">{catchUpText(caught)}</span>
      <span class="catch-actions">
        <Button size="sm" icon={walked >= steps ? "check" : "right"} onClick={onStep}>{stepLabel(walked, steps)}</Button>
        <IconButton icon="x" label="Dismiss" size={14} onClick={onClose} />
      </span>
    </section>
  );
}

/**
 * The voting line near the cards, while the session has a limit or hides its votes: a dot for each vote this person
 * has (filled once given) with "2 votes left" in words, and "Votes are hidden until they are shown." with Show votes
 * for whoever runs it. A vote pressed with none left makes the line say why for a moment.
 */
function VoteMeter({ rules, left, used, canRun, onShow, nudged, coins = false }: { rules: VoteRules; left: number | null; used: number; canRun: boolean; onShow: () => void; nudged: boolean; coins?: boolean }) {
  const budget = rules.votes;
  return (
    <div class={`vote-meter${nudged ? " nudged" : ""}${coins ? " coins" : ""}`}>
      {left !== null && budget > 0 && (
        <span class="vote-budget">
          <span class="vote-dots" aria-hidden="true">
            {Array.from({ length: budget }, (_, i) => <span key={i} class={i < Math.min(used, budget) ? "vote-dot on" : "vote-dot"} />)}
          </span>
          <span key={nudged ? "why" : "left"} class="vote-left">{nudged ? spentText(budget, used) : used > budget ? overLimitText(used - budget) : votesLeftText(left)}</span>
        </span>
      )}
      {rules.hidden && (
        <span class="vote-hidden muted"><Icon name="eyeoff" size={12} />{VOTES_HIDDEN}</span>
      )}
      {rules.hidden && canRun && <Button size="sm" icon="eye" onClick={onShow}>{SHOW_VOTES}</Button>}
    </div>
  );
}

/** Device-local personal work has no signed-in actor; a shared scope must say whose visit this is. */
function sourceActorIn(scope: ReturnType<typeof mini.collab.scope>, key: string | null): string | undefined {
  if (scope.key !== key) return undefined;
  const id = scope.self?.id;
  return id ? `user:${id}` : scope.kind === "personal" ? "device" : undefined;
}

interface SessionProps {
  opening: Opening;
  onBack: () => void;
  /** Renames the session in the list; absent where the person cannot write. `base` is the title the edit started from. */
  rename?: (title: string, base: string) => Promise<unknown>;
  /** Opened from the list: the screen slides in from the side. */
  enter?: boolean;
  /** Keep the room calm (calm.ts): the host asked this person to step out, or closed the session to new people. */
  onAway?: (why: Away) => void;
  /**
   * Started from another app (Start a session about this, Get feedback in a session; handoff.ts): where it came from, said
   * beside the kind with the way back when there is one, and the starting cards the person kept, added once when the board
   * can take them (then `onSeeded`).
   */
  origin?: { from: string; text: string; cards: readonly string[]; back?: Back; seeds?: readonly SeedCard[] };
  onSeeded?: () => void;
  /** What a hand-off from another project has just put here (Labs, carry.ts), offered back once as one step (then `onCarried`). */
  carried?: Carried;
  onCarried?: () => void;
  /** Welcome home (Labs, welcome.ts): a template's cards, placed in their lanes once the board can take them (then `onTemplated`). */
  template?: TemplateSeed;
  onTemplated?: () => void;
  /**
   * Trail (Labs, trail.ts): the path the work came by, kept with the session on this device. Shown under the title in place of
   * the origin's words, and carried on by Put on a board and Make an app from this.
   */
  trail?: readonly TrailStop[];
  /** What is typed in each lane's add field and not added yet, by `unsentKey`, kept by the app so that leaving the session and
   *  coming back finds the words where they were. Without it, each field starts empty. */
  unsent?: Map<string, string>;
  /** The same for a card being edited: each edit whose words differ from the card's, by `unsentKey` with the card's id. */
  unsaved?: Map<string, CardDraft>;
  /** The sessions listed here, to carry on from the last one of this kind (lastTime.ts). */
  sessions?: readonly { id: string; value: SessionInfo }[];
  /** Cards another app sent, for the lane the person chose (cardsSent.ts), and what to do once they are taken in. */
  sent?: CardsSent;
  onSent?: () => void;
  /** Somebody took this session off the list while it is open here: puts it back as it was listed. */
  unlisted?: () => Promise<void>;
  /** Said once as the session opens. */
  note?: string;
  /** Once it has ended, the way on to the session after it (nextSession.ts): one to start, or one that is listed to open. */
  onward?: "start" | "open";
  onNext?: () => Promise<void>;
  /** Opens another session of the list, by its id: the one cards were just copied to. */
  onOpenSession?: (session: string) => void;
  /** A link to one card opened the session (landing.ts): that card is shown once, also when this session was open already. */
  land?: { card: string };
  onLanded?: () => void;
  /** Opened from the inbox or a teammate's link (lookArrive.ts): a new object each time, and what to do once it was used. */
  arrivedLook?: object;
  onArrivedLook?: () => void;
  /**
   * What's happening (Labs): what I am doing here, in a few words ("writing in Ideas"), or null. App says it on the list of
   * sessions, so Home's Live now can tell others.
   */
  onDoing?: (doing: string | null) => void;
  /** What's happening (Labs): how many cards the board has, for Live now on Home. */
  onCards?: (cards: number) => void;
  /** What's happening (Labs): whether I keep this session's door closed (Knock first), for Live now on Home. */
  onDoor?: (closed: boolean) => void;
  /** Remix (Labs, RemixLine.tsx): the list's sessions and the way to start and open a remix; absent where the list is not here. */
  remix?: RemixHooks;
}
/** Written before the session opened. `forget`, for a session that was started for it: takes it off the list again and leaves it;
 *  false when somebody changed it there since. */
export interface Carried { id: string; at: number; made: readonly { id: string; card: Card }[]; forget?: () => Promise<boolean> }
export const CARRIED_STAYS = "Something was added to this session since, so it stays on the list.";
const NO_SESSIONS: NonNullable<SessionProps["sessions"]> = [];

/** Where the session came from, without the name when the title over it is the same. */
const originWords = (o: { from: string; text: string }, title: string): string => (o.text === `From ${o.from}: ${title}` ? `From ${o.from}` : o.text);

export function Session({ opening, onBack, rename, enter = false, origin, onSeeded, template, onTemplated, trail, unsent, unsaved, sessions = NO_SESSIONS, unlisted, note, onward, onNext, onOpenSession, land, onLanded, arrivedLook, onArrivedLook, sent: cardsSent, onSent, onDoing, onCards, onDoor, remix, onAway, carried, onCarried }: SessionProps) {
  const { room: openRoom, error, retry } = useRoom<Item>(roomOf(opening.session), validItem);
  // The board follows who is here, not where every pointer is: with a crowd, pointer moves would redraw it all the time.
  // The live session and the play layer take `signalRoom`, which also hands on hands, reactions, waves and notes.
  const room = useMemo(() => (openRoom ? calmPresence(openRoom, "people") : null), [openRoom]);
  const signalRoom = useMemo(() => (openRoom ? calmPresence(openRoom, "signals") : null), [openRoom]);
  const rs = useCollabRoom<Item, unknown>(room);
  // Records of the team's own apps on the cards (cardRecord.ts), as each person may see them.
  const records = useCardRecords(rs.entries, room !== null && room.scope.kind !== "personal");
  // Trail (Labs, trail.ts): this session's room is one Creative can say who is in; the trail asks who is at its earlier stops.
  useEffect(() => (room ? keepOpenRoom(opening.session, room) : undefined), [room, opening.session]);
  const trailHere = useStopsHere(trail, !!trail?.length);
  // The word beside the title follows this person's writes, and the room's own status while offline.
  const waiting = rs.status === "offline" && rs.entries.some((e) => (e as { pending?: boolean }).pending === true);
  const { state: saveState, track } = useSaveState(rs.status === "offline", waiting);
  // A slow save already says "Saving…" and then "Saved" beside the title; a card's own saved line would say it twice.
  const saveWord = useRef(saveState);
  saveWord.current = saveState;
  const peers = useMemo(() => sessionPeople(rs.peers), [rs.peers]);
  useRoomTempo(peers.length + 1);
  const [live, setLive] = useState<LiveSession | null>(null);
  const [, repaintSpotlight] = useState(0);
  const [order, setOrder] = useState<Order>(() => keptOrder(opening.session));
  // The person's own choice; until they make one, people show while the session runs or someone else is here.
  const [people, setPeople] = useState<boolean | null>(null);
  // "+N" and the raised-hands count show the list and take the keyboard to it (it can be below the board on a phone);
  // Escape in the list hands the keyboard back to what opened it.
  const peopleList = useRef<HTMLElement>(null);
  const peopleFrom = useRef<HTMLElement | null>(null);
  const [peopleAsked, setPeopleAsked] = useState(0);
  const showPeopleList = useCallback(() => {
    peopleFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPeople(true);
    setPeopleAsked((n) => n + 1);
  }, []);
  useEffect(() => {
    const list = peopleList.current;
    if (!peopleAsked || !list) return;
    list.scrollIntoView({ block: "nearest" });
    list.focus({ preventScroll: true });
  }, [peopleAsked]);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [notice, setNotice] = useState<Notice | null>(() => (note ? { text: note, tone: "ok" } : null));
  // Doorway (Labs): Creative's own `labsDoorway` setting, followed live; off, people come and go as before.
  const [doorway, setDoorway] = useState(() => { try { return doorwayLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  // Pour (Labs): Creative's own `labsPour` setting; on, the hovering Add menu sits at the top of the board (SessionPour.tsx).
  const pourOn = usePourSwitch();
  // Find on the board (Labs, SessionFind.tsx): Creative's own `labsFind` setting; on, Mod+F finds cards, words and people.
  const findOn = useFindLab();
  useEffect(() => { try { return mini.on("settings", (s) => setDoorway(doorwayLab(s))); } catch { return undefined; } }, []);
  // Waiting room (Labs): Creative's own `labsLobby` setting, followed live (WaitingRoom.tsx).
  const [lobbyOn, setLobbyOn] = useState(() => { try { return lobbyLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setLobbyOn(lobbyLab(s))); } catch { return undefined; } }, []);
  // Light up (Labs): Creative's own `labsLightUp` setting, followed live. Dimming the cards without votes is this
  // screen's view only; nobody else's board changes.
  const [lightUp, setLightUp] = useState(() => { try { return lightUpLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setLightUp(lightUpLab(s))); } catch { return undefined; } }, []);
  const [dim, setDim] = useState(false);
  // Faces (Labs): Creative's own `labsFaces` setting, followed live (faces.ts, faces.css).
  const [faces, setFaces] = useState(() => { try { return facesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setFaces(facesLab(s))); } catch { return undefined; } }, []);
  // Fan out from Creative (Labs): Creative's own `labsFanOut` setting, followed live.
  const [fanOut, setFanOut] = useState(() => { try { return fanOutLab(mini.settings); } catch { return false; } });
  useEffect(() => { try { return mini.on("settings", (s) => setFanOut(fanOutLab(s))); } catch { return undefined; } }, []);

  // Keep the room calm (calm.ts): the reactions of someone the host paused are left out of what this screen hears. Every
  // screen honours it, with or without the lab, so a pause holds for everyone.
  const calmQuiet = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!signalRoom) { setLive(null); return; }
    const s = liveSession(calmLiveRoom(signalRoom, () => calmQuiet.current));
    setLive(s);
    return () => s.close();
  }, [signalRoom]);
  // Faces (Labs): say when this window has stepped away, and when it is back (away.ts).
  useAwayBeacon(live, faces);
  const { running, liveKind, spot, canShow } = useLiveBoardState(live);
  const over = useLiveEnded(live), ended = over !== null;

  useEffect(() => {
    try { mini.ui.setTitle("Creative", opening.title); } catch { /* a host without titles */ }
  }, [opening.title]);

  const me = room?.scope.self ?? ME;
  // How it went, for the host (Labs, hostNotes.ts): who was here is kept on this device while I host, and once the session
  // has ended the person who hosted it can open a few notes on how it went from the recap. Nobody else sees them.
  const hostNotesOn = useHostNotesLab();
  const seenHere = useSeenWhileHosting(live, opening.session, hostNotesOn);
  const endedState = useMemo(() => (ended ? live?.snapshot()?.state ?? null : null), [ended, live]);
  const iHosted = hostNotesOn && endedState !== null && endedState.endedAt !== null && endedState.host.id === me.id;
  const [notesOpen, setNotesOpen] = useState(false);
  const openNotes = useCallback(() => setNotesOpen(true), []);
  // Writing round (Labs, round.ts): Creative's own `labsRound` setting, followed live. While a round is on, the cards other
  // people write in it are left out of this person's board and gather face down at the foot of their lane; off, or once
  // the round is over, every card shows as before.
  const roundLabOn = useRoundLab();
  // Cards you can pick up (Labs, tactile.ts): on only with the lab and full motion; a card still in the hand when the
  // session closes is put back at once.
  const tactile = useTactile();
  useEffect(() => dropHeld, []);
  // Weigh up a choice (Labs, DecideSpace.tsx): pros and cons, an impact and effort square, and a decided moment with a record.
  const decideOn = useDecideLab();
  const [decideAsk, setDecideAsk] = useState(0);
  const overDaysOn = useOverDaysLab();
  // Sessions over days (Labs): before the Vote part nobody votes yet, and the counts stay hidden until wrapping up starts.
  const [daysGate, setDaysGate] = useState<VoteGate | null>(null);
  // Playful sessions (Labs, PlayLayer.tsx): reactions from where people are, combos, a chorus, and waves.
  const playOn = usePlayLab();
  // Play sounds (playSound.ts): off unless turned on in More, kept on this device.
  const [soundsOn, setSoundsOn] = useState(soundOn);
  useEffect(() => onSoundChange(() => setSoundsOn(soundOn())), []);
  // Who is here for the board's group moments (PlayMore.tsx): everyone's id, me included, and their colours (mine null).
  const hereIds = useMemo(() => [...new Set([me.id, ...peers.map((p) => p.id)])], [peers, me.id]);
  // Whoever can only look picks nothing, writes nothing and agrees to nothing, so nobody waits for them.
  const looking = useMemo(() => new Set([...peers.filter((p) => p.role === "viewer" && p.id !== me.id).map((p) => p.id), ...(rs.readOnly ? [me.id] : [])]), [peers, me.id, rs.readOnly]);
  const takingPart = useMemo(() => hereIds.filter((id) => !looking.has(id)), [hereIds, looking]);
  const hereHues = useMemo(() => hereIds.map((id) => (id === me.id ? null : peers.find((p) => p.id === id)?.hue ?? null)), [hereIds, peers, me.id]);
  const boardMapOn = useBoardMapLab();
  // Huddle (Labs, HuddleLayer.tsx): who is talking while people work, and which card they mean.
  const huddleOn = useHuddleLab();
  // Session looks (Labs, looks.ts): the look the session was given, or plain with the lab off.
  const looksOn = useLooksLab();
  const lookEntry = useMemo(() => (looksOn ? lookOf(rs.entries) : null), [looksOn, rs.entries]);
  const lookWant = lookIdOf(looksOn, lookEntry);
  // Calm when the connection drops (Labs, SteadyLayer.tsx): its pill, marks and two-versions sheet; a clash it shows keeps the error line quiet.
  const steadyOn = useSteadyLab();
  const steadyOnRef = useRef(steadyOn);
  steadyOnRef.current = steadyOn;
  const clashQuiet = useRef(new Set<string>());
  // Launch cards (Labs, LaunchSheet.tsx): the recap offers a card for the session, posted to the workspace's Launches shelf.
  const launchOn = useLaunchCardLab();
  const [launchOpen, setLaunchOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const inkOn = useInkLab();
  // Rounds, tables, games and cards go by one clock, whatever the clock of this computer says (roomClock.ts).
  useRoomClock(room, me.id, rs.entries, saveState);
  const round = useMemo(() => (roundLabOn ? roundOf(rs.entries) : null), [roundLabOn, rs.entries]);
  // Game modes (Labs; games.ts): the game being played, and the sheet that starts one.
  const gamesOn = useGamesLab();
  const game = useMemo(() => (gamesOn ? gameOf(rs.entries) : null), [gamesOn, rs.entries]);
  const [gameSheet, setGameSheet] = useState(false);
  const roundLive = useRoundLive(round);
  // Names off (Labs, namesOff.ts): whoever runs the session can turn names off, and new cards then go in with no name at
  // all. A session whose names are off is honoured whatever this person's own Labs setting; the setting only offers the
  // switch. Which anonymous cards are this person's is known on this device only.
  const namesLabOn = useNamesLab();
  const namesOff = useMemo(() => namesOffIn(rs.entries), [rs.entries]);
  const { mine: mineAnon, remember: rememberAnon } = useMineAnon(opening.session);
  const mineAnonRef = useRef(mineAnon);
  mineAnonRef.current = mineAnon;
  const down = useMemo(() => (roundLive ? downOf(rs.entries, round, me.id, roomNow(), mineAnon) : NO_DOWN), [roundLive, rs.entries, round, me.id, mineAnon]);
  // Keep the room calm (Labs for the host's tools; calm.ts, CalmRoom.tsx): what the host hid or paused is left out of the
  // board on every screen, and a lane the host locked takes no changes from anyone else.
  const calm = useCalm({ room, entries: rs.entries, live, me, readOnly: rs.readOnly });
  calmQuiet.current = calm.quiet;
  const [calmOpen, setCalmOpen] = useState(false);
  useEffect(() => { if (calm.away) onAway?.(calm.away); }, [calm.away]);
  useEffect(() => { if (!calm.canCalm) setCalmOpen(false); }, [calm.canCalm]);
  // Breakout groups (Labs, breakout.ts): while the tables are on, the cards other tables write are left out of a seated
  // person's board, so each table works on its own patch of the shared board until everyone comes back.
  const bo = useBreakout(rs.entries, me.id);
  const unparked = useMemo(() => withoutOtherTables(calm.filter(withoutDown(rs.entries, down)) as typeof rs.entries, bo.tables, bo.view), [rs.entries, down, calm.filter, bo.tables, bo.view]);
  // Parking lot (Labs, park.ts): Creative's own `labsPark` setting, followed live. Parked cards leave the board for the
  // lot under the lanes, with their votes and stacks kept for when they come back; off, every card shows as before.
  const parkLabOn = useParkLab();
  const tickets = useMemo(() => (parkLabOn ? ticketsOf(unparked) : NO_TICKETS), [parkLabOn, unparked]);
  const entries = useMemo(() => withoutParked(unparked, tickets), [unparked, tickets]);
  const piles = useMemo(() => pilesOf(down), [down]);
  const roundTally = useMemo(() => roundCount(rs.entries, round), [rs.entries, round]);
  // Session plan (Labs, hostPlan.ts): Creative's own `labsHostPlan` setting. The plan is one entry of the room; its path
  // shows under the live bar while the session runs, and the lane its step calls is lit.
  const planLabOn = useHostPlanLab();
  const plan = useMemo(() => (planLabOn ? planOf(rs.entries) : null), [planLabOn, rs.entries]);
  const calledId = calledLane(plan);
  // Follow the host (Labs, lead.ts): Creative's own `labsFollowHost` setting. The lead is one entry of the room; while it
  // is on, everyone else's board follows the card the host is on, and the host can bring everyone to a card.
  const leadLabOn = useFollowHostLab();
  const lead = useMemo(() => (leadLabOn ? leadOf(rs.entries) : null), [leadLabOn, rs.entries]);
  // Give the floor (Labs, floor.ts): Creative's own `labsGiveFloor` setting. The floor is one entry of the room.
  const floorLabOn = useGiveFloorLab();
  const floor = useMemo(() => (floorLabOn ? floorOf(rs.entries) : null), [floorLabOn, rs.entries]);
  // Rewind (Labs, rewind.ts): Creative's own `labsRewind` setting, followed live. While this person looks back, their
  // board is built from the session as it was at that moment and is read only; nobody else's board moves.
  const rewindLabOn = useRewindLab();
  const [rewind, setRewind] = useState<{ opened: number; at: number; focus: boolean } | null>(null);
  const span = useMemo(() => (rewindLabOn ? spanOf(entries, rewind?.opened ?? Date.now()) : null), [rewindLabOn, entries, rewind?.opened]);
  const rewinding = rewind !== null && span !== null;
  const rewindAt = rewinding ? rewind.at : null;
  // Looking back, a card parked later is still on the board as it was then.
  const asThen = useMemo(() => {
    if (rewindAt === null) return entries;
    const then = asOf(unparked, rewindAt);
    return parkLabOn ? withoutParked(then, ticketsOf(then)) : then;
  }, [rewindAt, entries, unparked, parkLabOn]);
  const ticks = useMemo(() => (rewinding && span ? ticksOf(entries, span) : NO_TICKS), [rewinding, entries, span]);
  const moments = useMemo(() => (rewinding && span ? momentsOf(entries, span, round) : NO_MOMENTS), [rewinding, entries, span, round]);
  const rewindTally = useMemo(() => (rewindAt === null ? NO_TALLY : tallyAt(entries, rewindAt)), [rewindAt, entries]);
  useEffect(() => { if (rewind && (!rewindLabOn || !span)) setRewind(null); }, [rewind, rewindLabOn, span]);
  // Session templates (Labs; guide.ts): the steps a session from a template came with.
  const templatesOn = useTemplatesLab();
  const guide = useMemo(() => (templatesOn ? guideOf(rs.entries) : null), [templatesOn, rs.entries]);
  // Saving the session as a template (Session templates, Labs): its cards as they stand when the sheet opens.
  const [saveOpen, setSaveOpen] = useState(false);
  // It keeps the lanes on the board, and each card starts in the lane that shows it. Only cards this person's board shows: the
  // template is for the whole workspace, so what lies face down, at another table or hidden by the host stays out of it.
  const saveLanes = useMemo(() => (saveOpen ? shapeOf(rs.entries, opening.kind) : undefined), [saveOpen, rs.entries, opening.kind]);
  const saveCards = useMemo(() => (saveOpen ? unparked.flatMap((e) => (e.value.t === "card" ? [{ lane: laneShownIn(layoutOf(rs.entries, opening.kind), e.value.lane), text: e.value.text }] : [])) : []), [saveOpen, unparked, rs.entries, opening.kind]);
  // Warm-ups (Labs, warmup.ts): Creative's own `labsWarmups` setting, followed live. One warm-up at a time, live for
  // everyone, its answers one entry per person; when it is over its result goes on the board as a card.
  const warmLabOn = useWarmupLab();
  const warm = useMemo(() => (warmLabOn ? warmupOf(rs.entries) : null), [warmLabOn, rs.entries]);
  const warmAnswers = useMemo(() => answersOf(rs.entries, warm), [rs.entries, warm]);
  const warmLive = useWarmLive(warm, warmAnswers);
  // When it ends: Pass the pen can end before its time, with its last turn.
  const warmEnd = warm === null ? 0 : warmEndOf(warm, warmAnswers);
  // The game whoever runs the session is dealing, before anyone else sees it; and the result this person put away.
  const [warmDealing, setWarmDealing] = useState<Game | null>(null);
  // Somebody else's warm-up starting puts it away: it would come back over the board, and take the keyboard, once theirs is over.
  useEffect(() => { if (warmLive) setWarmDealing(null); }, [warmLive]);
  // Where the dealt prompts start: the first, or after the one just played for Play again.
  const [dealFrom, setDealFrom] = useState(0);
  const [warmClosed, setWarmClosed] = useState<string | null>(null);
  // An empty board offers a warm-up once someone else is here; Not now puts the offer away for this visit.
  const [warmOfferOff, setWarmOfferOff] = useState(false);
  // A planned session that has not started: people gather for it, and the offer passes the wait (even with cards up).
  const warmWaiting = useLiveWaiting(warmLabOn ? live : null, opening.starts !== undefined);
  // An over warm-up's result stays above the board for a while, then goes by itself.
  const warmShown = warm !== null && warmClosed !== warm.key && (warmLive || roomNow() < warmEnd + RESULT_MS);
  useRoomTime(warmShown && !warmLive ? warmEnd + RESULT_MS : null);
  // While a session runs, everyone sees the lanes of the kind it was started as.
  const kind: Kind = running && isKind(liveKind) ? liveKind : opening.kind;
  // The session's own lanes (laneItems.ts): their names, colours and order, and where the cards of one that was taken off show.
  const layout = useMemo(() => layoutOf(rs.entries, kind), [rs.entries, kind]);
  const lanes = layout.lanes;
  const lanesNow = useRef(lanes);
  lanesNow.current = lanes;
  const laneOptions = useMemo<LaneOption[]>(() => lanes.map((l) => ({ value: l.id, label: l.title })), [lanes]);
  const steadyLaneTitle = useCallback((id: string) => lanes.find((l) => l.id === laneShownIn(layout, id))?.title ?? id, [layout]);
  const inkLanes = useMemo(() => lanes.map((l) => ({ id: l.id, title: l.title })), [lanes]);
  // A card cannot be moved into a lane the host locked (Keep the room calm); each lane's lock, read once per change.
  const laneLocks = useMemo(() => new Map(lanes.map((l) => [l.id, calm.lockFor(l.id)] as const)), [lanes, calm.lockFor]);
  const laneMoves = useMemo(() => laneOptions.filter((o) => { const l = laneLocks.get(o.value); return !l || l.free; }), [laneOptions, laneLocks]);
  // Cards and lanes that did not change keep their objects, so a vote or a new card re-renders only what it touched.
  // How the session votes (a limit each, counts hidden until shown), set by whoever runs it.
  const rules = useMemo(() => rulesOf(rs.entries), [rs.entries]);
  const veiled = rules.hidden || daysGate?.veil === true;
  // While the votes are hidden, the cards keep the order they were written in: an order by votes would give the counts away.
  const byVotes = order === "votes" && !veiled;
  // Occasions (Labs, OccasionLights.tsx): today's occasion on this device, and the group moments it adds to the moment line.
  const occasionsOn = useOccasionsLab();
  // Everyone heard (Labs, HeardRing.tsx): the host's private ring of who is being heard, while the session runs.
  const heardOn = useHeardLab();
  const occasion = useOccasion(occasionsOn && room !== null, hereIds.length);
  const laneIds = useMemo(() => lanes.map((l) => l.id), [lanes]);
  const occasionMoments = useMemo(() => (occasionsOn
    ? occasionMomentsOf({ entries: rs.entries, lanes: laneIds, here: hereIds, veiled, occasion, yearOf: (at) => localDay(new Date(at), deviceZone()).year })
    : NO_OCCASION_MOMENTS), [occasionsOn, rs.entries, laneIds, hereIds, veiled, occasion]);
  // The order people gave a lane's cards by hand (places.ts), kept in the room's arrangement.
  const lastPlaces = useRef<Places>(NO_PLACES);
  const places = useMemo(() => placesOf(rs.arrangement, lastPlaces.current), [rs.arrangement]);
  lastPlaces.current = places;
  const readBoard = () => arranged(boardOf(entries, kind, me.id), places);
  const lastBoard = useRef<Board | null>(null);
  const board = useMemo(() => {
    const read = arranged(boardOf(asThen, kind, me.id, byVotes), places, byVotes);
    return keepViews(lastBoard.current, veiled ? veil(read) : read);
  }, [asThen, kind, me.id, byVotes, veiled, places]);
  lastBoard.current = board;
  // The board as it is now, also while this person looks back: a game or a choice the room is in goes on over these cards.
  const boardNow = useMemo(() => {
    if (rewindAt === null) return board;
    const read = arranged(boardOf(entries, kind, me.id, byVotes), places, byVotes);
    return veiled ? veil(read) : read;
  }, [rewindAt, board, entries, kind, me.id, byVotes, veiled, places]);
  // Find a card (FindCards.tsx): the lanes show only the cards that match, on this screen alone. The board, the recap and
  // what is copied stay whole.
  const [find, setFind] = useState<CardFind>(NO_FIND);
  // Which questions still wait for an answer, read only where the filter that asks for them can show.
  const askedRead = useRef(NO_QUESTIONS);
  const asked = useMemo(() => (askedRead.current = board.cards > FIND_FROM || find.open ? questionsOf(entries, kind, me.id, askedRead.current) : NO_QUESTIONS), [board.cards > FIND_FROM, find.open, entries, kind, me.id]);
  const waits = useCallback((id: string) => asked.asks.has(id) && !asked.answered.has(id), [asked]);
  // Each card's notes, checklist and cover (cardDetails.ts); a search finds a card by them too.
  const detailsRead = useRef(NO_DETAILS);
  // The names of the records on the cards, for as long as something is looked for.
  const recordName = useRecordNames(records, finding(find));
  const cardDetails = useMemo(() => (detailsRead.current = detailsOf(entries, detailsRead.current)), [entries]);
  const found = useMemo(() => findCards(board, find, waits, (id, card) => `${searchText(cardDetails.get(id))} ${recordName(card)}`), [board, find, waits, cardDetails, recordName]);
  const openDetailsNow = useRef<(card: string) => void>(() => {});
  const openQuestions = useMemo(() => board.lanes.reduce((n, l) => n + openIn(asked, l.cards), 0), [board, asked]);
  const counts = useMemo(() => labelCounts(board), [board]);
  const boardWriters = useMemo(() => writersOnBoard(board), [board]);
  const findable = board.cards > FIND_FROM || finding(find);
  const cards = useMemo(() => new Map(board.lanes.flatMap((l) => l.cards.map((c) => [c.id, c] as const))), [board]);
  // Weigh up a choice (Labs): the cards a question can be put to, by lane, and the shortlist it starts from.
  const decideCards = useMemo(() => ({
    cards: boardNow.lanes.flatMap((l) => l.cards.map((c) => ({ id: c.id, text: c.card.text, lane: l.lane.title }))),
    shortlist: boardNow.lanes.find((l) => l.lane.id === "shortlist")?.cards.map((c) => c.id) ?? [],
  }), [boardNow]);
  // One function for every lane, so a change on the board does not draw lanes it did not touch; it reads the board of
  // the commit under way.
  const cardsNow = useRef(cards);
  cardsNow.current = cards;
  const onTheBoard = useCallback((id: string) => cardsNow.current.has(id), []);
  // Card stacks (Labs): Creative's own `labsStacks` setting, followed live. Off, every card stands on its own as before,
  // and stacks made while it was on come back when it is turned on again.
  const [stacksOn, setStacksOn] = useState(() => { try { return stacksLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setStacksOn(stacksLab(s))); } catch { return undefined; } }, []);
  // Sort together (Labs, hands.ts): Creative's own `labsSortTogether` setting, followed live. It shows who is moving which
  // card as it happens, and brings card stacks with it, since gathering cards into groups is what people sort for.
  const [sortOn, setSortOn] = useState(() => { try { return sortTogetherLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setSortOn(sortTogetherLab(s))); } catch { return undefined; } }, []);
  // Find groups (Sort together): the tray of groups the board sees, open from the More menu.
  const [findingGroups, setFindingGroups] = useState(false);
  const stacks = useMemo(() => (stacksOn || sortOn ? stacksOf(asThen, board) : undefined), [stacksOn, sortOn, asThen, board]);
  // Idea maps (Labs; links.ts, LinksLayer.tsx): Creative's own `labsLinks` setting, followed live. Off, no link is drawn,
  // and links made while it was on come back when it is turned on again.
  const [linksOn, setLinksOn] = useState(() => { try { return linksLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setLinksOn(linksLab(s))); } catch { return undefined; } }, []);
  const linkPick = useRef<((id: string) => void) | null>(null);
  // "Tidy as a map" (IdeaMap.tsx): the linked cards laid out left to right over the lanes until it is closed.
  const [mapOpen, setMapOpen] = useState(false);
  const timelineHide = useRef(() => {}), timelineOpen = useRef(() => {});
  const timelineNow = useRef<readonly TimelineRow[]>([]);
  useEffect(() => { if (!linksOn) setMapOpen(false); }, [linksOn]);
  // Session marks (Labs, marks.ts): the header's mark lights a glyph for each card, and this device keeps the count so the
  // list shows the session as full as it was when this person last looked.
  const marksOn = useMarksLab();
  // Invite people (Labs, invite.ts): a button beside the people here, for a shared session only.
  const inviteOn = useInviteLab();
  // Knock first (door.ts): with the lab on I can close my door from the invite sheet; a door someone else closed is
  // honoured either way, so their ask to knock reaches everyone.
  const door = useDoor(live, signalRoom, me.id, inviteOn && !!room && room.scope.kind !== "personal");
  const [inviting, setInviting] = useState(false);
  const doorShut = !!door.mine;
  useEffect(() => { onDoor?.(doorShut); return () => onDoor?.(false); }, [doorShut, onDoor]);
  // Tips while you learn (Labs, SessionTips.tsx): Creative's own `labsTips` setting, and whether this device turned tips off.
  const tipsOn = useTipsLab();
  const tipMemory = useTipMemory();
  const loaded = rs.status !== "loading";
  // Remix (Labs, RemixLine.tsx): the credit under the title and the invitation, and a just-made remix dealing its cards in.
  const remixOn = useRemixLab() && !!remix;
  const [dealing, setDealing] = useState(() => !!remix?.arrived);
  useEffect(() => {
    if (!dealing || !loaded) return;
    const t = setTimeout(() => setDealing(false), 2400);
    return () => clearTimeout(t);
  }, [dealing, loaded]);
  useEffect(() => { if (marksOn && loaded && !rewinding) rememberCards(opening.session, board.cards, Date.now()); }, [marksOn, loaded, rewinding, opening.session, board.cards]);
  const stacksNow = useRef<Stacks>(NO_STACKS);
  stacksNow.current = stacks ?? NO_STACKS;
  // Sort together (Labs): what the hands on the board show of a card, and the stack a card is in.
  const textOfCard = useCallback((id: string) => cardsNow.current.get(id)?.card.text ?? null, []);
  const topOfCard = useCallback((id: string) => stacksNow.current.under.get(id) ?? id, []);
  const ticketsNow = useRef(tickets);
  ticketsNow.current = tickets;
  const parkNow = useRef(false);
  parkNow.current = parkLabOn && !rewinding;
  const callNow = useRef(false);
  // Agree together (Labs, agree.ts): Creative's own `labsAgree` setting, followed live. One card at a time goes on the
  // table, everyone here holds to agree, and whoever runs the session decides it; decided cards keep who agreed.
  const agreeLabOn = useAgreeLab();
  const coinsLabOn = useCoinsLab();
  const agreement = useMemo<Agreement>(() => (agreeLabOn ? agreementOf(asThen) : NO_AGREEMENT), [agreeLabOn, asThen]);
  const agreementNow = useRef(agreement);
  agreementNow.current = agreement;
  const agreeHere = useMemo(() => {
    const people = [me, ...peers.map((p) => ({ id: p.id || p.session || p.name, name: p.name || "Someone" }))];
    const seen = new Set<string>(looking);
    return people.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [me, peers, looking]);
  // Changes each time this person parks a card, so the lot opens to show the ticket.
  const [parkedAt, setParkedAt] = useState(0);
  const stackNames = useMemo(() => (stacks ? stackNamesOf(asThen, stacks) : undefined), [stacks, asThen]);
  const findOpen = findingGroups && sortOn && !!stacks;
  const foundGroups = useMemo<readonly Found[]>(() => (findOpen && stacks ? findGroups(board, stacks, stackNames ?? new Map()) : []), [findOpen, board, stacks, stackNames]);
  // The recap's themes: each stack by its name, with how many cards it holds and their votes.
  const themes = useMemo(() => (stacks ? themesOf(board, stacks, stackNames ?? new Map()) : NO_THEMES), [stacks, stackNames, board]);
  const themesNow = useRef<readonly Theme[]>(NO_THEMES);
  themesNow.current = themes;
  // Which stacks are open, for this person only: opening one shows its cards to you, not to the room.
  const [openStacks, setOpenStacks] = useState<ReadonlySet<string>>(NONE);
  // Sort together: every stack open, so "Open all stacks" turns to "Close all stacks".
  const allStacksOpen = !!stacks && stacks.piles.size > 0 && [...stacks.piles.keys()].every((id) => openStacks.has(id));
  const onStackToggle = useCallback((id: string) => setOpenStacks((was) => {
    const next = new Set(was);
    if (!next.delete(id)) next.add(id);
    return next;
  }), []);
  // The lane can optimistically show my edit, but that view is not what teammates have on their stage.
  const shown = spot !== null && cards.has(spot) ? room?.get(spot) : undefined;
  const shownCard = shown?.value.t === "card" ? shown.value : undefined;
  const shownPending = shown?.pending === true;
  const stageView = useMemo<StageView | null>(
    () => shownCard && spot !== null ? { id: spot, text: shortLinks(shownCard.text), lane: laneOf(shownCard, kind, lanes).title, by: writerOf(shownCard), ...(shownCard.record ? { record: shownCard.record } : {}) } : null,
    [shownCard, spot, kind],
  );
  const stageLeaving = useStageExit(stageView);
  // Full view of the card on screen. It closes itself when the card goes off screen, with one plain line saying why.
  const [full, setFull] = useState(false);
  const stageId = stageView?.id ?? null;
  const fullOpen = full && stageView !== null;
  /** The cards the host goes through from their phone (livePhone.ts): the board from its first lane on, a pile by its top card. */
  const phoneOrder = useMemo(() => (canShow ? board.lanes.flatMap((l) => (stacks ? laneWithStacks(l.cards, stacks, NONE) : l.cards).map((c) => c.id)) : NO_ORDER), [canShow, board, stacks]);
  // A session on this device is one person's: no list of one, and nobody to raise a hand to. "Show people" is still in More.
  const alone = room?.scope.kind === "personal" && peers.length === 0;
  const showPeople = people ?? (!alone && (running || peers.length > 0));
  // The order only matters once a vote could change it; copying needs a card; the people list needs the live layer.
  const sortable = !veiled && (board.votes > 0 || order === "votes");
  const changeOrder = (to: Order) => { setOrder(to); keepOrder(opening.session, to); };
  const canCopy = () => room !== null && (room.status === "live" || room.status === "offline") && room.capabilities.canRead;
  const copyable = board.cards > 0 && canCopy();
  // The keyboard shortcuts are always there to open, so the session always has its More.
  const hasMenu = room !== null;
  // Whoever runs the session sets how it votes: the host while it runs, else anyone who can write on the board.
  const canRun = room !== null && !rs.readOnly && (!running || canShow);
  callNow.current = agreeLabOn && !rewinding && canRun;
  const left = rs.readOnly ? null : votesLeft(board, rules);
  const used = votesUsed(board);
  const spent = daysGate?.hold ?? (left === 0 ? spentText(rules.votes, used) : undefined);
  const onStage = stageId === null ? undefined : cards.get(stageId);
  // Several votes on a card (Labs): only with a vote limit, where a vote spent on one card is one fewer for another.
  const coinsOn = coinsLabOn && rules.votes > 0;
  // Light up: the brightest card sets the scale, and faces take the colour their person has in the header. While the
  // votes are hidden the lights stay off too, since a glow or a face would tell what the counts hide.
  const most = useMemo(() => (lightUp && !veiled ? mostVotes(board.lanes) : undefined), [lightUp, veiled, board]);
  // The same map while nobody's colour changed. Cards only take it while they are lit (their faces wear these colours)
  // or Faces is on (they carry their writer's colour), so with both off, someone coming or going does not draw every
  // card again.
  const huesHeld = useRef<ReadonlyMap<string, number> | null>(null);
  const hues = useMemo(() => (huesHeld.current = sameMapOr(huesHeld.current, huesByName(peers))), [peers]);
  // The host's notes are read from the whole board only while they are open (HostNotesDialog.tsx).
  const hostNotes = useMemo(() => (notesOpen && iHosted && endedState && endedState.endedAt !== null
    ? hostNotesOf({ entries: rs.entries, kind, startedAt: endedState.startedAt, endedAt: endedState.endedAt, host: endedState.host, seen: seenHere, veiled })
    : null), [notesOpen, iHosted, endedState, rs.entries, kind, seenHere, veiled]);
  const dimmable = most !== undefined && board.votes > 0;
  const dimmed = dimmable && dim;
  // Fan out (Labs): a build session's To build cards, sent to Builder to be made one app each.
  const toBuild = useMemo(() => (fanOut ? toBuildOf(board, kind) : []), [fanOut, board, kind]);
  // Build-alongs (Labs, along.ts): Creative's own `labsBuildAlong` setting, followed live. Off, the session has no
  // build-along panel and its entries are left alone.
  const alongLabOn = useAlongLab();
  const [alongSetup, setAlongSetup] = useState(false);
  const closeAlongSetup = useCallback(() => setAlongSetup(false), []);
  const alongRunning = useMemo(() => alongLabOn && rs.entries.some((e) => e.id === ALONG_ID && e.value.t === "along" && !(e.value as Along).done), [alongLabOn, rs.entries]);
  const alongHere = useMemo(() => peers.map((p) => ({ id: p.id, name: p.name, hue: p.hue })), [peers]);
  const alongSuggested = useMemo(() => (alongLabOn && kind === "build" ? (board.lanes.find((l) => l.lane.id === "todo")?.cards ?? []).map((c) => c.card.text.split(/\r?\n/)[0]) : []), [alongLabOn, kind, board]);
  // A board with nothing on it yet, once the room has loaded: it offers a few first cards.
  const fresh = board.cards === 0 && rs.status !== "loading" && rs.room === room;
  // The board has been empty on this screen: its first card brings the recap row in (RecapPanel `arrive`).
  const wasEmpty = useRef(false);
  if (fresh) wasEmpty.current = true;
  // Opening the room and reading its cards are one wait for the person: placeholder lanes, only if it takes a while.
  const loading = !error && rs.status === "loading";
  const slowLoad = useLate(loading, SKELETON_DELAY_MS);

  // A card that changes lane, by this person or anyone else, is marked in its new lane for a moment.
  const seenLanes = useRef<{ kind: Kind; board: Board; lanes: Map<string, string> } | null>(null);
  const movedByMe = useRef<string | null>(null);
  const [landed, setLanded] = useState<{ ids: ReadonlySet<string>; follow: string | null }>({ ids: NONE, follow: null });
  useEffect(() => {
    const before = seenLanes.current;
    if (before?.board === board) return;
    seenLanes.current = { kind, board, lanes: lanesOf(board) };
    // A different kind of session lays the cards out again: that is not anyone moving a card.
    if (!before || before.kind !== kind) return;
    const moved = movedCards(before.lanes, board);
    if (moved.length === 0) return;
    const mine = movedByMe.current !== null && moved.includes(movedByMe.current) ? movedByMe.current : null;
    if (mine) movedByMe.current = null;
    setLanded({ ids: new Set(moved), follow: mine });
  }, [board, kind]);
  useEffect(() => {
    if (landed.ids.size === 0) return;
    const t = setTimeout(() => setLanded({ ids: NONE, follow: null }), LANDED_MS);
    return () => clearTimeout(t);
  }, [landed]);

  // A card someone else adds while the person is here is marked "New" for a few seconds. What the room held when it
  // loaded is not new, and neither is a card this person wrote.
  const ready = rs.status !== "loading" && rs.room === room && room !== null;
  // The starting cards a new session from another app came with go into the first lane, once, as the person's own cards.
  const seeded = useRef(false);
  const templatePlaced = useRef(false);
  useEffect(() => {
    if (templatePlaced.current || !template?.cards.length || !ready || !room || rs.readOnly || (rs.status !== "live" && rs.status !== "offline")) return;
    templatePlaced.current = true;
    const known = new Set([...LANES[opening.kind].map((l) => l.id), ...lanesNow.current.map((l) => l.id)]);
    const placed = template.cards.filter((c) => known.has(c.lane));
    for (const c of placed) add(c.lane, c.text);
    onTemplated?.();
    if (placed.length) setNotice({ tone: "ok", text: startedNotice(template.name, placed.length) });
  });
  useEffect(() => {
    const cards = origin?.cards ?? [], offered = origin?.seeds ?? [];
    if (seeded.current || (!cards.length && !offered.length) || !ready || !room || rs.readOnly || (rs.status !== "live" && rs.status !== "offline")) return;
    seeded.current = true;
    // Pick the talk up again (Labs, talkAgain.ts): a card whose words the session already has is not added again.
    const seeds = unseenSeeds(offered, rs.entries);
    if (!cards.length && !seeds.length) { onSeeded?.(); return; }
    const here = lanesNow.current, [first] = here;
    if (first) for (const text of cards) add(first.id, text);
    // Talk over the differences (Labs, talkOver.ts): each card about a part, in the lane such a card starts in.
    const about = here.find((l) => l.id === aboutLane(opening.kind, here));
    if (about) for (const c of seeds) add(about.id, c.text, c.about);
    onSeeded?.();
    setNotice({ tone: "ok", text: seededNotice(cards.length + seeds.length, origin?.from ?? "another app", [...(cards.length && first ? [first.title] : []), ...(seeds.length && about ? [about.title] : [])]) });
  });
  const seenCards = useRef<Set<string> | null>(null);
  const appCardsSeen = useRef(new Map<string, number>());
  const [arrived, setArrived] = useState<ReadonlySet<string>>(NONE);
  const arrivedTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of arrivedTimers.current) clearTimeout(t); }, []);
  useEffect(() => {
    if (!ready) { seenCards.current = null; return; }
    const before = seenCards.current;
    const ids = cardIdsOf(board);
    if (!before) { seenCards.current = ids; appCardsSeen.current = appCardTimes(board.lanes.flatMap((l) => l.cards)); return; }
    // Every card seen on this screen stays seen: one that comes back (Undo, or a delete that did not go through) is not new.
    // A card Builder's update wrote again (sessionInStep.ts) arrives again.
    const added = [...newCards(before, board, me.id, mineAnonRef.current), ...refreshedAppCards(appCardsSeen.current, board.lanes.flatMap((l) => l.cards))];
    for (const id of ids) before.add(id);
    if (added.length === 0) return;
    setArrived((prev) => new Set([...prev, ...added]));
    // Each batch fades on its own clock: later changes to the board must not keep it marked.
    const t = setTimeout(() => {
      arrivedTimers.current.delete(t);
      setArrived((prev) => {
        const next = new Set(prev);
        for (const id of added) next.delete(id);
        return next.size === 0 ? NONE : next;
      });
    }, ARRIVED_MS);
    arrivedTimers.current.add(t);
  }, [board, ready, me.id]);

  useEffect(() => {
    if (!full || stageId !== null) return;
    setFull(false);
    // When the whole session ends, the ended row and the recap say so: the host did not take the card away.
    if (running) setNotice({ text: OFF_SCREEN_TEXT, tone: "ok" });
  }, [full, stageId, running]);
  useEffect(() => {
    if (notice?.text !== OFF_SCREEN_TEXT) return;
    const t = setTimeout(() => setNotice((n) => (n === notice ? null : n)), OFF_SCREEN_MS);
    return () => clearTimeout(t);
  }, [notice]);
  // F opens or closes Full view from anywhere on the session screen: never while typing, with a modifier held, or
  // while another dialog or a menu has the keyboard.
  const hasStage = stageId !== null;
  useEffect(() => {
    if (!hasStage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== KEYS.full || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"]:not(.creative-focus), [role="alertdialog"]')) return;
      e.preventDefault();
      setFull((f) => !f);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hasStage]);

  // Cards being edited here, by id (see CardActions.kept).
  const edits = useRef(new Map<string, CardDraft>());
  // Those whose words differ from the card's are kept by the app too (SessionProps.unsaved), so they outlive this screen.
  const ownUnsaved = useRef(new Map<string, CardDraft>()), keptEdits = unsaved ?? ownUnsaved.current;
  const keepUnsaved = useCallback((id: string, d: CardDraft | null) => {
    const at = unsentKey(opening.session, id);
    if (d && d.text !== d.base.text) keptEdits.set(at, keptEdit(d)); else keptEdits.delete(at);
  }, [keptEdits, opening.session]);
  // The edits left unfinished here on an earlier visit, by card.
  const leftHere = useCallback((): [string, CardDraft][] => {
    const here = unsentKey(opening.session, "");
    return [...keptEdits].flatMap(([at, d]): [string, CardDraft][] => (at.startsWith(here) ? [[at.slice(here.length), d]] : []));
  }, [keptEdits, opening.session]);
  // Cards kept in the lane shown while they are edited, though someone moved them to a lane not shown: id to the lane
  // they are kept in. Closing such an edit draws the board again, so the card goes to its lane.
  const held = useRef(new Map<string, string>());
  const [, letGo] = useState(0);
  // Such a card whose edit was just closed: the keyboard stays in the lane shown rather than waiting for the card's.
  const letGone = useRef(new Set<string>());
  // A change that could not reach the room says so and that it can simply be done again; the board already shows
  // what is really there. `again`, where doing it once more is safe, is offered in the line itself.
  const failed = useCallback((what: string, of?: string, again?: () => void) => (e: unknown) => (steadyOnRef.current && of !== undefined && e instanceof CollabConflictError && clashQuiet.current.has(of) ? undefined : setNotice({
    text: `${what}: ${explain(e)}${e instanceof CollabError && e.collabCode === "collab_offline" && !again ? " Try again." : ""}`, tone: "error", what, of, ...(again && mayPass(e) ? { again } : {}),
  })), []);
  // The same change made again to the same card (for a vote, either way) puts away the line about its earlier failure.
  const retried = useCallback((of: string, ...what: string[]) => setNotice((n) => (n?.of === of && n.what !== undefined && what.includes(n.what) ? null : n)), []);
  // A deleted card can be put back for a few seconds, votes and all.
  const { offer: undoOffer, offerUndo, undo, drop: dropUndo, hold: holdUndo } = useUndo<Item>(room);
  // Keeping the session in step (Trail, Labs; sessionInStep.ts): what Builder just told this session, offered back as one step.
  useEffect(() => (room ? onSessionTold((t) => {
    if (t.session === opening.session && rawRoom(t.room as object) === rawRoom(room)) offerUndo(room, { text: t.said, items: [], restore: t.undo });
  }) : undefined), [room, opening.session, offerUndo]);
  // Once this person takes up Builder's card in a way older versions cannot see (a task, a sticker, a link), those leave it alone too.
  const letGoOf = useRef(0);
  useEffect(() => {
    const w = room && !rs.readOnly ? letCardGo(rs.entries, me.id) : null;
    if (!w || w.ifSeq === letGoOf.current) return;
    // Tried once for each time the outline was written: a refused write would else be tried again and again.
    letGoOf.current = w.ifSeq;
    room?.batch([{ op: "set", ...w }]).catch(() => { /* someone wrote it first: looked at again then */ });
  }, [room, rs.entries, rs.readOnly, me.id]);
  const renameNow = useRef(rename);
  renameNow.current = rename;
  const renameTo = useMemo(() => rename && ((title: string, base: string) => track(rename(title, base)).then((done) => {
    // Taken back in the same notice as a card. The new title is on the screen already, and is not read out again.
    if (room) offerUndo(room, { text: RENAMED, items: [], failed: RENAME_UNDO_FAILED, restore: async () => {
      if (!renameNow.current) return false;
      screen.current?.querySelector<HTMLElement>(".title-button")?.focus();
      try { await renameNow.current(base, title); return true; }
      catch (e) { if (!(e instanceof CollabConflictError)) throw e; setNotice({ text: RENAME_PASSED, tone: "ok" }); return false; }
    } });
    return done;
  })), [rename, track, room, offerUndo]);
  const renameFailed = useCallback((e: unknown) => failed("The title was not changed")(e), [failed]);
  // `failure`, when given, is the plain line for a call that threw or was refused for no named reason; the call's
  // settlement is returned so a button can show it is busy until then.
  const host = useCallback((p: Promise<{ ok: true } | { ok: false; reason: string }> | undefined, failure?: string) => {
    const shown = (text: string) => setNotice({ text, tone: "error" });
    return p?.then((r) => {
      if (r.ok) return;
      const said = liveRefusalText(r.reason);
      shown(failure && said === liveRefusalText("") ? failure : said);
    }, failure ? () => shown(failure) : undefined);
  }, []);

  // Build an app together (Labs; BuildTogether.tsx): in a build session its stage starts cards about a part, as Trail's sketch does.
  const togetherOn = useTogetherLab() && kind === "build";
  const togetherHere = useRef(togetherOn);
  togetherHere.current = togetherOn;
  const ctxRef = useRef({ room, entries: rs.entries, me, spot, canShow, live, session: opening.session, left, used, rules, kind, coins: coinsOn, hold: daysGate?.hold });
  ctxRef.current = { room, entries: rs.entries, me, spot, canShow, live, session: opening.session, left, used, rules, kind, coins: coinsOn, hold: daysGate?.hold };
  const copyRequest = useRef(0);
  useLayoutEffect(() => {
    // A room can lose and regain access without being replaced. An old copy must stay retired.
    const off = room?.subscribe("status", ({ status }) => {
      if (status === "access-removed" || status === "closed") copyRequest.current++;
    });
    return () => { off?.(); copyRequest.current++; };
  }, [room]);

  // Card words written offline that the room only queued: if someone else's change or a delete reaches the portal first,
  // the room reports a conflict after reconnecting, and the words come back as a draft to copy instead of vanishing.
  const heldEdits = useRef(new Map<string, string>());
  /** Cards deleted here whose delete may still meet a teammate's change of the card, with what hung on each (votes, answers, notes), which stays with it then. */
  const heldDeletes = useRef(new Map<string, { hung: { id: string; value: Item }[]; offered?: () => boolean }>());
  /** Deletes cards, each only as this person saw it: what somebody wrote on one meanwhile is not lost with it. `gone`: all that goes, the
   *  cards among it. `offered`: whether an Undo that is about this one card alone still shows. */
  const deleteCards = useCallback((r: Room<Item>, ids: readonly string[], gone: readonly { id: string; value: Item }[], offered?: () => boolean): Promise<void> => {
    const going = new Set(ids);
    for (const id of ids) heldDeletes.current.set(id, { hung: gone.filter((e) => !going.has(e.id) && hangsOn(e.value, id)), ...(offered ? { offered } : {}) });
    return track(r.batch([...ids.map((id) => ({ op: "del" as const, id, seen: true as const })), ...gone.filter((e) => !going.has(e.id)).map((e) => ({ op: "del" as const, id: e.id }))]))
      // Another person deleting the same card in the same moment is what this one wanted too. One that stays was told of as the conflict came in.
      .catch((e: unknown) => { if (!(e instanceof CollabConflictError) || (going.has(e.current?.id) && e.current.value !== undefined)) throw e; });
  }, [track]);
  /** The edit whose Undo was offered last: nothing is left to take back once the portal refused that edit. */
  const editOffer = useRef<{ id: string; offered: () => boolean } | null>(null);
  const patchCard = useCallback((c: CardView, change: Partial<Pick<Card, "lane" | "text" | "label">>, failure: string, again?: () => void) => {
    const r = ctxRef.current.room;
    if (!r) return Promise.resolve(false);
    heldEdits.current.delete(c.id);
    return track(r.patch(c.id, change, storedCard(c.card))).then(() => {
      if (change.text !== undefined && ctxRef.current.room === r && r.get(c.id)?.pending) heldEdits.current.set(c.id, change.text);
      // Not for a card with no name: who changes its words is most likely who wrote it.
      if (ctxRef.current.room === r && !isAnonCard(c.card)) sessionDid(change.lane !== undefined ? "moved cards" : "edited cards");
      retried(c.id, failure); return true;
    }, (e: unknown) => { failed(failure, c.id, again)(e); return false; }).finally(() => {
      // An unchanged merge receipt clears pending without emitting a card change.
      if (ctxRef.current.room === r && ctxRef.current.spot === c.id) repaintSpotlight(n => n + 1);
    });
  }, [failed, retried, track]);

  // A vote pressed with V is read out once the board shows it: the card keeps focus, so its button's label is not.
  const sayVote = useRef<{ id: string; mine: boolean } | null>(null);
  const [said, setSaid] = useState("");
  // A new look is said once, then swept across the board from the tile that was pressed, or from More for everyone else.
  // Turning the lab on or off is this screen's own setting, so the board just takes the look, with nothing said.
  const lookFrom = useRef<Origin | null>(null);
  const [lookOpen, setLookOpen] = useState(false);
  const sayLook = useCallback((text: string) => { setSaid(""); setTimeout(() => setSaid(text), 0); }, []);
  const lookOrigin = useCallback((): Origin | null => {
    const picked = lookFrom.current;
    lookFrom.current = null;
    if (picked) return picked;
    const r = screen.current?.querySelector('.bar button[aria-label="More"]')?.getBoundingClientRect();
    return r && r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  }, []);
  const { shown: lookShown, shift: lookShift, settle: settleLook } = useSessionLook({
    want: lookWant, by: lookEntry?.by ?? null, ready: ready && looksOn, me: me.id, say: sayLook, origin: lookOrigin,
  });
  useEffect(() => {
    const w = sayVote.current;
    if (!w) return;
    const c = cards.get(w.id);
    if (!c) { sayVote.current = null; return; }
    if (c.mine === w.mine) return;
    sayVote.current = null;
    // While the votes are hidden the board has no counts to say.
    setSaid(`${c.mine ? "Voted for" : "Took back your vote for"} ${oneLine(c.card.text, 40)}, ${veiled ? "votes hidden" : voteCount(c.votes)}`);
  }, [cards]);

  // Fan out (Labs): Builder gets the To build cards as lines; once it has them, they move to Building (when this person can
  // change the board). Builder not installed, or the person cancelling the chooser, leaves the board as it was and says why.
  const fanOutToBuilder = async () => {
    const sending = toBuild;
    if (sending.length === 0) return;
    setSaid("");
    let r: { ok: boolean; status?: string } | null = null;
    try { r = await mini.intents.send({ intent: FAN_OUT_INTENT, data: handOffOf(sending, opening.title) }); } catch { r = null; }
    if (!r?.ok) {
      if (r?.status !== "cancelled") setNotice({ text: r?.status === "none" ? "Builder isn't installed, so the cards stayed in To build." : "Builder didn't take the cards, so they stayed in To build.", tone: "error" });
      return;
    }
    const writable = ctxRef.current.room !== null && !ctxRef.current.room.readOnly;
    const moving = writable ? sending.map((l) => cards.get(l.id)).filter((c): c is CardView => c !== undefined && c.card.lane !== BUILDING) : [];
    const moved = moving.length > 0 && (await Promise.all(moving.map((c) => patchCard(c, { lane: BUILDING }, MOVE_FAILED)))).every(Boolean);
    setSaid(sentText(sending.length, moved));
  };

  /** A card the keyboard goes with once its lane is on screen: one just moved, if nothing else has taken the keyboard, or
   *  one moved back by Undo (`sure`), which takes it from wherever the notice left it. */
  const followFocus = useRef<{ id: string; sure?: boolean } | null>(null);
  /** The labels being stepped through on one card, while their Undo is offered: the label it had before the first. */
  const labelRun = useRef<{ id: string; from: Label | null; to: Label | null; offered: () => boolean } | null>(null);
  // Undo together (Labs; history.ts): Ctrl+Z takes back your own last step without wiping anyone else's later change,
  // the Changes panel lists what everyone did while you were here, and a removed card can be put back by anyone.
  const [undoTogether, setUndoTogether] = useState(() => { try { return undoTogetherLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setUndoTogether(undoTogetherLab(s))); } catch { return undefined; } }, []);
  const [historyOpen, setHistoryOpen] = useState(false);
  const undoLaneTitle = useCallback((lane: string) => laneOptions.find((o) => o.value === lane)?.label ?? lane, [laneOptions]);
  // The same rules as the board's own (`unparked`), for one card: Changes tells no more than the board shows, also of a card that is gone.
  const boView = bo.view, boPlan = bo.b, boJoins = bo.joins;
  const cardAway = useCallback((id: string, card: Card) => {
    const one: { id: string; value: Item }[] = [{ id, value: card }], open = roundLive ? withoutDown(one, downOf(one, round, me.id, roomNow(), mineAnon)) : one;
    return withoutOtherTables([...calm.filter(open)], cardTables(open, boPlan, boJoins), boView).length === 0;
  }, [roundLive, round, me.id, mineAnon, calm.filter, boPlan, boJoins, boView]);
  const cardUnread = useCallback((_id: string, card: Card) => roundLive && round !== null && isFaceDown(card, round, ""), [roundLive, round]);
  const history = useHistory({
    room, on: undoTogether, me, entries: rs.entries, quiet: roundLive, away: cardAway, unread: cardUnread, laneTitle: undoLaneTitle,
    onSay: (text) => { setSaid(""); setTimeout(() => setSaid(text), 0); }, onUndone: dropUndo,
  });
  const laneTitles = useRef(laneOptions);
  laneTitles.current = laneOptions;
  // A vote pressed with none left says why near the cards, and once to a screen reader; the line goes quiet again.
  const [nudge, setNudge] = useState(0);
  useEffect(() => {
    if (!nudge) return;
    const t = setTimeout(() => setNudge(0), RECAP_SAID_MS);
    return () => clearTimeout(t);
  }, [nudge]);
  // Several cards at once (picked.ts, PickedBar.tsx): the ones selected here, and those of them on the board as it is shown.
  const [picks, setPicks] = useState<Picks>(NO_PICKS);
  const pickedNow = useRef<readonly CardView[]>([]);
  const lanesOnScreen = useRef<() => readonly LaneView[]>(() => []);
  /** One change made to several cards, said and taken back as one step. A card someone has changed in the same way since stays. */
  const changeMany = useCallback(<K extends "lane" | "label">(going: readonly CardView[], field: K, to: Card[K], words: { done: string; undone: string; failure: string; undoFailure: string }, outOf: readonly { id: string; value: Item }[] = [],
    placed?: { put: Record<string, number>; was: Record<string, number | null>; first?: CardView }, from?: CardView) => {
    const r = ctxRef.current.room, first = placed?.first ?? from ?? pickedNow.current[0];
    if (!r || r.readOnly || !first || (going.length === 0 && !placed)) return;
    labelRun.current = null;
    setSaid("");
    const offered = offerUndo(r, {
      text: words.done, items: [], said: true,
      restore: async () => {
        let stayed = 0;
        const stays = new Set<string>();
        const back = going.flatMap((c) => {
          const now = r.get(c.id)?.value;
          if (now?.t !== "card" || (now[field] ?? null) !== (to ?? null)) { stayed++; stays.add(c.id); return []; }
          return [patchCard({ ...c, card: now }, { [field]: c.card[field] ?? null }, words.undoFailure)];
        });
        // The places they had, of those still where this step put them.
        if (placed) {
          const now = placesOf(r.arrangement());
          const places = Object.entries(placed.was).filter(([id]) => !stays.has(id) && r.get(id) !== undefined && now.get(id) === placed.put[id]);
          if (places.length > 0) back.push(r.arrange(Object.fromEntries(places.map(([id, v]) => [placeKey(id), v]))).then(() => true));
          else if (going.length === 0) setNotice({ text: PLACE_PASSED, tone: "ok" });
        }
        if (stayed > 0) setNotice({ text: pickedStay(stayed), tone: "ok" });
        if (back.length === 0) return false;
        followFocus.current = { id: first.id, sure: true };
        setSaid("");
        const ok = (await Promise.all(back)).includes(true);
        const loose = outOf.filter((e) => r.get(e.id) === undefined);
        if (loose.length > 0) await r.batch(loose.map((e) => ({ op: "set" as const, id: e.id, value: e.value })));
        if (ok) setSaid(words.undone);
        return ok;
      },
    });
    setNotice((n) => (n?.tone === "ok" || n?.what === words.failure ? null : n));
    const places = placed && Object.keys(placed.put).length > 0 ? [track(r.arrange(Object.fromEntries(Object.entries(placed.put).map(([id, v]) => [placeKey(id), v]))))
      .then(() => true, (e: unknown) => { failed(words.failure)(e); return false; })] : [];
    void Promise.all([...places, ...going.map((c) => patchCard(c, { [field]: to }, words.failure))]).then((ok) => {
      if (ok.includes(true)) setSaid(words.done); else if (offered()) dropUndo();
    });
    if (outOf.length > 0) track(r.batch(outOf.map((e) => ({ op: "del" as const, id: e.id })))).catch(failed(STACK_FAILED));
  }, [offerUndo, dropUndo, patchCard, track, failed]);
  /** Whether cards can be put in order by hand now: not while they go by votes or only some of them show. */
  const canSort = room !== null && !rs.readOnly && room.capabilities?.canArrange === true && !byVotes && !found;
  const sortNow = useRef(false);
  sortNow.current = canSort;
  const votesOrder = useRef(false);
  votesOrder.current = byVotes;
  /** The steps of one card up or down its lane while their Undo is offered: the places as they were before the first. */
  const sortRun = useRef<{ id: string; was: Record<string, number | null>; put: number; offered: () => boolean } | null>(null);
  // A lane's cards as they are put in order: one under a stack's top card (Card stacks, Labs) goes with that card.
  const sortedIn = useCallback((id: string) => {
    const lane = lastBoard.current?.lanes.find((l) => l.cards.some((c) => c.id === id));
    return lane && { title: lane.lane.title, cards: lane.cards.filter((c) => !stacksNow.current.under.has(c.id)) };
  }, []);
  /** Puts a card after another one of its lane, or first (null), for everyone. */
  const putAfter = useCallback((id: string, after: string | null) => {
    const r = ctxRef.current.room, lane = sortedIn(id);
    if (!r || r.readOnly || !sortNow.current || !lane) return;
    const others = lane.cards.filter((c) => c.id !== id), at = after === null ? 0 : others.findIndex((c) => c.id === after) + 1;
    if (others.length === lane.cards.length || (after !== null && at === 0)) return;
    const put = placeAt(others, id, at), mine = put[id], had = lastPlaces.current;
    if (mine === undefined) return;
    const last = sortRun.current?.id === id && sortRun.current.put === had.get(id) && sortRun.current.offered() ? sortRun.current.was : {};
    const was: Record<string, number | null> = { ...Object.fromEntries(Object.keys(put).map((k) => [k, had.get(k) ?? null])), ...last };
    const keyed = (of: Record<string, number | null>) => Object.fromEntries(Object.entries(of).map(([k, v]) => [placeKey(k), v]));
    setSaid("");
    const offered = offerUndo(r, {
      text: `Card moved in ${lane.title}`, items: [], said: true, failed: UNDO_FAILED,
      restore: async () => {
        if (r.get(id) === undefined || placesOf(r.arrangement()).get(id) !== mine) { setNotice({ text: PLACE_PASSED, tone: "ok" }); return false; }
        setSaid("");
        await r.arrange(keyed(was));
        followFocus.current = { id, sure: true };
        setSaid(`Put back in its place in ${lane.title}`);
        return true;
      },
    });
    sortRun.current = { id, was, put: mine, offered };
    setNotice((n) => (n?.tone === "ok" || (n?.what === MOVE_FAILED && n.of === id) ? null : n));
    // The places of cards that have left the board go too.
    const gone = Object.fromEntries([...had.keys()].filter((k) => r.get(k) === undefined).slice(0, 20).map((k) => [k, null]));
    track(r.arrange(keyed({ ...gone, ...put }))).then(() => setSaid(`Moved to ${at + 1} of ${lane.cards.length} in ${lane.title}`),
      (e: unknown) => { if (offered()) dropUndo(); failed(MOVE_FAILED, id)(e); });
  }, [offerUndo, dropUndo, track, failed, sortedIn]);
  /** Puts cards, dragged from any lane, into one after a card of it, or first (null), in the order they have on the board. */
  const putIn = useCallback((cards: readonly CardView[], lane: string, after: string | null) => {
    const r = ctxRef.current.room, to = lastBoard.current?.lanes.find((l) => l.lane.id === lane), [only] = cards;
    if (!r || r.readOnly || !sortNow.current || !to || !only) return;
    // Card stacks (Labs): a stack goes with its top card, and a card dragged without its top card leaves the stack.
    const st = stacksNow.current;
    const all = new Map([...cards, ...cards.flatMap((c) => (st.piles.get(c.id) ?? []).flatMap((id) => cardsNow.current.get(id) ?? []))].map((c) => [c.id, c] as const));
    const outOf = cards.flatMap((c) => { const top = st.under.get(c.id), row = top !== undefined && !all.has(top) ? r.get(stackId(c.id)) : undefined; return row ? [{ id: row.id, value: row.value }] : []; });
    const inLane = to.cards.filter((c) => !st.under.has(c.id)), found = after === null ? -1 : inLane.findIndex((c) => c.id === after);
    if (after !== null && found < 0) return;
    const others = inLane.filter((c) => !all.has(c.id)), index = inLane.slice(0, found + 1).filter((c) => !all.has(c.id)).length;
    const put = placesAt(others, cards.map((c) => c.id), index), had = lastPlaces.current;
    const moving = [...all.values()].filter((c) => c.card.lane !== lane), n = cards.length;
    // Let go where they already are.
    if (moving.length === 0 && [...others.slice(0, index), ...cards, ...others.slice(index)].every((c, i) => c.id === inLane[i]?.id)) return;
    if (n === 1) movedByMe.current = only.id;
    const what = n === 1 ? "Card" : cardsText(n);
    changeMany(moving, "lane", lane, {
      done: moving.length === 0 ? `${what} moved in ${to.lane.title}` : `${what} moved to ${to.lane.title}`, undone: `${what} moved back`, failure: MOVE_FAILED, undoFailure: UNDO_FAILED,
    }, outOf, { put, was: Object.fromEntries(Object.keys(put).map((id) => [id, had.get(id) ?? null])), first: only });
  }, [changeMany]);
  const onSort = useCallback((id: string, after: string | null) => {
    const several = draggingRef.current?.all ? pickedNow.current : [], lane = several.find((c) => c.id === id)?.card;
    setDragging(null);
    if (lane) putIn(several, laneOf(lane, ctxRef.current.kind, lanesNow.current).id, after); else putAfter(id, after);
  }, [putAfter, putIn]);
  // Kudos (Labs, Kudos.tsx): Creative's own `labsKudos` setting; on, the header has the kudos chip and a card can thank its writer.
  const kudosOn = useKudosSwitch();
  const kudosOpen = useRef<KudosOpener | null>(null);
  const actNow = useRef<CardActions | null>(null);
  // Keep the room calm (Labs): a lane the host has locked meanwhile takes and gives no card, by Try again either.
  const locksNow = useRef(laneLocks);
  locksNow.current = laneLocks;
  /** Try again on a card: `run` with the card as it is now, while `still` says that the change is not there yet. */
  const onceMore = useCallback((id: string, still: (now: CardView) => boolean, run: (act: CardActions, now: CardView) => void) => () => {
    const now = cardsNow.current.get(id), doing = actNow.current;
    setNotice(now ? null : { text: CARD_GONE, tone: "ok" });
    if (!now || !doing || ctxRef.current.room?.readOnly) return;
    // The button goes with the line: the keyboard goes to the card it was about.
    followFocus.current = { id, sure: true };
    if (still(now)) run(doing, now);
  }, []);
  const act = useMemo<CardActions>(() => ({
    canKudos(c) { const by = c.card.by; return kudosOpen.current !== null && !!by && by.id !== ctxRef.current.me.id; },
    kudos(c) { const by = c.card.by; if (by) kudosOpen.current?.({ card: c.id, text: c.card.text, to: by }); },
    vote(c, say) {
      const { room: r, entries, me: self, left: before, used: given, rules: now, hold } = ctxRef.current;
      if (!r) return;
      if (!c.mine && hold) {
        setSaid("");
        setTimeout(() => setSaid(hold), 0);
        return;
      }
      if (!c.mine && before === 0) {
        setNudge((n) => n + 1);
        setSaid("");
        setTimeout(() => setSaid(spentText(now.votes, given)), 0);
        return;
      }
      // Counted at once, so two quick presses cannot spend more votes than there are before the board catches up.
      if (!c.mine && before !== null) ctxRef.current.left = before - 1;
      sayVote.current = say ? { id: c.id, mine: c.mine } : null;
      const voted = () => retried(c.id, VOTE_FAILED, UNVOTE_FAILED);
      const again = onceMore(c.id, (now) => mineOn(now) === mineOn(c), (a, now) => a.vote(now));
      // Several votes on a card (Labs): pressing the vote takes one back at a time, keeping when the first was given.
      const n = mineOn(c);
      if (ctxRef.current.coins && n > 1) {
        const mine = entries.find((e) => e.id === voteId(c.id, self.id) && e.value.t === "vote");
        const at = mine?.value.t === "vote" ? mine.value.at : Date.now();
        if (before !== null) ctxRef.current.left = before + 1;
        sayVote.current = null;
        const short = oneLine(c.card.text, 40);
        setSaid("");
        track(r.update(voteId(c.id, self.id), n - 1 > 1 ? { t: "vote", card: c.id, by: self, at, n: n - 1 } : { t: "vote", card: c.id, by: self, at }))
          .then(() => { voted(); setSaid(coinsSaid(n - 1, short)); }, failed(UNVOTE_FAILED, c.id, again));
        return;
      }
      if (!c.mine) { track(r.update(voteId(c.id, self.id), { t: "vote", card: c.id, by: self, at: Date.now() })).then(voted, failed(VOTE_FAILED, c.id, again)); return; }
      // Every vote of mine for the card, in case another client stored one under a different id.
      const mine = entries.filter((e) => e.value.t === "vote" && e.value.card === c.id && e.value.by.id === self.id);
      track(r.batch(mine.map((e) => ({ op: "del" as const, id: e.id })))).then(voted, failed(UNVOTE_FAILED, c.id, again));
    },
    addVote(c) {
      const { room: r, entries, me: self, left: before, used: given, rules: now, hold } = ctxRef.current;
      if (!r || r.readOnly || !c.mine) return;
      if (hold) { setSaid(""); setTimeout(() => setSaid(hold), 0); return; }
      if (before === 0) {
        setNudge((k) => k + 1);
        setSaid("");
        setTimeout(() => setSaid(spentText(now.votes, given)), 0);
        return;
      }
      if (!canAddVote(c, now, before)) return;
      const n = mineOn(c) + 1;
      if (before !== null) ctxRef.current.left = before - 1;
      const mine = entries.find((e) => e.id === voteId(c.id, self.id) && e.value.t === "vote");
      const at = mine?.value.t === "vote" ? mine.value.at : Date.now();
      const short = oneLine(c.card.text, 40);
      setSaid("");
      track(r.update(voteId(c.id, self.id), { t: "vote", card: c.id, by: self, at, n }))
        .then(() => { retried(c.id, VOTE_FAILED, UNVOTE_FAILED); setSaid(coinsSaid(n, short)); },
          failed(VOTE_FAILED, c.id, onceMore(c.id, (now) => mineOn(now) === n - 1, (a, now) => a.addVote(now))));
    },
    label(c, label) {
      if ((c.card.label ?? null) === label) return;
      const short = oneLine(c.card.text, 40);
      setSaid("");
      const r = ctxRef.current.room;
      // Labels stepped through on one card (L pressed again) are one step to take back: to the label before the first.
      const last = labelRun.current, had = c.card.label ?? null;
      const run = last?.id === c.id && last.to === had && last.offered() ? last : null;
      const from = run ? run.from : had;
      labelRun.current = null;
      let offered: (() => boolean) | null = null;
      if (from === label) dropUndo();
      else if (r && !r.readOnly) {
        offered = offerUndo(r, {
          text: label ? `Labelled as ${LABEL_TEXT[label]}` : "Label taken off", items: [], said: true,
          restore: async () => {
            const now = r.get(c.id)?.value;
            if (now?.t !== "card" || (now.label ?? null) !== label) { setNotice({ text: LABEL_PASSED, tone: "ok" }); return false; }
            followFocus.current = { id: c.id, sure: true };
            setSaid("");
            const ok = await patchCard({ ...c, card: now }, { label: from }, LABEL_UNDO_FAILED);
            if (ok) setSaid(from ? `Labelled ${short} as ${LABEL_TEXT[from]} again` : `Took the label off ${short} again`);
            return ok;
          },
        });
        labelRun.current = { id: c.id, from, to: label, offered };
        setNotice((n) => (n?.tone === "ok" || (n?.what === LABEL_FAILED && n.of === c.id) ? null : n));
      }
      void patchCard(c, { label }, LABEL_FAILED, onceMore(c.id, (now) => (now.card.label ?? null) === had, (a, now) => a.label(now, label))).then((ok) => {
        if (ok) setSaid(label ? `Labelled ${short} as ${LABEL_TEXT[label]}` : `Took the label off ${short}`);
        else if (offered?.()) dropUndo();
      });
    },
    react(c, kind) {
      const { room: r, entries, me: self } = ctxRef.current;
      if (!r || r.readOnly) return;
      const short = oneLine(c.card.text, 40);
      // Every one of mine of this kind on the card, in case another client stored one under a different id.
      const has = (e: (typeof entries)[number]) => e.value.t === "react" && e.value.card === c.id && e.value.kind === kind && e.value.by.id === self.id;
      const mine = entries.filter(has);
      setSaid("");
      const again = onceMore(c.id, () => ctxRef.current.entries.some(has) === mine.length > 0, (a, now) => a.react(now, kind));
      if (mine.length === 0) {
        track(r.update(reactId(c.id, self.id, kind), { t: "react", card: c.id, kind, by: self, at: Date.now() }))
          .then(() => { retried(c.id, REACT_FAILED); setSaid(`Reacted ${REACTION_NAME[kind]} to ${short}`); }, failed(REACT_FAILED, c.id, again));
        return;
      }
      track(r.batch(mine.map((e) => ({ op: "del" as const, id: e.id }))))
        .then(() => { retried(c.id, REACT_FAILED); setSaid(`Took back your ${REACTION_NAME[kind]} on ${short}`); }, failed(REACT_FAILED, c.id, again));
    },
    sticker(c, kind, how) {
      const { room: r, entries, me: self } = ctxRef.current;
      if (!r || r.readOnly) return;
      const short = oneLine(c.card.text, 40);
      const id = stickerId(c.id, self.id, kind);
      const there = entries.some((e) => e.id === id);
      setSaid("");
      if (how === "off" || (how === "toggle" && there)) {
        if (!there) return;
        track(r.batch([{ op: "del", id }])).then(() => { retried(c.id, PEEL_FAILED); setSaid(peelText(kind, short)); }, failed(PEEL_FAILED, c.id));
        return;
      }
      // Pressed onto a spot, it goes (or moves) there; from the menu, it takes its own place on the card.
      const value = newSticker(c.id, kind, self, Date.now(), how === "toggle" ? undefined : how);
      track(r.update(id, value)).then(() => { retried(c.id, STICKER_FAILED); setSaid(putText(kind, short)); }, failed(STICKER_FAILED, c.id));
    },
    move(c, lane) {
      if (lane === c.card.lane) return;
      movedByMe.current = c.id;
      // Dropped or picked from the menu, the move is said once in the status line.
      const to = laneTitles.current.find((o) => o.value === lane)?.label;
      setSaid("");
      const r = ctxRef.current.room;
      // Card stacks (Labs): a stack goes with its top card; a card moved out of a stack leaves it.
      const st = stacksNow.current;
      const pile = (st.piles.get(c.id) ?? []).flatMap((id) => cardsNow.current.get(id) ?? []);
      const stackRow = r && !r.readOnly && st.under.has(c.id) ? r.get(stackId(c.id)) : undefined;
      // Undo puts each card back in the lane it came from, and back in its stack. A card someone has moved on since stays there.
      const offered = r && !r.readOnly && to ? offerUndo(r, {
        text: `Card moved to ${to}`, items: [], said: true,
        restore: async () => {
          const back = (v: CardView) => {
            const now = r.get(v.id)?.value;
            return now?.t === "card" && now.lane === lane ? patchCard({ ...v, card: now }, { lane: storedCard(v.card).lane }, UNDO_FAILED) : null;
          };
          const first = back(c);
          if (!first) { setNotice({ text: MOVE_PASSED, tone: "ok" }); return false; }
          movedByMe.current = c.id;
          followFocus.current = { id: c.id, sure: true };
          setSaid("");
          const done = await Promise.all([first, ...pile.map(back)]);
          if (stackRow && r.get(stackRow.id) === undefined) await r.batch([{ op: "set" as const, id: stackRow.id, value: stackRow.value }]);
          if (done[0]) setSaid(`Moved back to ${laneTitles.current.find((o) => o.value === laneOf(c.card, ctxRef.current.kind, lanesNow.current).id)?.label ?? "its lane"}.`);
          return done[0] === true;
        },
      }) : null;
      if (offered) setNotice((n) => (n?.tone === "ok" || (n?.what === MOVE_FAILED && n.of === c.id) ? null : n));
      void patchCard(c, { lane }, MOVE_FAILED, pile.length > 0 ? undefined : onceMore(c.id, (now) => storedCard(now.card).lane === storedCard(c.card).lane && [lane, now.card.lane].every((l) => locksNow.current.get(l)?.free !== false), (a, now) => a.move(now, lane))).then((ok) => {
        if (ok && to) setSaid(`Moved to ${to}.`);
        else if (!ok && offered?.()) dropUndo();
      });
      for (const v of pile) void patchCard(v, { lane }, MOVE_FAILED);
      if (stackRow) track(r?.batch([{ op: "del" as const, id: stackRow.id }]) ?? Promise.resolve()).catch(failed(STACK_FAILED, c.id));
    },
    step(c, by) {
      if (!sortNow.current) { if (votesOrder.current) setNotice({ text: BY_VOTES_SAID, tone: "ok" }); return; }
      const lane = sortedIn(c.id), cards = lane?.cards ?? [], i = cards.findIndex((o) => o.id === c.id);
      if (!lane || i < 0) return;
      if (!cards[i + by]) { setSaid(""); setTimeout(() => setSaid(by < 0 ? `Already first in ${lane.title}` : `Already last in ${lane.title}`), 0); return; }
      followFocus.current = { id: c.id, sure: true };
      putAfter(c.id, (by < 0 ? cards[i - 2] : cards[i + 1])?.id ?? null);
    },
    rewrite(c, text) {
      const r = ctxRef.current.room, was = c.card.text;
      return patchCard(c, { text }, EDIT_FAILED).then((ok) => {
        if (ok && r && !r.readOnly && ctxRef.current.room === r) {
          const offered = offerUndo(r, {
            text: "Card changed", items: [], said: true,
            restore: async () => {
              const now = r.get(c.id)?.value;
              if (now?.t !== "card" || now.text !== text) { setNotice({ text: EDIT_PASSED, tone: "ok" }); return false; }
              followFocus.current = { id: c.id, sure: true };
              setSaid("");
              const back = await patchCard({ ...c, card: now }, { text: was }, EDIT_UNDO_FAILED);
              if (back) setSaid(`Put back ${oneLine(was, 40)}`);
              return back;
            },
          });
          editOffer.current = { id: c.id, offered };
          setNotice((n) => (n?.tone === "ok" ? null : n));
        }
        // One polite line for everyone using a screen reader; the card shows the tick.
        if (ok && saveWord.current !== "saving" && saveWord.current !== "saved") setSaid(`Saved ${oneLine(text, 40)}`);
        return ok;
      });
    },
    copy: (c) => copyCardNow.current(c),
    pick(c, range) { setPicks((p) => (range ? pickRange(p, c.id, lanesOnScreen.current()) : togglePick(p, c.id))); },
    pickLane(c) { setPicks((p) => pickLane(p, c.id, lanesOnScreen.current())); },
    pickNext(c, to) { setPicks((p) => pickNext(p, c.id, to, lanesOnScreen.current())); },
    picking: () => pickedNow.current.length > 0,
    going: (c) => (pickedNow.current.some((p) => p.id === c.id) ? pickedNow.current : [c]),
    copyMany: () => copyPickedNow.current(),
    moveMany(lane, only) {
      const r = ctxRef.current.room, to = laneTitles.current.find((o) => o.value === lane)?.label;
      const moving = (only ?? pickedNow.current).filter((c) => laneOf(c.card, ctxRef.current.kind, lanesNow.current).id !== lane);
      if (!r || !to || moving.length === 0) return;
      // Card stacks (Labs): a stack goes with its top card, and a card moved without its top card leaves the stack.
      const st = stacksNow.current;
      const going = new Map([...moving, ...moving.flatMap((c) => (only ? [] : st.piles.get(c.id) ?? []).flatMap((id) => cardsNow.current.get(id) ?? []))].map((c) => [c.id, c] as const));
      const outOf = moving.flatMap((c) => { const top = st.under.get(c.id), row = top !== undefined && !going.has(top) ? r.get(stackId(c.id)) : undefined; return row ? [{ id: row.id, value: row.value }] : []; });
      changeMany([...going.values()].filter((c) => c.card.lane !== lane), "lane", lane, {
        done: `${cardsText(moving.length)} moved to ${to}`, undone: `${cardsText(moving.length)} moved back`, failure: MOVE_FAILED, undoFailure: UNDO_FAILED,
      }, outOf, undefined, only?.[0]);
    },
    labelMany(label) {
      const going = pickedNow.current.filter((c) => (c.card.label ?? null) !== label);
      const of = cardsText(going.length);
      changeMany(going, "label", label, {
        done: label ? `${of} labelled as ${LABEL_TEXT[label]}` : `Label taken off ${of}`, undone: `Labels put back on ${of}`, failure: LABEL_FAILED, undoFailure: LABEL_UNDO_FAILED,
      });
    },
    voteMany() {
      const { room: r, entries, me: self, left: before, hold } = ctxRef.current, chosen = pickedNow.current, first = chosen[0];
      if (!r || r.readOnly || !first) return;
      const without = chosen.filter((c) => !c.mine), giving = without.length > 0, going = giving ? without : chosen;
      // Sessions over days: voting is not open yet, for several cards as for one.
      if (giving && hold) { setSaid(""); setNotice({ text: hold, tone: "ok" }); return; }
      if (giving && before !== null && before < without.length) {
        setSaid("");
        setNotice({ text: tooFewVotes(before, without.length), tone: "ok" });
        return;
      }
      const ids = new Set(going.map((c) => c.id)), at = Date.now();
      const given = going.map((c) => ({ id: voteId(c.id, self.id), value: { t: "vote" as const, card: c.id, by: self, at } }));
      const mine = () => (ctxRef.current.room === r ? ctxRef.current.entries : entries).filter((e) => e.value.t === "vote" && ids.has(e.value.card) && e.value.by.id === self.id);
      const had = mine().map((e) => ({ id: e.id, value: e.value })), givenThen = votesGiven(entries);
      if (before !== null) ctxRef.current.left = before + (giving ? -without.length : chosen.reduce((n, c) => n + mineOn(c), 0));
      setSaid("");
      const of = cardsText(going.length), failure = giving ? VOTES_FAILED : UNVOTES_FAILED;
      const offered = offerUndo(r, {
        text: giving ? `Voted for ${of}` : `Votes taken back from ${of}`, items: [], said: true, failed: giving ? UNVOTES_FAILED : VOTES_FAILED,
        restore: async () => {
          // Only what is still as this step left it: a card deleted, or voted on again, since is left alone.
          const off = giving ? [] : had.filter((e) => r.get(e.id) === undefined && e.value.t === "vote" && r.get(e.value.card) !== undefined);
          const fit = votesThatFit(off, r.entries(), givenThen, ctxRef.current.rules.votes);
          const ops = giving ? mine().map((e) => ({ op: "del" as const, id: e.id })) : fit.map((e) => ({ op: "set" as const, id: e.id, value: e.value }));
          if (fit.length < off.length) setNotice({ text: VOTES_SPENT, tone: "ok" });
          if (ops.length === 0) return false;
          setSaid("");
          await r.batch(ops);
          followFocus.current = { id: first.id, sure: true };
          if (fit.length === off.length) setSaid(giving ? `Votes taken back from ${of}` : `Voted for ${of} again`);
          return true;
        },
      });
      setNotice((n) => (n?.tone === "ok" || n?.what === failure ? null : n));
      track(r.batch(giving ? given.map((e) => ({ op: "set" as const, ...e })) : had.map((e) => ({ op: "del" as const, id: e.id }))))
        .then(() => setSaid(giving ? `Voted for ${of}` : `Votes taken back from ${of}`), (e: unknown) => { if (offered()) dropUndo(); failed(failure)(e); });
    },
    removeMany() {
      const { room: r, entries, spot: sp, canShow: cs, live: lv } = ctxRef.current, picked = pickedNow.current, first = picked[0];
      if (!r || r.readOnly || !first) return;
      if (cs && picked.some((c) => c.id === sp)) host(lv?.spotlight(null));
      const ids = new Set(picked.flatMap((c) => removalOf(entries, c.id).map((o) => o.id)));
      const gone = entries.filter((e) => ids.has(e.id)).map((e) => ({ id: e.id, value: e.value })), givenThen = votesGiven(entries);
      const offered = offerUndo(r, {
        text: `${cardsText(picked.length)} deleted`, items: [], failed: PUT_BACK_FAILED,
        restore: async () => {
          const off = gone.filter((e) => r.get(e.id) === undefined), missing = votesThatFit(off, r.entries(), givenThen, ctxRef.current.rules.votes);
          if (missing.length === 0) return false;
          if (off.some((e) => e.value.t === "vote" && e.value.by.id === ctxRef.current.me.id && !missing.includes(e))) setNotice({ text: VOTES_SPENT, tone: "ok" });
          setSaid("");
          await r.batch(missing.map((e) => ({ op: "set" as const, id: e.id, value: e.value })));
          followFocus.current = { id: first.id, sure: true };
          setSaid(`${cardsText(picked.length)} put back`);
          return true;
        },
      });
      setPicks(NO_PICKS);
      setNotice((n) => (n?.tone === "ok" || n?.what === DELETE_FAILED ? null : n));
      deleteCards(r, picked.map((c) => c.id), gone).catch((e: unknown) => {
        // The others are gone, and their Undo stays.
        if (e instanceof CollabConflictError) { setNotice({ tone: "error", text: DELETE_PASSED }); return; }
        if (offered()) dropUndo();
        failed(DELETE_FAILED)(e);
      });
    },
    app(c) { void handoffNow.current.makeApp(c); },
    send(c) { void handoffNow.current.sendCard(c); },
    stack(c, onto) {
      const { room: r, me: self } = ctxRef.current;
      if (!r || r.readOnly) return;
      const st = stacksNow.current;
      const topId = st.under.get(onto.id) ?? onto.id;
      if (topId === c.id || st.under.get(c.id) === topId) return;
      const top = cardsNow.current.get(topId) ?? onto;
      // The card goes under the stack's top card, and so does any stack it was on top of: one level, never a chain.
      const going = [c.id, ...(st.piles.get(c.id) ?? [])];
      const at = Date.now();
      setSaid("");
      track(r.batch(going.map((id) => ({ op: "set" as const, id: stackId(id), value: { t: "stack" as const, card: id, onto: topId, by: self, at } }))))
        .then(() => { retried(c.id, STACK_FAILED); setSaid(stackedText(c.card.text, top.card.text)); }, failed(STACK_FAILED, c.id));
      // Into a stack in another lane: the cards move there too, the way "Move to" moves one.
      if (top.card.lane !== c.card.lane) {
        for (const id of going) {
          const v = cardsNow.current.get(id);
          if (v && v.card.lane !== top.card.lane) void patchCard(v, { lane: top.card.lane }, MOVE_FAILED);
        }
      }
    },
    unstack(c) {
      const r = ctxRef.current.room;
      if (!r || r.readOnly) return;
      setSaid("");
      track(r.batch([{ op: "del" as const, id: stackId(c.id) }]))
        .then(() => { retried(c.id, STACK_FAILED); setSaid(unstackedText(c.card.text)); }, failed(STACK_FAILED, c.id));
    },
    spread(top) {
      const r = ctxRef.current.room;
      const pile = stacksNow.current.piles.get(top.id) ?? [];
      if (!r || r.readOnly || pile.length === 0) return;
      setSaid("");
      track(r.batch(pile.map((id) => ({ op: "del" as const, id: stackId(id) }))))
        .then(() => { retried(top.id, STACK_FAILED); setSaid(spreadText(pile.length)); }, failed(STACK_FAILED, top.id));
    },
    nameStack(top, name) {
      const { room: r, entries, me: self } = ctxRef.current;
      if (!r || r.readOnly) return;
      const clean = name?.replace(/\s+/g, " ").trim().slice(0, STACK_NAME_MAX) ?? "";
      setSaid("");
      if (clean === "") {
        // Every name kept for this card, in case another client stored one under a different id.
        const ids = entries.filter((e) => e.value.t === "stackname" && e.value.card === top.id).map((e) => ({ op: "del" as const, id: e.id }));
        if (ids.length === 0) return;
        track(r.batch(ids)).then(() => { retried(top.id, STACK_FAILED); setSaid(unnamedText); }, failed(STACK_FAILED, top.id));
        return;
      }
      track(r.update(stackNameId(top.id), { t: "stackname", card: top.id, name: clean, by: self, at: Date.now() }))
        .then(() => { retried(top.id, STACK_FAILED); setSaid(namedText(clean)); }, failed(STACK_FAILED, top.id));
    },
    task: (c) => cardTaskNow.current?.act(c.id) ?? null,
    details: (c) => openDetailsNow.current(c.id),
    remove(c) {
      const { room: r, entries, spot: sp, canShow: cs, live: lv } = ctxRef.current;
      if (!r) return;
      if (sp === c.id && cs) host(lv?.spotlight(null));
      const ops = removalOf(entries, c.id);
      const ids = new Set(ops.map((o) => o.id));
      const gone = entries.filter((e) => ids.has(e.id)).map((e) => ({ id: e.id, value: e.value }));
      gone.sort((a, b) => (a.id === c.id ? -1 : b.id === c.id ? 1 : 0));
      const givenThen = votesGiven(entries);
      const offered = !r.readOnly && gone[0]?.id === c.id ? offerUndo(r, { text: "Card deleted", items: gone, fits: (back) => {
        const fit = votesThatFit(back, r.entries(), givenThen, ctxRef.current.rules.votes);
        if (back.some((e) => e.value.t === "vote" && e.value.by.id === ctxRef.current.me.id && !fit.includes(e))) setNotice({ text: VOTES_SPENT, tone: "ok" });
        return fit;
      } }) : null;
      // Deleting a card again after its delete did not go through puts that line away, so the Undo of this one shows.
      if (offered) setNotice((n) => (n?.tone === "ok" || (n?.what === DELETE_FAILED && n.of === c.id) ? null : n));
      deleteCards(r, [c.id], gone, offered ?? undefined).catch((e: unknown) => {
        if (offered?.()) dropUndo();
        if (e instanceof CollabConflictError) setNotice({ tone: "error", text: DELETE_PASSED }); else failed(DELETE_FAILED, c.id)(e);
      });
    },
    canPark: () => parkNow.current,
    canCall: () => callNow.current,
    dated: () => timelineNow.current.length > 0,
    call(c) {
      const { room: r, me: self } = ctxRef.current;
      if (!r || r.readOnly || !callNow.current) return;
      setSaid("");
      const was = agreementNow.current.call?.id;
      // A new card on the table starts with nobody agreeing: agreements to the one before it go.
      const clear = was && was !== c.id ? agreementNow.current.agreed.map((p) => ({ op: "del" as const, id: agreeId(was, p.id) })) : [];
      track(r.batch([...clear, { op: "set" as const, id: CALL_ID, value: { t: "call" as const, card: c.id, by: self, at: Date.now() } }]))
        .then(() => { retried(c.id, CALL_FAILED); setSaid(`On the table: ${oneLine(c.card.text, 60)}. Everyone here can hold to agree.`); }, failed(CALL_FAILED, c.id));
    },
    park(c) {
      const { room: r, me: self, spot: sp, canShow: cs, live: lv } = ctxRef.current;
      if (!r || r.readOnly || !parkNow.current) return;
      if (sp === c.id && cs) host(lv?.spotlight(null));
      // A stack is parked whole, its top card first, so its tickets sit together and it stacks again once all are back.
      const going = [c.id, ...(stacksNow.current.piles.get(c.id) ?? [])];
      const n = ticketsNow.current.length + going.length;
      const at = Date.now();
      setSaid("");
      track(r.batch(going.map((id, i) => ({ op: "set" as const, id: parkId(id), value: { t: "park" as const, card: id, by: self, at: at + i } }))))
        .then(() => { retried(c.id, PARK_FAILED); setParkedAt(Date.now()); setSaid(parkSaid(c.card.text, n)); }, failed(PARK_FAILED, c.id));
    },
    // Once the card's menu has closed: a list opened while it still stands is taken for a part of it, and closes with it.
    ...(linksOn ? { connect(c: CardView) { setTimeout(() => linkPick.current?.(c.id), 0); } } : {}),
    show(id) { host(ctxRef.current.live?.spotlight(id)); },
    look(id) {
      // Names off: which card someone is looking at would say who just wrote it, so it is not shared at all.
      if (namesOffIn(ctxRef.current.entries)) return;
      // The live session deduplicates focus and clears it on stop; an idle gesture does not publish.
      ctxRef.current.live?.lookAt(id);
    },
    kept(id) {
      const open = edits.current.get(id);
      if (open) return open;
      const left = ctxRef.current.room?.readOnly ? undefined : keptEdits.get(unsentKey(opening.session, id));
      if (!left || left.aside) return null;
      const again = { ...left, back: true };
      edits.current.set(id, again);
      return again;
    },
    only(what) { setFind((f) => ({ ...f, ...what })); },
    aside(id) {
      const left = keptEdits.get(unsentKey(opening.session, id));
      return left?.aside ? left : null;
    },
    sign(c) {
      const { room: r, me: self } = ctxRef.current;
      if (!r || r.readOnly || c.card.by || !c.card.anon) return;
      setSaid("");
      track(r.patch(c.id, signPatch(self, Date.now()), storedCard(c.card)))
        .then(() => { retried(c.id, SIGN_FAILED); setSaid(`Your name is on ${oneLine(c.card.text, 40)}`); }, failed(SIGN_FAILED, c.id));
    },
    keep(id, d) {
      keepUnsaved(id, d);
      if (d?.aside) setSaid(CHANGE_KEPT);
      else if (d) { edits.current.set(id, d); return; }
      edits.current.delete(id);
      if (held.current.has(id)) { letGone.current.add(id); letGo((n) => n + 1); }
    },
  }), [failed, retried, onceMore, host, patchCard, changeMany, putAfter, sortedIn, track, deleteCards, offerUndo, dropUndo, keepUnsaved, keptEdits, opening.session, linksOn]);
  // The host's "Hide from everyone" joins a card's menu only while the host has the tools (Keep the room calm).
  actNow.current = act;
  const cardAct = useMemo<CardActions>(() => (calm.hide ? { ...act, hide: calm.hide } : act), [act, calm.hide]);

  // Find groups: the group in view is shown to the room in this person's colour (PeerGathers.tsx).
  const lookFound = useCallback((g: Found | null) => { if (!rs.readOnly) shareGather(live, g); }, [live, rs.readOnly]);
  // Find groups: every group in one write, the names with them, and one Undo that puts each card back as it was.
  const groupFound = useCallback((groups: readonly Found[]) => {
    const { room: r, me: self } = ctxRef.current;
    if (!r || r.readOnly || groups.length === 0) return;
    const st = stacksNow.current;
    const at = Date.now();
    const writes = groups.flatMap((g) => groupWrites(g, st, self, at));
    if (writes.length === 0) return;
    const before = writes.map((w) => ({ id: w.id, value: r.get(w.id)?.value }));
    const text = groupedText(groups);
    setSaid("");
    track(r.batch(writes.map((w) => ({ op: "set" as const, id: w.id, value: w.value }))))
      .then(() => {
        retried(groups[0]?.top ?? "", STACK_FAILED);
        setSaid(text);
        offerUndo(r, {
          text, items: [],
          restore: async () => {
            // Only what this step wrote and nobody has changed since: another stack or name someone gave a card stays.
            const now = (id: string) => r.get(id)?.value;
            const ours = before.filter(({ id }) => { const v = now(id); return (v?.t === "stack" || v?.t === "stackname") && v.at === at && v.by.id === self.id; });
            if (before.some((b) => !ours.includes(b) && now(b.id) !== undefined)) setNotice({ text: GROUPS_PASSED, tone: "ok" });
            if (ours.length === 0) return false;
            await r.batch(ours.map((b) => (b.value === undefined ? { op: "del" as const, id: b.id } : { op: "set" as const, id: b.id, value: b.value })));
            return true;
          },
        });
      }, failed(STACK_FAILED, groups[0]?.top));
  }, [failed, retried, track, offerUndo]);

  // Dragging a card to another lane: the drop goes through act.move, as the menu's "Move to" does. Escape puts it back.
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const draggingRef = useRef<Dragging | null>(null);
  draggingRef.current = dragging;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const onDrag = useCallback((c: CardView | null) => {
    const going = c ? act.going(c) : [];
    setDragging(c ? { id: c.id, from: c.card.lane, ...(going.length > 1 ? { all: new Set(going.map((g) => g.id)) } : {}) } : null);
  }, [act]);
  const onDrop = useCallback((lane: string, after?: string | null) => {
    const d = draggingRef.current;
    setDragging(null);
    const c = d ? cardsRef.current.get(d.id) : undefined;
    if (!c || !dropsOn(d, lane, ctxRef.current.room?.readOnly ?? true)) return;
    landOn({ lane });
    // One of several selected cards: they all go.
    const going = act.going(c);
    if (after !== undefined && sortNow.current) putIn(going, lane, after); else if (going.length > 1) act.moveMany(lane); else act.move(c, lane);
  }, [act, putIn]);
  // Card stacks (Labs): a card dropped on the middle of another goes into a stack with it.
  const onStackDrop = useCallback((onto: CardView) => {
    const d = draggingRef.current;
    setDragging(null);
    const c = d ? cardsRef.current.get(d.id) : undefined;
    if (c && c.id !== onto.id) { landOn({ onto: onto.id }); act.stack(c, onto); }
  }, [act]);
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { draggingRef.current = null; setDragging(null); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [dragging]);
  // A card that leaves the board, or a board that turns read-only, ends the drag.
  useEffect(() => { if (dragging && (rs.readOnly || !cards.has(dragging.id))) setDragging(null); }, [dragging, cards, rs.readOnly]);
  // Where the dragged card would stand in each lane, for the drop line.
  const dropAt = useMemo(() => {
    const c = dragging ? cards.get(dragging.id) : undefined;
    // A card in a closed stack is not shown, so it does not count for where the line goes (Card stacks).
    const shownIn = (l: LaneView) => (found ? l.cards.filter((o) => found.has(o.id)) : stacks && stacks.under.size > 0 ? laneWithStacks(l.cards, stacks, openStacks) : l.cards);
    return c ? new Map(board.lanes.map((l) => [l.lane.id, dropIndex(shownIn(l), c, order === "votes")] as const)) : null;
  }, [dragging, cards, board, order, stacks, openStacks, found]);

  // Keep failed adds apart from both the next draft and ordinary notices. The room can
  // regain access, or be replaced in place, before an earlier write settles.
  const addEpoch = useRef(0);
  const [drafts, setDrafts] = useState<{ id: string; text: string; reason: string }[]>([]);
  useLayoutEffect(() => {
    const retire = () => { addEpoch.current++; setDrafts([]); edits.current.clear(); heldEdits.current.clear(); heldDeletes.current.clear(); };
    // The room says these edits can no longer be saved: the app lets go of them too. Only leaving the session keeps them.
    const forget = () => { for (const [id] of leftHere()) keepUnsaved(id, null); retire(); };
    const held = heldEdits.current;
    const off = [
      room?.subscribe("change", () => {
        // Words the portal took as written are settled; anything else waits for the conflict report.
        for (const [id, text] of held) {
          const e = room.get(id);
          if (e && !e.pending && e.value.t === "card" && e.value.text === text) held.delete(id);
        }
      }),
      room?.subscribe("conflict", ({ id, mine, theirs }) => {
        // A lane changed while offline: nothing else says that it did not count.
        const lane = mine && laneOvertaken(mine, theirs.value);
        if (lane) setNotice({ tone: "error", text: lane });
        // A card deleted here that somebody changed first: it stays, with the votes and all that went along with the delete.
        const deleted = heldDeletes.current.get(id);
        if (deleted !== undefined && mine === undefined) {
          heldDeletes.current.delete(id);
          if (theirs.value !== undefined) {
            if (deleted.offered?.()) dropUndo();
            setNotice({ tone: "error", text: DELETE_PASSED });
            // Once the rest of the same delete has been answered.
            setTimeout(() => {
              const missing = deleted.hung.filter((e) => room.get(e.id) === undefined);
              if (missing.length > 0 && !room.readOnly) room.batch(missing.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 }))).catch(() => { /* somebody put one there first */ });
            }, 0);
          }
          return;
        }
        const text = held.get(id);
        if (text === undefined) return;
        held.delete(id);
        if (mine?.t !== "card" || text.trim() === "") return;
        const now = theirs.value;
        if (now?.t === "card" && now.text === text) return;
        if (editOffer.current?.id === id && editOffer.current.offered()) dropUndo();
        setDrafts((previous) => [...previous.filter((d) => d.id !== `offline-${id}`),
          { id: `offline-${id}`, text, reason: now === undefined ? EDIT_GONE_OFFLINE : EDIT_OVERTAKEN }]);
      }),
      room?.subscribe("replaced", forget),
      room?.subscribe("access", ({ readOnly }) => { if (readOnly) forget(); }),
      room?.subscribe("status", ({ status }) => { if (status === "access-removed") forget(); else if (status === "closed") retire(); }),
    ];
    return () => { for (const remove of off) remove?.(); retire(); };
  }, [room, opening.session, me.id]);

  // Where cards came from (cardSource.ts), and the way back there.
  const sources = useCardSources({
    kv: () => { try { return mini.kv; } catch { return undefined; } }, scope: room?.scope.key ?? null, shared: room !== null && room.scope.kind !== "personal", person: me.id,
    shell: { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]) },
    failed: (text) => setNotice({ tone: "error", text }),
  });
  const sourcesNow = useRef(sources);
  sourcesNow.current = sources;
  // Cards added in the same moment (a pasted list) keep the order they were given in: each is written a little later.
  const lastAdd = useRef(0);
  // `quiet`: one of a list, whose notice says it. `media`: a picture, link or file card (Labs, media.ts). Gives the card as written, and whether it got to the board.
  const add = useCallback((lane: string, said: string, about?: CardAbout, quiet = false, media?: CardMediaValue, from?: CardSource, given?: CardRecord): { id: string; card: Card; done: Promise<boolean> } | undefined => {
    const { room: r, me: self, session } = ctxRef.current;
    if (!r) return undefined;
    const epoch = addEpoch.current, scope = r.scope.key, id = crypto.randomUUID();
    // A card about a part keeps it only while a lab that offers it is on (the chip that offered it is gone otherwise): Trail's,
    // or in a build session Build an app together's, whose stage points at parts too.
    const keep = about && (() => { try { return trailLab(mini.settings) || (togetherHere.current && togetherLab(mini.settings)); } catch { return false; } })();
    const at = Math.max(roomNow(), lastAdd.current + 1);
    lastAdd.current = at;
    // Words that are only the link to a record of this workspace are that record.
    const linked = given || media || from || r.scope.kind === "personal" || r.scope.sharedFrom || !sharedHere() ? null : pastedRecord(said, r.scope.workspaceId);
    const text = linked?.text ?? said, record = given ?? linked?.record;
    // Where it came from goes on the card, or is kept on this device (SourceChip.tsx).
    const source = from && sourcesNow.current.keep(id, from);
    // Names off (Labs): the card goes in with no name, and only this device remembers it is this person's.
    const off = namesOffIn(ctxRef.current.entries);
    const card: Card = off ? { ...anonCard(text, lane, at, keep ? { about } : undefined), ...(media ? { media } : {}), ...(source ? { source } : {}), ...(record ? { record } : {}) } : { t: "card", text, lane, by: self, at, ...(keep ? { about } : {}), ...(media ? { media } : {}), ...(source ? { source } : {}), ...(record ? { record } : {}) };
    if (off) rememberAnon(id);
    // Nor does the team's What changed list hear of it: that line would have this person's name and the card's own minute.
    // The field empties and keeps the focus, so nothing else tells a screen reader that the card is on the board.
    const done = track(r.update(id, card)).then(() => { if (!off && ctxRef.current.room === r) sessionDid("added cards"); if (!quiet && addEpoch.current === epoch && ctxRef.current.room === r) setSaid(`Added ${oneLine(text, 40)}`); return true; }, (e: unknown) => {
      if (addEpoch.current !== epoch || ctxRef.current.room !== r || ctxRef.current.session !== session ||
        ctxRef.current.me.id !== self.id || r.readOnly || !r.capabilities.canRead ||
        (r.status !== "live" && r.status !== "offline") || mini.collab.scope().key !== scope) return false;
      if ((e instanceof MiniApiError && [403, 404, 410].includes(e.status)) ||
        r.unsent?.().some(w => w.id === id && (w.code === "room_changed" || w.code === "room_replaced"))) {
        setNotice({ tone: "error", text: "The card could not be confirmed. Check your access to this session." });
        return false;
      }
      const reason = e instanceof CollabError && e.collabCode === "collab_too_large"
        ? "This card was too large to add. Copy the draft before dismissing it."
        : "Could not confirm this card was added. Check the board before adding it again.";
      setDrafts(previous => [...previous, { id, text, reason }]);
      return false;
    });
    return { id, card, done };
  }, [track, rememberAnon]);
  // A card written while another is being looked for always shows: if it does not match, the search lets go.
  // While a round is written face down, or the day's cards wait, nothing is told of them.
  const sameHere = useRef<(text: string, lane: string) => { id: string; lane: string } | null>(() => null);
  sameHere.current = (text, lane) => (roundLive || daysGate?.veil === true ? null : sameIdea(board, text, lane, kind === "brainstorm"));
  const showSame = useRef<(id: string) => void>(() => {});
  const addHere = useCallback((lane: string, text: string, about?: CardAbout, from?: CardSource) => {
    setFind((f) => (finding(f) && !cardMatches({ text, by: ctxRef.current.me }, f) ? NO_FIND : f));
    const { room: r } = ctxRef.current, same = r && !r.readOnly ? sameHere.current(text, lane) : null, made = add(lane, text, about, false, undefined, from);
    if (!r || !made || !same) return;
    // The same words are on the board: said, never stopped (sameIdea.ts).
    const offered = offerUndo(r, {
      text: sameIdeaText(text, same.lane), items: [], failed: LIST_UNDO_FAILED, open: { label: SHOW_SAME, word: "Show it", run: () => showSame.current(same.id) },
      restore: async () => {
        const { ops, kept } = untouched(r, [made], ctxRef.current.me.id);
        if (ops.length > 0) { await r.batch(ops); setSaid("The card was taken off the board"); }
        else if (kept > 0) setNotice({ text: listKept(kept), tone: "ok" });
        return ops.length > 0;
      },
    });
    void made.done.then((ok) => { if (!ok && offered()) dropUndo(); });
  }, [add, offerUndo, dropUndo]);
  // A pasted list is one step to take back. A card of it that was changed since, or that someone else voted on or answered, stays.
  // `says`: the notice of cards that came from another app (cardsSent.ts). Gives the ids of the new cards.
  const addList = useCallback((lane: string, list: readonly (string | NewCard)[], about: CardAbout | undefined, undone: () => void, says?: string): string[] => {
    const r = ctxRef.current.room;
    if (!r) return [];
    const texts = list.map((c) => (typeof c === "string" ? { text: c, source: undefined, media: undefined, record: undefined } : c));
    setFind((f) => (finding(f) && !texts.every(({ text }) => cardMatches({ text, by: ctxRef.current.me }, f)) ? NO_FIND : f));
    setSaid("");
    const made = texts.flatMap(({ text, source, media, record }) => add(lane, text, about, true, media, source, record) ?? []);
    if (made.length === 0) return [];
    const offered = r.readOnly ? null : offerUndo(r, {
      text: says ?? `${cardsText(made.length)} added`, items: [], failed: LIST_UNDO_FAILED,
      restore: async () => {
        const { ops, kept } = untouched(r, made, ctxRef.current.me.id);
        if (ops.length > 0) await r.batch(ops);
        if (kept > 0) setNotice({ text: listKept(kept), tone: "ok" });
        else { setSaid(made.length === 1 ? "The card was taken off the board" : "The cards were taken off the board"); undone(); }
        return ops.length > 0;
      },
    });
    if (offered) setNotice((n) => (n?.tone === "ok" ? null : n));
    void Promise.all(made.map((m) => m.done)).then((ok) => { if (!ok.includes(true) && offered?.()) dropUndo(); });
    return made.map((m) => m.id);
  }, [add, offerUndo, dropUndo]);
  // A card deleted by someone else while it was being edited here, or since it was left unfinished: what was written is kept
  // to copy, as a failed add is.
  useEffect(() => {
    if (!ready || rs.room !== room) return;
    for (const [id, d] of new Map([...(rs.readOnly ? [] : leftHere()), ...edits.current])) {
      if (cards.has(id)) continue;
      edits.current.delete(id);
      keepUnsaved(id, null);
      const text = d.text.trim();
      if (text !== "" && text !== d.base.text) setDrafts((previous) => [...previous, { id: `edit-${id}`, text, reason: EDIT_GONE }]);
    }
  }, [cards, ready, rs.room, room]);
  // A card of this person's that somebody else deleted (mineGone.ts). One being edited has its own line, with the words that were written.
  useMineGone(ready ? room : null, rs.entries, me.id, (id, card) => !edits.current.has(id) && !card.last && wroteIt(id, card, me.id, mineAnonRef.current), (gone, who) => {
    const texts = gone.flatMap(([card]) => (card?.value.t === "card" ? [card.value.text] : [])), r = room;
    if (!r) return;
    const offer = { label: texts.length === 1 ? "Put it back" : "Put them back", run: () => {
      setNotice(null);
      track(putBackGone(r, gone)).then((did) => { if (did) setSaid(`${cardsText(texts.length)} put back`); }, (e: unknown) => setNotice({ tone: "error", text: `${PUT_BACK_FAILED}: ${explain(e)}` }));
    } };
    setNotice((n) => (n?.tone === "error" ? n : { text: goneText(texts, who), tone: "ok", offer, of: gone[0]?.[0]?.id ?? "" }));
  });
  // Put back meanwhile, by whoever deleted it: nothing is left to say.
  useEffect(() => { setNotice((n) => (n?.offer && n.of !== undefined && cards.has(n.of) ? null : n)); }, [cards]);
  // Cards of another project, put here in one step (Labs, carry.ts, bring.ts): offered back in one step too.
  const offerBack = useCallback((r: Room<Item>, { made, at, forget }: Omit<Carried, "id">): (() => boolean) => {
    const words = cardsText(made.length);
    return offerUndo(r, {
      text: made.length > 0 ? `${words} added` : "Session started", items: [], failed: made.length > 0 ? LIST_UNDO_FAILED : "The session was not taken off the list",
      restore: async () => {
        const { ops, kept } = untouched(r, made, ctxRef.current.me.id), going = new Set(ops.map((o) => o.id));
        // The voting rules that came with it are part of what was added; rules someone set since are not.
        const more = r.entries().some((e) => !going.has(e.id) && !(e.value.t === "rules" && e.value.at === at));
        if (ops.length > 0) await r.batch(ops);
        if (forget && !more && (await forget())) return true;
        if (kept > 0) setNotice({ text: listKept(kept), tone: "ok" });
        else if (forget) setNotice({ text: CARRIED_STAYS, tone: "ok" });
        else setSaid(`${words} taken off`);
        return ops.length > 0;
      },
    });
  }, [offerUndo]);
  // Taken here from another project (Labs, carry.ts): the cards are in the room already, so this only offers them back.
  const carriedIn = useRef<string>();
  useEffect(() => {
    if (!carried || carriedIn.current === carried.id || !ready || !room || rs.room !== room) return;
    carriedIn.current = carried.id;
    offerBack(room, carried);
    onCarried?.();
  }, [carried, ready, room, rs.room, offerBack, onCarried]);
  // Answers on a card (answers.ts): given down to the cards and lanes, and read by the recap.
  const answers = useAnswers({
    room, entries, all: rs.entries, ready, kind, me, readonly: rs.readOnly, unsent, keyOf: (card) => unsentKey(opening.session, `a:${card}`),
    track, failed, offerUndo, dropUndo, said: setSaid, lost: (id, text, reason) => setDrafts((previous) => [...previous, { id, text, reason }]),
    focus: (card) => lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"]`)?.focus(),
  });
  // Each card's notes, checklist and cover (cardDetails.ts): given down to the cards and their window, and read by the recap.
  const laneHolding = (card: string) => board.lanes.find((l) => l.cards.some((c) => c.id === card))?.lane;
  const details = useCardDetails({
    room, details: cardDetails, entries, ready: ready && rs.room === room, me, readonly: rs.readOnly || rewinding, namesOff, unsent, keyOf: (card) => unsentKey(opening.session, `${NOTES_LEFT}${card}`),
    locked: (card) => { const lane = laneHolding(card), lock = lane && locksNow.current.get(lane.id); return !!lock && !lock.free; },
    track, failed: (text) => setNotice({ tone: "error", text }), lost: (id, text, reason) => setDrafts((previous) => [...previous.filter((d) => d.id !== id), { id, text, reason }]),
  });
  openDetailsNow.current = details.open;
  const detailOf = (card: string) => cardDetails.get(card);
  // Sizing the work (sizes.ts): the round everyone chooses in, and each card's size, which goes wherever its details go.
  const [sizeSetup, setSizeSetup] = useState(false);
  const sizing = useSizes({
    room, ready: ready && rs.room === room, me, readonly: rs.readOnly || rewinding, entries, all: rs.entries, here: agreeHere,
    locked: (card) => { const lane = laneHolding(card), lock = lane && locksNow.current.get(lane.id); return !!lock && !lock.free; },
    track, failed: (text) => setNotice({ tone: "error", text }), said: setSaid,
  });
  const cardSizes = sizing.cards.sizes, sizeTotal = useMemo(() => totalOf(board.lanes.flatMap((l) => l.cards), cardSizes)?.text ?? "", [board, cardSizes]);
  const detailLinesOf = useCallback((card: string) => [sizeLine(cardSizes.get(card)), ...detailLines(cardDetails.get(card))].filter(Boolean), [cardDetails, cardSizes]);
  /** A card's size, notes and checklist, for a task, a note or another app. */
  const detailWords = (card: string) => [sizeLine(cardSizes.get(card)), detailText(detailOf(card))].filter(Boolean).join("\n\n");
  // The tasks cards became (cardTasks.ts): given down to the cards, and the dialog that makes one.
  const cardTasks = useCardTasks({
    room, entries: rs.entries, ready: ready && rs.room === room, back: { session: opening.session, title: opening.title, kind }, me, readonly: rs.readOnly,
    details: detailWords, said: setSaid, tell: (text) => setNotice({ tone: "ok", text }), failed: (text) => setNotice({ tone: "error", text }),
    focus: (card) => lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"]`)?.focus(),
  });
  const cardTaskNow = useRef<CardTasks | null>(null);
  cardTaskNow.current = cardTasks.value;
  // The events on the Schedule that the session or a card led to (plans.ts).
  const plans = usePlans({ room, entries: rs.entries, ready: ready && rs.room === room, session: opening.session, me, readonly: rs.readOnly, failed: (text) => setNotice({ tone: "error", text }) });
  // What came of them (taskOutcome.ts), for the recap and its copies.
  const outcomes = useMemo(() => outcomesOf(cardTasks.value.shown), [cardTasks.value]);
  // Asks to look (askLook.ts): given down to the cards, and the dialog that asks someone.
  const looks = useLooks({
    room, entries, all: rs.entries, ready: ready && rs.room === room, me, readonly: rs.readOnly, session: { id: opening.session, title: opening.title }, unsent, keyOf: (look) => unsentKey(opening.session, `k:${look}`),
    track, failed, offerUndo, dropUndo, said: setSaid, lost: (id, text, reason) => setDrafts((previous) => [...previous, { id, text, reason }]),
    focus: (card) => lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"]`)?.focus(),
  });
  const cardWords = (id: string) => cards.get(id)?.card.text;
  // Before `useLooked` keeps this visit: it asks when the last one was.
  useLookArrival({ arrived: arrivedLook, done: onArrivedLook, ready: ready && rs.room === room, looks: looks.value.looks, me: me.id, looked: () => (room ? lookedAt(room.scope.key, opening.session) : null), go: looks.value.go });
  const draft = drafts[0];
  const showDraft = !!draft && !rs.readOnly && canCopy();
  // Being offline is one calm line at the top, yielding to anything that needs the person's attention more.
  const offline = !error && rs.status === "offline" && rs.room === room;
  // The pill at the top of the board waits the same short moment as the skeleton, so a blip shows nothing.
  const reconnecting = useLate(offline, SKELETON_DELAY_MS);

  // The menu's Copy summary and the recap's Copy as text copy the same outline. Says whether it got to the clipboard,
  // or null when the copy was overtaken (another copy, another room) and should say nothing.
  const copyOutline = async (outline: () => string | null): Promise<boolean | null> => {
    if (!room || !canCopy()) return null;
    const text = outline();
    if (text === null) return null;
    const scope = room.scope.key, who = me.id, session = opening.session, attempt = ++copyRequest.current;
    const current = () => copyRequest.current === attempt && ctxRef.current.room === room &&
      ctxRef.current.session === session && ctxRef.current.me.id === who &&
      canCopy() && mini.collab.scope().key === scope;
    const ok = await copyText(text, current);
    return current() ? ok : null;
  };
  const copyRecap = () => copyOutline(summaryText);
  // One part alone, from the recap: hidden votes stay hidden in it, as in the summary.
  const copyLane = (id: string) => copyOutline(() => {
    const read = readBoard(), says = recapSays(true);
    const part = recapParts(kind, veiled ? veil(read) : read, says).find((p) => p.id === id);
    return part ? partText(part, says) : null;
  });
  // One card's words, from its key or its menu, for people who can only look too.
  const copyCardNow = useRef<(c: CardView) => Promise<boolean>>(async () => false);
  copyCardNow.current = async (c) => {
    setSaid("");
    const ok = await copyOutline(() => copiedText(c.card.text, detailWords(c.id)));
    if (ok) { setNotice((n) => (n?.what === COPY_CARD_FAILED ? null : n)); setSaid(`Copied ${oneLine(c.card.text, 40)}`); }
    else if (ok === false) setNotice({ tone: "error", what: COPY_CARD_FAILED, text: `${COPY_CARD_FAILED}: Mini was not allowed to use the clipboard. Open Recap below and select the text instead.` });
    return ok === true;
  };
  // The selected cards as a list, one line each.
  const copyPickedNow = useRef<() => Promise<boolean>>(async () => false);
  copyPickedNow.current = async () => {
    const picked = pickedNow.current, [only] = picked;
    if (!only) return false;
    if (picked.length === 1) return copyCardNow.current(only);
    setSaid("");
    const ok = await copyOutline(() => pickedText(picked, detailLinesOf));
    if (ok) { setNotice((n) => (n?.what === COPY_CARD_FAILED ? null : n)); setSaid(`Copied ${cardsText(picked.length)}`); }
    else if (ok === false) setNotice({ tone: "error", what: COPY_CARD_FAILED, text: `${COPY_CARD_FAILED}: Mini was not allowed to use the clipboard. Open Recap below and select the text instead.` });
    return ok === true;
  };
  // What the recap says beside the board, the same in every copy of it (recapOrder.ts). `names`: in what this person copies or
  // saves, who does what and who agreed; what is sent on to an app leaves people out. Hidden votes stay hidden in all of it.
  const stillOpen = useCallback((card: string) => answers.q.asks.has(card) && !answers.q.answered.has(card), [answers.q]);
  const recapSays = (names: boolean): Says => {
    const read = readBoard(), sealed = agreementNow.current.sealed, actions = actionsNow.current;
    const words = (id: string) => cards.get(id)?.card.text;
    return {
      answers: answerLines(answers.q.answers), tasks: marksOf(outcomes), details: detailLinesOf, sized: sizeTotal, open: stillOpen,
      ...(names ? { looking: stillLooking(looks.value.looks, cardWords), told: new Set([...actions.map((a) => a.card), ...[...sealed.values()].map((x) => x.card)]) } : {}),
      more: {
        // What the group agreed on (Agree together), decided and why (Weigh up a choice), and who does what by when (Action items), all Labs.
        agreed: names ? sealedSummary(sealed, new Map(read.lanes.flatMap((l) => l.cards.map((c) => [c.id, c.card] as const))))
          + (decideOn ? decisionsText(rs.entries, words) : "") + actionItemsText(actions) + timelineText(timelineNow.current) : "",
        // Card reactions, never while the votes are hidden; themes; then what was parked, linked and stamped, all Labs.
        rest: extras() + (names ? parkedSummary(ticketsNow.current, lanesNow.current) + (linksOn ? linksText(linksOf(entries, read), words) : "")
          + (stickersNow.current ? stampsText(stickersNow.current, words) : "") : ""),
      },
    };
  };
  // The day the session was held, however long after it is sent on: the day it was planned for, else the day it was last started, else
  // the day of its first card.
  const heldDay = () => {
    const first = readBoard().lanes.reduce((at, l) => l.cards.reduce((x, c) => Math.min(x, c.card.at), at), Number.POSITIVE_INFINITY);
    return recapDay(opening.starts ?? live?.snapshot()?.state?.startedAt ?? (Number.isFinite(first) ? first : Date.now()));
  };
  // The summary, as Copy summary and Save as file give it.
  const summaryText = () => {
    const read = readBoard();
    return recapText(opening.title, kind, veiled ? veil(read) : read, heldDay(), { ...recapSays(true), next: nextLine(plans.followUps) }, veiled);
  };
  const awardsNow = useRef<readonly Award[] | undefined>(undefined);
  // Action items (Labs) add theirs after the awards: what, who, by when, and whether each is in Tasks.
  const actionsNow = useRef<readonly ActionView[]>([]);
  const stickersNow = useRef<ReadonlyMap<string, readonly StickerView[]> | undefined>(undefined);
  const saveRecapNow = useRef<() => boolean>(() => false);
  saveRecapNow.current = () => room !== null && canCopy() && saveText(recapFileName(opening.title), summaryText());
  const onRecapSave = useCallback(() => saveRecapNow.current(), []);
  // Live windows (Labs): the session's link, to paste in a note, where it becomes a small window on the session as it fills.
  const liveWindowOn = useLiveWindowLab();
  const liveWindowLink = liveWindowOn ? inviteLink(opening.session, invitePlaceOf(mini.context)) : null;
  const copyLiveWindow = async () => {
    if (!liveWindowLink || !room) return;
    const session = opening.session;
    const ok = await copyText(liveWindowLink, () => ctxRef.current.room === room && ctxRef.current.session === session);
    if (ctxRef.current.room !== room) return;
    dropUndo();
    setNotice(ok ? { text: LIVE_WINDOW_COPIED, tone: "ok" } : { text: LIVE_WINDOW_NOT_COPIED, tone: "error" });
  };
  const copy = async () => {
    const ok = await copyRecap();
    if (ok === null) return;
    dropUndo();
    setNotice(ok ? { text: "Summary copied. Paste it into a note or a message.", tone: "ok" } : { text: "The summary could not be copied: Mini was not allowed to use the clipboard. Open Recap below and select the text instead.", tone: "error" });
  };
  // Put on a board, Make an app from this (handoff.ts): the session's cards, or one card, open in Canvas or in Builder's prompt
  // box, which adds or makes nothing until the person says so there. The board as shown here is what goes: while the votes are
  // hidden it is the veiled one, so no count and no order made from votes leaves. Who voted is never sent.
  const handoffHost: SendHost = { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]) };
  const sessionBack = () => ({ session: opening.session, title: opening.title, kind });
  const handedOff = (sent: { ok: true } | { ok: false; message: string }) => { if (!sent.ok) { setNotice({ tone: "error", text: sent.message }); } };
  const sendFromSession = async (to: Exclude<SendApp, "creative">, params: () => unknown): Promise<boolean> => {
    if (!room || !canCopy()) return false;
    const epoch = addEpoch.current, scope = room.scope.key, session = opening.session, author = me.id;
    const current = () => addEpoch.current === epoch && ctxRef.current.room === room && ctxRef.current.session === session &&
      ctxRef.current.me.id === author && canCopy() && mini.collab.scope().key === scope;
    const sent = await sendTo(to, params(), {
      ...handoffHost,
      // The catalogue may finish after Creative has left this session. Ignore the abandoned open and its result.
      openView: options => { if (current()) handoffHost.openView(options); },
    });
    if (!current()) return false;
    handedOff(sent);
    return sent.ok;
  };
  // What this person sent on from here (cameOf.ts), for the recap, kept on this device.
  const [sentOn, setSentOn] = useState(() => readCame(opening.session));
  const cameOf = (what: Omit<Came, "at" | "app">, app: string | null) => { if (app) setSentOn(keepCame(opening.session, { ...what, app, at: Date.now() })); };
  // A follow-up that is on the Schedule says when it is by itself (PlanChips.tsx), so that it was sent there need not be said.
  const planned = plans.followUps.length > 0;
  const sentShown = useMemo(() => (planned ? sentOn.filter((c) => c.what !== "followUp" || c.app !== SCHEDULE_APP) : sentOn), [sentOn, planned]);
  const onSentOpen = useCallback((app: string) => {
    try { mini.ui.openView({ app, view: "main", params: {} }); } catch (e) { setNotice({ tone: "error", text: `It could not be opened: ${explain(e)}` }); }
  }, []);
  // A return is readable even in a view-only session. Its delayed catalogue response belongs to this visit alone.
  const sourceScope = useContext(SessionScope);
  const sourceActor = useMemo(() => sourceScope === null ? undefined : sourceActorIn(mini.collab.scope(), sourceScope), [sourceScope]);
  const sourceReturn = useRef(0);
  useLayoutEffect(() => {
    if (sourceActor === undefined) return;
    const retire = () => { sourceReturn.current++; };
    const off = mini.collab.onScope(scope => { if (sourceActorIn(scope, sourceScope) !== sourceActor) retire(); });
    return () => { off(); retire(); };
  }, [opening.session, sourceActor, sourceScope]);
  const originBack = origin?.back;
  const openSource = async (to: AppKey, params: unknown) => {
    const sameActor = () => sourceActor !== undefined && sourceActorIn(mini.collab.scope(), sourceScope) === sourceActor;
    if (!sameActor()) return;
    const attempt = ++sourceReturn.current;
    const current = () => sourceReturn.current === attempt && sameActor();
    const sent = await sendTo(to, params, {
      ...handoffHost,
      openView: options => { if (current()) handoffHost.openView(options); },
    });
    if (current()) handedOff(sent);
  };
  // Where this session is (Trail, Labs; SessionWhereChip.tsx): the session's own chip opens where it connects, once one is known.
  const where = useSessionWhere({ session: opening.session, title: opening.title, kind, trail, entries: rs.entries, onOpen: (to, p) => { void openSource(to, p); } });
  // The board comes back (Trail, Labs; BoardBack.tsx): what changed on the board the session was put on, offered back in one step.
  const boardBack = useBoardBack({ session: opening.session, kind, room, entries: rs.entries, readOnly: rs.readOnly, me, offerUndo, onKept: (n) => setNotice({ text: pickedStay(n), tone: "ok" }) });
  const putOnBoard = async () => { if (await sendFromSession("canvas", boardParams)) cameOf({ what: "board" }, APP_ID.canvas); };
  const boardParams = () => {
    const read = readBoard();
    // New cards from the session (Trail, Labs; cardsLink.ts): with the lab on, each note's card id goes too, so the board knows
    // later which of the session's cards it already has.
    const ids = (() => { try { return trailLab(mini.settings); } catch { return false; } })() ? (entry: string) => cardIdOf(opening.session, entry) : undefined;
    return withTrail(toCanvas(sessionBack(), veiled ? veil(read) : read, veiled, handoffId(), Date.now(), ids), trail);
  };
  const makeApp = (card: CardView | null) => sendFromSession("builder", () => {
    const read = readBoard();
    const shown = veiled ? veil(read) : read;
    const prefill = card ? cardPrefill(sessionBack(), card, detailWords(card.id)) : sessionPrefill(sessionBack(), shown, veiled);
    const blueprint = card ? null : sessionBlueprint(sessionBack(), shown, veiled);
    return withTrail(toBuilder(sessionBack(), prefill, handoffId(), Date.now(), blueprint), trail);
  });
  // What next (nextJobs.ts): the recap, the picked cards or a follow-up to an app the person picks in the shell's chooser. The board
  // as shown here is what goes, as above. The shell says where it went, so only a send that failed is said here.
  const sendNext = async (share: Share | null, choose = true, what?: Omit<Came, "at" | "app">): Promise<boolean> => {
    if (!share || !room || !canCopy()) return false;
    const epoch = addEpoch.current;
    try {
      const r = await mini.intents.send({ ...share, ...(choose ? { choose: true } : {}) });
      if (r.ok && what && ctxRef.current.room === room) cameOf(what, appOfHandler(r.handler));
      return r.ok;
    } catch (e) {
      if (addEpoch.current === epoch && ctxRef.current.room === room) setNotice({ tone: "error", text: `It could not be sent: ${e instanceof Error ? e.message : String(e)}` });
      return false;
    }
  };
  const extras = () => (awardsNow.current ? awardsText(awardsNow.current) : "") + themesText(themesNow.current, veiled);
  const sendRecap = () => sendNext(recapShare(sessionBack(), readBoard(), veiled, heldDay(), recapSays(false)), true, { what: "sent" });
  const sendToAgentNow = async (req: ReturnType<typeof sessionAskAgent> | null) => {
    if (!req || !room || !canCopy()) return false;
    const epoch = addEpoch.current;
    const res = await sendAskAgent(req, { send: (r) => mini.intents.send(r) });
    if (res.ok) {
      if (ctxRef.current.room === room) cameOf({ what: "sent" }, appOfHandler(res.handler) ?? APP_ID.agent);
      return true;
    }
    if (!res.cancelled && res.message && addEpoch.current === epoch && ctxRef.current.room === room) {
      setNotice({ tone: "error", text: res.message });
    }
    return false;
  };
  const askAgentSession = () => sendToAgentNow(sessionAskAgent(sessionBack(), readBoard(), veiled, heldDay(), recapSays(false)));
  const sendTasks = (picked: readonly NextCard[]) => sendNext(tasksShare(sessionBack(), picked), true, { what: "tasks", n: picked.length });
  // Not a "Send to…": an app the person always uses for events is used without asking.
  const planFollowUp = async () => {
    const [there] = plans.followUps, start = weekOn(opening.starts ?? Date.now(), Date.now());
    if (there) plans.value.open(there);
    else await sendNext(followUpShare(sessionBack(), readBoard(), veiled, start), false, { what: "followUp", start });
  };
  // Take to another project, Use this shape in another project (Labs, carry.ts): the cards selected on this person's screen, so never
  // one that is face down for them, or the session's kind, voting rules and lanes. The place is chosen in Mini's own dialog.
  const carryOn = useCarryLab();
  const taking = useRef(false);
  const takeAway = async (cards: readonly CardView[] | null) => {
    const r = room;
    if (!r || !canCopy() || taking.current || cards?.length === 0) return;
    if (cards && hasPictures(cards)) { setNotice({ text: TAKE_PICTURES, tone: "ok" }); return; }
    taking.current = true;
    const from = { title: opening.title, kind, place: placeName(r.scope) };
    try {
      const told = await (cards ? takeCarry(carryWords(from, cards, byVotes)) : takeCarry(carryShape(kind, rules, undefined, undefined, shapeOf(r.entries(), kind)), opening.title));
      if (told && ctxRef.current.room === r) setNotice({ text: told.text, tone: told.problem ? "error" : "ok" });
    } finally { taking.current = false; }
  };
  /** One card (its own menu): as it is on the board now, which a teammate may have changed since the menu opened. */
  const sendCard = (card: CardView) => {
    const lane = readBoard().lanes.find((l) => l.cards.some((c) => c.id === card.id)), now = lane?.cards.find((c) => c.id === card.id);
    if (!lane || !now) return Promise.resolve(false);
    return sendNext(cardShare(sessionBack(), lane.lane.title, now, detailWords(card.id)));
  };
  // Send to, for the cards selected on the board (PickedBar.tsx): stickies or slides in Canvas, a note, the Agent, or a list for any app.
  const sendPicked = async (to: SendPicked) => {
    const ids = new Set(pickedNow.current.map((c) => c.id)), read = readBoard(), shown = veiled ? veil(read) : read;
    if (to === "agent") { await sendToAgentNow(pickedAskAgent(sessionBack(), shown, ids, veiled)); return; }
    const share = pickedShare(sessionBack(), shown, ids);
    if (!share) return;
    if (to === "app") { await sendNext(share, true, { what: "sent" }); return; }
    if (to === "note") { await sendFromSession("notes", () => toNotes({ session: opening.session, title: share.data.title ?? "" }, "text" in share.data ? share.data.text : "")); return; }
    if (await sendFromSession("canvas", () => withTrail(pickedToCanvas(sessionBack(), shown, ids, veiled, handoffId(), Date.now(), to === "slides"), trail))) cameOf({ what: "board" }, APP_ID.canvas);
  };
  const nextTasks = useMemo(() => taskCards(kind, board, veiled), [kind, board, veiled]);
  // Make a note (recapNote.ts): Notes' "Save to Notes" sheet opens with the recap in it, and saves nothing until the person says
  // so there. What Copy summary leaves out (hidden votes, their awards) is left out here too.
  const makeNote = () => sendFromSession("notes", () => {
    const read = readBoard();
    return toNotes(sessionBack(), outlineText(kind, veiled ? veil(read) : read, veiled, heldDay(), { ...recapSays(false), next: nextLine(plans.followUps) }));
  });
  // One card as a note, from its details: its words are the title, and its notes and checklist what is in it.
  const noteOf = (c: CardView) => sendFromSession("notes", () => toNotes({ session: opening.session, title: c.card.text }, copiedText(c.card.text.trim(), detailWords(c.id))));
  const openCard = details.opened === null ? undefined : cards.get(details.opened);
  const openHere = openCard && !namesOff ? (live?.snapshot()?.people ?? []).filter((p) => !p.me && p.focus === openCard.id).map((p) => p.name) : [];
  // Add to a task… (addToTask.ts): Board opens and asks which task keeps a link to this session. Only its title and the way
  // back go, so a session with no cards yet, or with its votes hidden, can be linked too.
  const addToTask = () => sendFromSession("board", () => toTask(sessionBack(), Date.now()));
  // The tasks it is on already (OnTasks.tsx), asked for with the way back exactly as that link holds it.
  const onTasks = useOnTasks(room && canCopy() ? toTask(sessionBack(), 0, "").addWork.back : null, room?.scope.key ?? "");
  const handoffNow = useRef({ putOnBoard, makeApp, makeNote, addToTask, sendRecap, askAgentSession, planFollowUp, sendCard, sendPicked, copy });
  handoffNow.current = { putOnBoard, makeApp, makeNote, addToTask, sendRecap, askAgentSession, planFollowUp, sendCard, sendPicked, copy };
  const onRecapSend = useCallback(() => { void handoffNow.current.sendRecap(); }, []);
  const onRecapAgent = useCallback(() => { void handoffNow.current.askAgentSession(); }, []);
  // Make tasks… (MakeTasks.tsx): on the session's own Board where there is one, or sent as words to any app.
  const makeTasks = useMakeTasks({
    room, making: cardTasks.many, all: nextTasks, pick: (ids) => pickedTaskCards(board, ids, veiled), send: sendTasks,
    said: setSaid, failed: (text) => setNotice({ tone: "error", text }),
  });
  const onRecapTasks = useCallback(() => makeTasks.open(), []);
  const onPickedSend = useCallback((to: SendPicked) => { void handoffNow.current.sendPicked(to); }, []);
  const onPickedTasks = useCallback(() => makeTasks.open(new Set(pickedNow.current.map((c) => c.id))), []);
  const onRecapFollowUp = useCallback(() => { void handoffNow.current.planFollowUp(); }, []);
  const onRecapBoard = useCallback(() => { void handoffNow.current.putOnBoard(); }, []);
  const onRecapNote = useCallback(() => { void handoffNow.current.makeNote(); }, []);
  const onRecapTask = useCallback(() => { void handoffNow.current.addToTask(); }, []);
  const onRecapApp = useCallback(() => { void handoffNow.current.makeApp(null); }, []);
  // Board takes nothing from someone whose access to the team is view only.
  const mayTask = mayWriteHere(mini), hasTasks = mayTask && nextTasks.length > 0;
  // Once it has ended, a team that meets again goes on from here (nextSession.ts); it is there without a card too.
  const nextNow = useRef({ onNext, failed, busy: false });
  nextNow.current.onNext = onNext;
  nextNow.current.failed = failed;
  const nextOne = useMemo<Pick<NextJobs, "nextOne"> | undefined>(() => (onward && ended ? { nextOne: { label: onward === "open" ? OPEN_NEXT : START_NEXT, run: () => {
    const go = nextNow.current;
    if (go.busy || !go.onNext) return;
    go.busy = true;
    void go.onNext().catch(go.failed(NEXT_FAILED)).finally(() => { go.busy = false; });
  } } } : undefined), [onward, ended]);
  const onReport = useCallback(() => setReportOpen(true), []);
  const onRecapTimeline = useCallback(() => timelineOpen.current(), []);
  const next = useMemo<NextJobs>(() => ({
    ...nextOne, ...(copyable ? { report: onReport } : {}),
    ...(hasTasks ? { tasks: onRecapTasks } : {}), timeline: onRecapTimeline, followUp: { label: planned ? OPEN_FOLLOW_UP : PLAN_FOLLOW_UP, run: onRecapFollowUp }, board: onRecapBoard, app: onRecapApp, agent: onRecapAgent, ...(mayTask ? { link: onRecapTask } : {}),
  }), [hasTasks, mayTask, nextOne, planned, copyable]);
  const onRecapLaunch = useCallback(() => setLaunchOpen(true), []);
  const share = useMemo<ShareJobs>(() => ({ send: onRecapSend, note: onRecapNote, report: onReport }), []);
  const copyRecapNow = useRef(copyRecap);
  copyRecapNow.current = copyRecap;
  const onRecapCopy = useCallback(() => copyRecapNow.current(), []);
  const copyLaneNow = useRef(copyLane);
  copyLaneNow.current = copyLane;
  const onRecapCopyLane = useCallback((lane: string) => copyLaneNow.current(lane), []);

  // The undo notice yields to an error. A card draft to review stays below it: the draft can wait for as long as the
  // person likes, and must not quietly take Undo away from every card deleted meanwhile.
  const undoShown = !!undoOffer && !rs.readOnly && notice?.tone !== "error";
  const undoRemoval = () => {
    const back = undoOffer?.items[0]?.id, why = undoOffer?.failed ?? "The card could not be put back";
    void track(undo()).then((ok) => {
      // The card comes back where it was, and the keyboard goes with it.
      if (ok && back) setTimeout(() => lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(back)}"]`)?.focus(), 0);
    }, failed(why));
  };

  // "/" anywhere outside a field puts the pointer in the first lane's add field, as search does elsewhere in Mini.
  const lanesRef = useRef<HTMLDivElement>(null);
  useFoundFromTop(lanesRef, finding(find) ? JSON.stringify(find) : null, byVotes);
  useLaneFlight(lanesRef, board.lanes, `${opening.session}/${kind}`);
  // Sort together (Labs): while I drag a card, the room sees where it goes.
  useMyHold(sortOn && !rs.readOnly, live, lanesRef, dragging?.id ?? null);
  // Pictures, links and files on the board (Labs; mediaDrop.ts): a paste or a drop of files makes cards with previews.
  const [mediaOn, setMediaOn] = useState(() => { try { return mediaLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setMediaOn(mediaLab(s))); } catch { return undefined; } }, []);
  const mediaLaneIds = useMemo(() => board.lanes.map((l) => l.lane.id), [board.lanes]);
  useMediaDrop({
    on: mediaOn && ready && !rs.readOnly, lanes: lanesRef, laneIds: mediaLaneIds,
    add: (lane, text, media) => { add(lane, text, undefined, false, media); },
    say: (text) => setNotice({ tone: "ok", text }),
  });
  // Reveal together (Labs, reveal.ts): it adds to the Writing round. While a round is on, everyone sees who is writing, in
  // which lane and who is done (never a word); every ending runs a shared "3, 2, 1"; and cards from different people that
  // say the same thing light up together once they have turned over.
  const revealOn = useRevealLab() && roundLabOn;
  const draftRound = revealOn && roundLive ? round : null;
  const { mine: myDraft, done: imDone, setDone: setImDone } = useMyDraft(live, lanesRef, draftRound);
  const drafters = useDraftPeople(room, me, myDraft, draftRound);
  const writingIn = useMemo(() => writingByLane(drafters), [drafters]);
  const echoes = useEchoes(revealOn, round, roundLive, rs.entries);
  // Dragging a card near the top or bottom of a lane's list scrolls it that way, a little faster nearer the edge, and
  // stops with the drop. Under reduced motion lists do not scroll on their own.
  useEffect(() => {
    if (!dragging || motionLevel() !== "full") return;
    let at: { x: number; y: number } | null = null;
    let raf = 0;
    const step = () => {
      raf = 0;
      const box = lanesRef.current;
      if (!at || !box) return;
      for (const ul of box.querySelectorAll<HTMLElement>(".lane > ul")) {
        const r = ul.getBoundingClientRect();
        if (at.x < r.left || at.x > r.right || ul.scrollHeight <= ul.clientHeight) continue;
        const dy = edgeStep(at.y, r.top, r.bottom);
        if (dy === 0) continue;
        ul.scrollTop += dy;
        raf = requestAnimationFrame(step);
        return;
      }
    };
    const onOver = (e: DragEvent) => { at = { x: e.clientX, y: e.clientY }; if (!raf) raf = requestAnimationFrame(step); };
    const onLeave = (e: DragEvent) => { if (e.relatedTarget === null) at = null; };
    document.addEventListener("dragover", onOver);
    document.addEventListener("dragleave", onLeave);
    return () => {
      document.removeEventListener("dragover", onOver);
      document.removeEventListener("dragleave", onLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [dragging]);
  const writable = room !== null && !rs.readOnly && !rewinding;
  // Opened from the list with nothing on it yet: the first card can be written at once.
  useFirstField({ on: enter, writable, cards: rs.status !== "loading" && rs.room === room ? board.cards : null, lanes: lanesRef });
  useEffect(() => {
    if (!writable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== KEYS.find || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      // An open menu or dialog keeps the keyboard.
      if (document.querySelector('[role="menu"], [role="dialog"]')) return;
      const input = lanesRef.current?.querySelector<HTMLTextAreaElement>("section.lane:not([hidden]) .lane-add textarea");
      if (!input) return;
      e.preventDefault();
      input.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [writable]);

  // The card keys are told once someone reaches a card from the keyboard; using the pointer puts the line away.
  const keyed = useRef(false);
  const [keysLine, setKeysLine] = useState(false);
  useEffect(() => {
    const onKey = () => { keyed.current = true; };
    const onPointer = () => { keyed.current = false; };
    // Once the press is over: the line's place closes, and what is being pressed (Undo) must not move from under the pointer.
    const onLetGo = () => { setTimeout(() => { if (!keyed.current) setKeysLine(false); }, 0); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    for (const end of ["pointerup", "pointercancel"]) document.addEventListener(end, onLetGo, true);
    return () => {
      document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onPointer, true);
      for (const end of ["pointerup", "pointercancel"]) document.removeEventListener(end, onLetGo, true);
    };
  }, []);
  const onLanesFocus = (e: FocusEvent) => {
    if (keyed.current && (e.target as HTMLElement | null)?.classList?.contains("card")) setKeysLine(true);
  };

  // A narrow window shows one lane at a time, picked from the lane switch or by swiping the lanes sideways. The lane
  // that comes in slides from the side the finger moved towards (styles.css; no slide under reduced motion).
  const narrow = useNarrow();
  // A phone or tablet with no mouse or pen moves cards with their menu only: no card there is draggable (useTouchOnly).
  const touchOnly = useTouchOnly();
  const [laneAt, setLaneAt] = useState(0);
  const [enterFrom, setEnterFrom] = useState<"next" | "prev" | null>(null);
  const laneCount = board.lanes.length;
  const at = Math.min(laneAt, Math.max(0, laneCount - 1));
  const showLane = useCallback((i: number) => {
    const to = laneStep(i, laneCount, 0);
    if (to === at) return;
    setEnterFrom(to > at ? "next" : "prev");
    setLaneAt(to);
  }, [at, laneCount]);
  // Bring in… (BringIn.tsx): what the other apps have, picked here. Its cards go the same way as those another app sends.
  const bring = useBringIn({ room, can: writable && ready, entries: rs.entries, sources, lanes: laneMoves, lanesRef, shownLane: narrow ? board.lanes[at]?.lane.id : undefined });
  useCardsSent({
    sent: cardsSent ?? bring.sent, ready: ready && (rs.status === "live" || rs.status === "offline"), readonly: rs.readOnly, kind, lanes, entries: rs.entries, sources, lanesRef,
    show: (lane) => { const i = board.lanes.findIndex((l) => l.lane.id === lane); if (narrow && i >= 0) showLane(i); },
    add: (lane, list, says) => addList(lane, list, undefined, () => {}, says),
    tell: (text, ok) => { if (ok) dropUndo(); setNotice({ text, tone: ok ? "ok" : "error" }); }, done: () => { if (cardsSent) onSent?.(); else bring.took(); },
  });
  // Carry on from last time (lastTime.ts): on a session's empty board, one line offers the actions the last one of this kind left.
  const brought = useMemo(() => lastMarkOf(rs.entries), [rs.entries]);
  const last = useLastTime({
    team: room && room.scope.kind !== "personal" ? room.scope : null, opening, kind, sessions,
    open: ready && live !== null && !ended && !rs.readOnly && rs.status === "live" && wasEmpty.current && !roundLive && !brought,
    onFound: (text) => setSaid(text),
  });
  const bringLast = () => {
    const r = room, from = last.offer;
    if (!r || r.readOnly || !from || from.cards.length === 0 || r.get(LAST_ID)) return;
    const at = Math.max(roomNow(), lastAdd.current + 1), scope = r.scope.key, into = opening.session;
    const made = broughtCards(from, me, at), old = new Map(made.map((m, i) => [m.id, from.cards[i]?.id ?? ""]));
    lastAdd.current = at + made.length;
    // On a phone the lane they go to is brought into sight.
    const lane = board.lanes.findIndex((l) => l.lane.id === made[0]?.card.lane);
    if (narrow && lane >= 0) showLane(lane);
    setFind(NO_FIND);
    setSaid("");
    // Only where nothing is yet: pressed by two people at once, the second write is refused and the first one's cards are there.
    const mark: Item = { t: "last", session: from.session, at: from.at, cards: made.length };
    const ops = [{ op: "set" as const, id: LAST_ID, value: mark, ifSeq: 0 }, ...broughtOps(made)], stored = new Map<string, number>();
    track(r.batch(ops, { onApplied: (i, seq) => { const id = ops[i]?.id; if (id) stored.set(id, seq); } }).catch(async (e: unknown) => {
      if (!r.get(LAST_ID)) throw e;
      // The other press knew less of the Board, or more, and brought other cards: theirs stand, and what only mine had goes again.
      if (!stored.has(LAST_ID)) await Promise.allSettled([...stored].map(([id, ifSeq]) => r.remove(id, { ifSeq })));
      return true;
    })).then((late) => {
      if (late || ctxRef.current.room !== r) return;
      setNotice((n) => (n?.tone === "ok" || n?.what === LAST_FAILED ? null : n));
      sources.copied(old);
      const marked = markTaken(mini.collab, scope, from.session, [...old.values()], into, true);
      offerUndo(r, {
        text: addedText(made.length), items: [], said: true, failed: LIST_UNDO_FAILED,
        restore: async () => {
          const { ops, ids, kept } = untouched(r, made, ctxRef.current.me.id);
          // All of them taken back, the line may offer them again; with one kept, the rest wait in the session they came from.
          const writes = kept > 0 ? ops : [...ops, { op: "del" as const, id: LAST_ID }], back = kept > 0 ? ids : [...old.keys()];
          if (writes.length > 0) await r.batch(writes);
          if (kept > 0) setNotice({ text: listKept(kept), tone: "ok" });
          else setSaid("The actions were taken off the board");
          void marked.then(() => markTaken(mini.collab, scope, from.session, back.map((id) => old.get(id) ?? ""), into, false));
          return writes.length > 0;
        },
      });
    }, failed(LAST_FAILED));
  };
  // A task done on the Board whose card still stands in another lane (doneOnBoard.ts): one line offers to move those cards, until
  // the person puts it away for this visit. It waits for everything else that has something to say over the board.
  const [doneAway, setDoneAway] = useState(false);
  const doneCards = useMemo(() => doneOnBoard(board, kind, cardTasks.value.shown), [board, kind, cardTasks.value]);
  // Everyone in the session hears it, once the room has it. What was brought in before the board loaded is not news.
  const heardLast = useRef<boolean | null>(null);
  useEffect(() => {
    if (!ready) { heardLast.current = null; return; }
    const before = heardLast.current, there = brought !== null && !brought.pending;
    heardLast.current = there;
    if (before === false && there) setSaid(broughtText(brought));
  }, [ready, brought]);
  // In the recap of the session they came from, those actions say which session took them up, by the title it has now.
  const taken = useMemo(() => {
    const titles = new Map(sessions.map((s) => [s.id, s.value.title])), out = new Map<string, string>();
    for (const [id, c] of cards) { const t = c.card.taken && titles.get(c.card.taken.session); if (t) out.set(id, t); }
    return out.size > 0 ? out : NO_AWAY;
  }, [cards, sessions]);
  // Leaving the map: a pressed card is shown on the board (its lane first, with one lane at a time) and gets the keyboard;
  // otherwise the keyboard goes back to the session's More button, where the map was opened.
  const closeMap = useCallback((card: string | null) => {
    setMapOpen(false);
    timelineHide.current();
    const lane = card ? board.lanes.findIndex((l) => l.cards.some((c) => c.id === card)) : -1;
    if (narrow && lane >= 0) showLane(lane);
    requestAnimationFrame(() => {
      const el = card ? lanesRef.current?.querySelector<HTMLElement>(`li.card[data-card="${CSS.escape(card)}"]`) : null;
      const to = el ?? screen.current?.querySelector<HTMLElement>('.bar button[aria-label="More"]');
      to?.focus({ preventScroll: !!el });
      el?.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    });
  }, [board, narrow, showLane]);
  // A card about a part (Trail, Labs; aboutPart.ts): a press on a part in the sketch starts a card about it in the lane where
  // such cards go (a review's "To change"), with a chip the person can take off before posting. Nothing is written until they
  // write and post the card as any other. Only where they can write, and not once the session has ended.
  const [aboutAsk, setAboutAsk] = useState<AboutAsk | null>(null);
  const aboutOpen = writable && !ended;
  const aboutTo = aboutLane(kind, lanes);
  useEffect(() => { setAboutAsk(null); }, [opening.session, kind]);
  useEffect(() => { if (!aboutOpen) setAboutAsk(null); }, [aboutOpen]);
  const clearAbout = useCallback(() => setAboutAsk(null), []);
  const startAbout = useCallback((about: CardAbout) => {
    setAboutAsk((was) => ({ about, n: (was?.n ?? 0) + 1 }));
    const i = board.lanes.findIndex((l) => l.lane.id === aboutTo);
    if (narrow && i >= 0) showLane(i);
  }, [board.lanes, aboutTo, narrow, showLane]);
  useSwipe(lanesRef, narrow && room !== null, (step) => showLane(laneStep(at, laneCount, step)));
  // Move cards by holding them (Labs; HoldCarry.tsx): a finger that rests on a card picks it up and carries it, through the
  // same drag state a mouse uses, so the lanes, the drop line and Card stacks answer it the same way.
  const holdLab = useHoldMoveLab();
  const holdLanes = useMemo(() => board.lanes.map((l) => l.lane.id), [board.lanes]);
  const holdTitle = useCallback((id: string) => board.lanes.find((l) => l.lane.id === id)?.lane.title ?? "", [board.lanes]);
  const holdCard = useCallback((id: string) => cardsRef.current.get(id), []);
  const holdCancel = useCallback(() => onDrag(null), [onDrag]);
  const hold = useHoldMove({
    on: holdLab && writable && !loading, lanesRef, narrow, at, showLane, stacks: stacks !== undefined && !found,
    laneIds: holdLanes, laneTitle: holdTitle, cardOf: holdCard,
    sameStack: stacks ? (a, b) => (stacks.under.get(a) ?? a) === (stacks.under.get(b) ?? b) : undefined,
    onLift: onDrag, onDrop, onStack: stacks ? onStackDrop : undefined, onCancel: holdCancel,
  });
  // Without that lab, a finger that rests on a card selects it.
  useHoldPick(lanesRef, !(holdLab && writable) && room !== null && !loading, (id) => { const c = cardsRef.current.get(id); if (c) act.pick(c, false); });
  // Life on the lane tabs (Labs; LaneLifeWatch.tsx): with one lane at a time, each hidden lane's tab shows who is on a card
  // there and how many cards others added there since you last had it open.
  const lifeLab = useLaneLifeLab();
  const life = useLaneLife({ on: lifeLab && narrow && !loading, board, shown: board.lanes[at]?.lane.id, title: holdTitle, live, me: me.id });
  // Within thumb reach (Labs, thumbReach.ts): a dock at the foot of a narrow session with the lane before and after,
  // "Add a card" for the lane shown, and Raise hand once live.
  const thumbLab = useThumbReachLab();
  const toAddField = () => {
    const input = lanesRef.current?.querySelector<HTMLTextAreaElement>("section.lane:not([hidden]) .lane-add textarea");
    input?.focus();
  };

  // Card reactions (Labs): each card's reactions, kept card by card so a reaction re-renders only its own card. While
  // the votes are hidden, each person sees only their own reactions: other people's would give a favourite away.
  const [reactOn, setReactOn] = useState(() => { try { return reactionsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setReactOn(reactionsLab(s))); } catch { return undefined; } }, []);
  const lastReacts = useRef<ReadonlyMap<string, readonly ReactionView[]> | undefined>(undefined);
  const reacts = useMemo(() => {
    if (!reactOn) { lastReacts.current = undefined; return undefined; }
    const from = veiled ? asThen.filter((e) => e.value.t !== "react" || e.value.by.id === me.id) : asThen;
    const out = reactionsOf(from, me.id, lastReacts.current);
    lastReacts.current = out;
    return out;
  }, [reactOn, asThen, me.id, veiled]);
  // The recap's small awards: the card with the most of each reaction, once the votes can be seen.
  const awards = useMemo(() => (reacts && !veiled ? awardsOf(reacts, (id) => cards.get(id)?.card.text) : undefined), [reacts, veiled, cards]);
  awardsNow.current = awards;

  // Stickers and stamps (Labs; stickers.ts): each card's stickers, kept card by card so a sticker re-renders only its own
  // card. Unlike reactions they stay in sight while the votes are hidden: a sticker is a mark put on the card on purpose.
  const [stickerOn, setStickerOn] = useState(() => { try { return stickersLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setStickerOn(stickersLab(s))); } catch { return undefined; } }, []);
  const lastStickers = useRef<ReadonlyMap<string, readonly StickerView[]> | undefined>(undefined);
  const stuck = useMemo(() => {
    if (!stickerOn) { lastStickers.current = undefined; return undefined; }
    const out = cardStickersOf(entries, me.id, lastStickers.current);
    lastStickers.current = out;
    return out;
  }, [stickerOn, entries, me.id]);
  stickersNow.current = stuck;
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => { if (!stickerOn || rs.readOnly) setSheetOpen(false); }, [stickerOn, rs.readOnly]);
  const onStamp = useCallback((id: string, kind: StickerKind, spot: { x: number; y: number }) => {
    const c = cardsNow.current.get(id);
    if (c) act.sticker(c, kind, spot);
  }, [act]);

  // Catch up (Labs): the first time the board has loaded on this visit, what came in from other people since this
  // person was last here (on this device) is read once and kept for the visit; things that come in while the session
  // is open are seen as they land. When they were last here is kept on this device only, and moved on as they leave.
  const [catchUpOn, setCatchUpOn] = useState(() => { try { return catchUpLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setCatchUpOn(catchUpLab(s))); } catch { return undefined; } }, []);
  // Wrap-up (Labs, WrapUpDialog.tsx): Creative's own `labsWrapUp` setting, followed live. When the session ends while this person
  // is here, the wrap-up opens once over the board (never over a card being written); the recap's Wrap-up opens it again.
  const [wrapUpOn, setWrapUpOn] = useState(() => { try { return wrapUpLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setWrapUpOn(wrapUpLab(s))); } catch { return undefined; } }, []);
  const [wrapOpen, setWrapOpen] = useState(false);
  // A session that was over before this person came opens as its board. A writing round or tables that were on at the end finish
  // first (below), so what it tells is the whole session.
  const ranHere = useRef(false);
  useEffect(() => {
    if (running) { ranHere.current = true; return; }
    if (!ended || !ranHere.current || roundLive || bo.live) return;
    ranHere.current = false;
    if (!wrapUpOn || board.cards === 0 || writing() || !firstWrapUp(opening.session)) return;
    setWrapOpen(true);
  }, [running, ended, roundLive, bo.live, wrapUpOn, board.cards, opening.session]);
  useEffect(() => { if (!wrapUpOn || !ended) setWrapOpen(false); }, [wrapUpOn, ended]);
  const seenRead = useRef(false);
  const [caught, setCaught] = useState<CatchUp | null>(null);
  // Remember which cards were actually reviewed, even if a teammate removes one during the walk.
  const [walked, setWalked] = useState<ReadonlySet<string>>(() => new Set());
  const [pulse, setPulse] = useState<{ id: string; n: number } | null>(null);
  // Bring cards from another project (Labs, bring.ts): offered where this person can write and has another place to look in.
  const bringable = carryOn && writable;
  const otherPlaces = usePlacesCount(bringable ? room?.scope.key ?? null : null);
  const [bringing, setBringing] = useState(false);
  useEffect(() => { if (!bringable) setBringing(false); }, [bringable]);
  const [bringTo, setBringTo] = useState<string | null>(null);
  const bringIn = (cards: CarryCard[]) => {
    setBringing(false);
    const r = room, self = r?.scope.self ?? ctxRef.current.me;
    if (!r || r.readOnly || cards.length === 0) return;
    const at = Math.max(roomNow(), lastAdd.current + 1);
    lastAdd.current = at + cards.length;
    // Names off (Labs): they go in with no name, as a card written here would.
    const off = namesOffIn(ctxRef.current.entries);
    const made = carriedCards(cards, kind, self, at, undefined, lanesNow.current).map(({ id, card }) => ({ id, card: off ? { ...anonCard(card.text, card.lane, card.at), ...(card.label ? { label: card.label } : {}) } : card }));
    if (off) for (const m of made) rememberAnon(m.id);
    setFind(NO_FIND);
    setSaid("");
    const offered = offerBack(r, { at, made });
    setNotice((n) => (n?.tone === "ok" ? null : n));
    const lane = board.lanes.findIndex((l) => l.lane.id === made[0]?.card.lane);
    if (narrow && lane >= 0) showLane(lane);
    setBringTo(made[0]?.id ?? null);
    track(r.batch(made.map((m) => ({ op: "set" as const, id: m.id, value: m.card as Item })))).then(() => { if (!off && ctxRef.current.room === r) sessionDid("added cards"); }, (e: unknown) => {
      if (offered()) dropUndo();
      if (ctxRef.current.room === r) { setBringTo(null); failed(BRING_FAILED)(e); }
    });
  };
  // The first of them gets the keyboard once it is on the board, and is lit for a moment.
  useEffect(() => {
    const el = bringTo ? lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(bringTo)}"]`) : null;
    if (!bringTo || !el) return;
    setBringTo(null);
    setPulse((p) => ({ id: bringTo, n: (p?.n ?? 0) + 1 }));
    el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    el.focus({ preventScroll: true });
  }, [bringTo, board]);
  useEffect(() => {
    if (!catchUpOn || !ready || !room || seenRead.current) return;
    seenRead.current = true;
    const since = lastSeen(room.scope.key, opening.session);
    if (since !== null) setCaught(catchUpOf(entries, board, me.id, since, veiled, mineAnonRef.current, lateIn(numbered(entries, room), lookedTo(room.scope.key, opening.session), me.id)));
    markSeen(room.scope.key, opening.session);
  }, [catchUpOn, ready, room]);
  useEffect(() => {
    if (!catchUpOn || !room) return;
    const scope = room.scope.key, whose = onDevice.turn;
    // Out of sight (the window hidden, or another app in front of Creative) is away already: what comes in then was not seen,
    // so leaving from there does not move the time on.
    let shown = true, inFront = true;
    const inSight = () => inFront && document.visibilityState !== "hidden";
    const save = () => { if (shown && onDevice.turn === whose) markSeen(scope, opening.session); };
    const look = () => { const now = inSight(); if (!now) save(); shown = now; };
    try { inFront = mini.visible !== false; } catch { /* not hosted yet */ }
    shown = inSight();
    addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", look);
    let off: (() => void) | undefined;
    try { off = mini.on("visibility", (v: boolean) => { inFront = v !== false; look(); }); } catch { /* the window alone tells */ }
    return () => { removeEventListener("pagehide", save); document.removeEventListener("visibilitychange", look); off?.(); save(); };
  }, [catchUpOn, room, opening.session]);
  // Cards that left the board since are skipped; the votes, once hidden, are no longer marked.
  const steps = useMemo(() => {
    if (!caught) return [];
    const here = new Set<string>();
    for (const l of board.lanes) for (const c of l.cards) here.add(c.id);
    return caught.steps.filter((id) => here.has(id) && (caught.cards.has(id) || !veiled));
  }, [caught, board, veiled]);
  const remaining = useMemo(() => steps.filter((id) => !walked.has(id)), [steps, walked]);
  const total = walked.size + remaining.length;
  const marks = useMemo(() => {
    if (!caught || !catchUpOn) return undefined;
    return new Map(remaining.map((id) => [id, markText(caught.cards.has(id), caught.votes.get(id) ?? 0)]));
  }, [caught, catchUpOn, remaining]);
  const closeCatchUp = useCallback(() => { setCaught(null); setWalked(new Set()); setPulse(null); }, []);
  // Each press brings the next card into sight (its lane first, on a narrow window), lights it for a moment and says
  // it in the status line; the keyboard stays on the button, so the next press is one key away.
  const stepCatchUp = () => {
    const id = remaining[0];
    if (!id) { closeCatchUp(); setSaid(""); return; }
    const lane = board.lanes.findIndex((l) => l.cards.some((c) => c.id === id));
    if (narrow && lane >= 0) showLane(lane);
    setFind(NO_FIND);
    setWalked((previous) => new Set(previous).add(id));
    setPulse((p) => ({ id, n: (p?.n ?? 0) + 1 }));
    const text = cards.get(id)?.card.text;
    setSaid(`${walked.size + 1} of ${total}: ${text ? oneLine(text, 60) : ""}`.trim());
    setTimeout(() => {
      const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    }, 0);
  };
  // Hear live sessions calmly (Labs, voice.ts): other people's changes to the board are told through one calm voice, and
  // Recently said can take the keyboard to the card a line is about (its lane first, on a narrow window).
  const voiceOn = useVoiceLab();
  const [recentOpen, setRecentOpen] = useState(false);
  useBoardVoice(board, me, { ready: loaded, veiled });
  const goToCard = (id: string) => {
    const lane = board.lanes.findIndex((l) => l.cards.some((c) => c.id === id));
    if (narrow && lane >= 0) showLane(lane);
    setTimeout(() => {
      const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      el?.focus();
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    }, 0);
  };
  // Waiting for you (waitingFor.ts): when this person last had the session open, for the list; and, opened from a row there that
  // says something waits, that card or comment is shown first (landing.ts).
  useLooked(ready ? room.scope.key : undefined, opening.session, rs.entries);
  // What it came to, for its row in Mini's sidebar (cameTo.ts).
  useKeepCameTo({ scope: ready ? room.scope.key : undefined, session: opening.session, entries: rs.entries, kind, me: me.id });
  const [landing] = useState(() => takeLanding(opening.session));
  const light = (id: string) => setPulse((p) => ({ id, n: (p?.n ?? 0) + 1 }));
  // A card may stand behind a search, or in a closed stack.
  const uncover = (card: string | undefined) => { const top = card && stacks?.under.get(card); setFind(NO_FIND); if (top) setOpenStacks((was) => new Set(was).add(top)); };
  useLanding({ to: landing, ready, board, narrow, showLane, lanesRef, light, before: () => { if (landing && "card" in landing) uncover(landing.card); } });
  // The next card this person was asked to look at (askLook.ts).
  useLanding({ to: looks.to, ready, board, narrow, showLane, lanesRef, light, before: () => { if (looks.to && "card" in looks.to) uncover(looks.to.card); } });
  // A link to one card, from another app: found again behind a search or in a closed stack, or said to be gone.
  useLanding({
    to: land ?? null, ready, board, narrow, showLane, lanesRef, light,
    before: () => uncover(land?.card),
    onDone: () => { if (land && room?.get(land.card)?.value.t !== "card") setNotice({ text: CARD_GONE, tone: "ok" }); onLanded?.(); },
  });
  const catchUpShown = catchUpOn && caught !== null && steps.length > 0;
  // Taken off the list by somebody while people are in it: once they leave, nobody would find it again.
  const [unlistedAway, setUnlistedAway] = useState(false), [relisting, setRelisting] = useState(false);
  useEffect(() => { if (!unlisted) setUnlistedAway(false); }, [unlisted]);
  const relist = () => {
    if (!unlisted || relisting) return;
    setRelisting(true);
    unlisted().then(() => setNotice({ text: BACK_ON_LIST, tone: "ok" }), failed(RELIST_FAILED)).finally(() => setRelisting(false));
  };
  // The one line above the board (topLine.ts); the slim "not started" line says here that it is one of them.
  const [startLine, setStartLine] = useState(false);
  const above = topLine({
    error: !!error, failed: notice?.tone === "error", draft: showDraft, offline, notice: !!notice, unlisted: !!unlisted && !unlistedAway,
    catchUp: room !== null && !loading && catchUpShown, lastTime: !!last.offer, doneOnBoard: !!doneCards && !doneAway, start: startLine,
  });
  // What's happening (Labs, ActivityLine.tsx): Creative's own `labsActivity` setting, followed live. Off, nothing is followed,
  // nothing is shared beyond what the session already shares, and the header is as it was.
  const [activityOn, setActivityOn] = useState(() => { try { return activityLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setActivityOn(activityLab(s))); } catch { return undefined; } }, []);
  const activity = useActivity({ on: activityOn, ready, entries, board, peers, live, me: me.id, mine: mineAnon, veiled });
  const writers = useMemo(() => (activityOn && !namesOff ? writersOf(rs.peers, me.id) : NO_WRITERS), [activityOn, namesOff, rs.peers, me.id]);
  const doingLaneTitle = useCallback((id: string) => lanes.find((l) => l.id === id)?.title, [lanes]);
  const tellDoing = useCallback((at: WritingAt | null) => onDoing?.(doingOf(at, doingLaneTitle) ?? null), [onDoing, doingLaneTitle]);
  // Names off: "Ben is writing" a moment before a card lands would say who wrote it, so it is neither shared nor shown.
  useWritingPresence(activityOn && !rs.readOnly && !namesOff, room, lanesRef, tellDoing);
  const boardCards = activityOn && ready ? cardIdsOf(board).size : null;
  useEffect(() => { if (boardCards !== null) onCards?.(boardCards); }, [boardCards, onCards]);
  useCardWriters(lanesRef, writers.cards);
  // A happening about a card brings that card into view (its lane first, on a narrow window) and lights it once.
  const showCard = useCallback((id: string) => {
    const lane = board.lanes.findIndex((l) => l.cards.some((c) => c.id === id));
    if (lane < 0) return;
    if (narrow) showLane(lane);
    setPulse((p) => ({ id, n: (p?.n ?? 0) + 1 }));
    setTimeout(() => {
      const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    }, 0);
  }, [board, narrow, showLane]);
  showSame.current = (id) => { uncover(id); showCard(id); };
  // From the recap (RecapGo.tsx): the same, found again behind a search or in a closed stack. One function for as long as the
  // session is open, so the recap is not drawn again for a change on the board it does not tell of.
  const recapCard = useRef<GoToCard>(() => {});
  const [recapLeft, setRecapLeft] = useState<RecapLeft | null>(null);
  recapCard.current = (id, row) => {
    if (!cards.has(id)) { setNotice({ text: CARD_GONE, tone: "ok" }); return; }
    const top = stacks?.under.get(id);
    if (found && !found.has(id)) setFind(NO_FIND);
    if (top) setOpenStacks((was) => new Set(was).add(top));
    showCard(id);
    setRecapLeft({ id, row });
  };
  const onRecapCard = useCallback<GoToCard>((id, row) => recapCard.current(id, row), []);
  const hasCard = useCallback((id: string) => cards.has(id), [cards]);
  // Follow the host: bring a card into sight, its lane first on a narrow window; the keyboard stays where it was.
  const leadShowCard = useCallback((id: string) => {
    const lane = board.lanes.findIndex((l) => l.cards.some((c) => c.id === id));
    if (narrow && lane >= 0) showLane(lane);
    setTimeout(() => {
      const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    }, 0);
  }, [board.lanes, narrow, showLane]);
  const cardText = useCallback((id: string) => { const t = cards.get(id)?.card.text; return t ? oneLine(t, 60) : undefined; }, [cards]);
  // A card this person moves to another lane is followed there, so it does not vanish from sight.
  useEffect(() => {
    if (!narrow || !landed.follow) return;
    const c = cards.get(landed.follow);
    const i = c ? board.lanes.findIndex((l) => l.lane.id === c.card.lane) : -1;
    if (i >= 0) showLane(i);
    // Only when a new card is followed, not on every board change.
  }, [landed.follow, narrow]);
  const [laneUid] = useState(() => `creative-lanes-${++laneSeq}`);
  // On a phone, a card being edited here that someone else moves to a lane not shown stays in the lane shown, so the
  // person keeps the draft, the keyboard and their place; one quiet line in the edit says where the card went. Closing
  // the edit lets it go there. Following it would switch the lane under someone typing; a wide screen shows every lane.
  const shownLane = narrow ? board.lanes[at]?.lane.id : undefined;
  const prevLanes = useRef<Map<string, string>>(new Map());
  const keptHere = held.current;
  for (const [id, lane] of keptHere) {
    const c = cards.get(id);
    if (!edits.current.has(id) || !c || c.card.lane === lane || lane !== shownLane) keptHere.delete(id);
  }
  if (shownLane !== undefined) {
    for (const id of edits.current.keys()) {
      const c = cards.get(id);
      if (c && !keptHere.has(id) && c.card.lane !== shownLane && prevLanes.current.get(id) === shownLane) keptHere.set(id, shownLane);
    }
  }
  prevLanes.current = new Map([...cards].map(([id, c]) => [id, c.card.lane] as const));
  const heldKey = [...keptHere].map(([id, lane]) => `${id}:${lane}`).join(",");
  const lanesShown = useMemo(() => {
    if (keptHere.size === 0) return { lanes: board.lanes, away: NO_AWAY };
    const away = new Map<string, string>();
    const lanes = board.lanes.map((l) => {
      const gone = l.cards.filter((c) => keptHere.has(c.id));
      let list = gone.length > 0 ? l.cards.filter((c) => !keptHere.has(c.id)) : l.cards;
      for (const [id, lane] of keptHere) {
        if (lane !== l.lane.id) continue;
        const c = cards.get(id)!;
        away.set(id, laneOptions.find((o) => o.value === c.card.lane)?.label ?? c.card.lane);
        const i = dropIndex(list, c, order === "votes");
        list = [...list.slice(0, i), c, ...list.slice(i)];
      }
      return list === l.cards ? l : { ...l, cards: list };
    });
    return { lanes, away };
  }, [board, heldKey, laneOptions, order]);
  // While someone looks for a card, each lane holds the ones that match, and any being edited here, so a draft stays open.
  const lanesFound = useMemo(() => !found ? lanesShown.lanes
    : lanesShown.lanes.map((l): LaneView => ({ lane: l.lane, cards: l.cards.filter((c) => found.has(c.id) || edits.current.has(c.id)) })), [lanesShown, found]);
  // The cards selected here, of those on screen: one a search hides or a closed stack covers is not acted on.
  lanesOnScreen.current = () => (found || !stacks ? lanesFound : lanesFound.map((l) => ({ lane: l.lane, cards: [...laneWithStacks(l.cards, stacks, openStacks)] })));
  const picked = useMemo(() => (loading ? [] : pickedCards(picks, lanesOnScreen.current())), [picks, lanesFound, stacks, openStacks, found, loading]);
  pickedNow.current = picked;
  const pickedIds = useMemo(() => (picked.length > 0 ? new Set(picked.map((c) => c.id)) : undefined), [picked]);
  useEffect(() => { if (picks.ids.size > 0) setSaid(pickedSaid(pickedNow.current.length)); }, [picks]);
  const unpick = useCallback(() => { setPicks(NO_PICKS); setSaid("Nothing is selected"); }, []);
  const picking = picked.length > 0;
  // Where they can go: not a lane that all of them are in already.
  const lanesToGo = useMemo(() => laneOptions.filter((o) => picked.some((c) => laneOf(c.card, kind, lanes).id !== o.value)), [laneOptions, picked, kind, lanes]);
  // Copy to another session (copyCards.ts): the selected cards, in the order they have here, as one step with one Undo.
  const copyTo = useMemo(() => (picking ? copyTargets(sessions, opening.session) : []), [picking, sessions, opening.session]);
  const copying = useRef(false);
  const copyToSession = (to: CopyTarget) => {
    const r = room, going = pickedNow.current;
    if (!r || going.length === 0 || copying.current) return;
    copying.current = true;
    setSaid("");
    const scope = r.scope.key, words = cardsText(going.length), days = whensOf(entries), what = `${words} could not be copied to ${to.title}`;
    let made: Copied[] = [];
    void track(inSession(mini.collab, scope, to.session, (o) => {
      made = copiesOf(going, to.kind, me, Date.now(), undefined, cardDetails, cardSizes, o.entries(), days);
      return o.batch(made.flatMap((m) => [{ op: "set" as const, id: m.id, value: m.card as Item }, ...(m.more ?? [])]));
    })).then(() => {
      if (ctxRef.current.room !== r) return;
      setNotice((n) => (n?.tone === "ok" || n?.what === what ? null : n));
      offerUndo(r, {
        text: `${words} copied to ${to.title}`, items: [], failed: `The cards were not taken off ${to.title}`,
        ...(onOpenSession ? { open: { label: `Open ${to.title}`, run: () => onOpenSession(to.session) } } : {}),
        restore: () => inSession(mini.collab, scope, to.session, async (o) => {
          const { ops, kept } = untouched(o, made, me.id);
          if (ops.length > 0) await o.batch(ops);
          if (kept > 0) setNotice({ text: listKept(kept), tone: "ok" });
          else setSaid(`${words} taken off ${to.title}`);
          return ops.length > 0;
        }),
      });
    }, failed(what)).finally(() => { copying.current = false; });
  };
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || typingIn(e.target) || draggingRef.current || overlayOpen()) return;
      e.preventDefault();
      unpick();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [picking, unpick]);
  // Enter in the search goes to the first card found; with one lane at a time, to the first lane that has one if this has none.
  const goToFound = () => {
    const first = lanesFound.findIndex((l) => l.cards.length > 0);
    if (first < 0) return;
    if (narrow && !lanesFound[at]?.cards.length) showLane(first);
    setTimeout(() => lanesRef.current?.querySelector<HTMLElement>("section.lane:not([hidden]) .card[data-card]")?.focus(), 0);
  };

  // For people who are not the host: when the host puts another card on screen, say so once in the status line, and
  // on a narrow screen bring the stage into sight if it has scrolled away. Focus stays where it was (the add field);
  // someone part way through writing a card keeps it in sight, and the card's "On screen" tag says it instead.
  const stageBox = useRef<HTMLElement | null>(null);
  const heardSpot = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!ready || !running) { heardSpot.current = undefined; return; }
    const before = heardSpot.current;
    heardSpot.current = stageId;
    // What was already on screen when the board loaded is not news, nor is the stage going quiet.
    if (before === undefined || stageId === null || stageId === before || canShow) return;
    // Full view reads the new card out itself; the stage has no live region, so this line is the one that says it.
    const text = full ? "" : shownCard ? `${ON_SCREEN_SAID} ${oneLine(shownCard.text, 60)}` : ON_SCREEN_SAID;
    setSaid("");
    const t = setTimeout(() => setSaid(text), 0);
    const el = stageBox.current;
    if (narrow && el && !writing()) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    }
    return () => clearTimeout(t);
  }, [stageId, ready, running]);

  // The session starting or ending is said once in the status line, to everyone: the bar and the start section change
  // without a word otherwise. Opening the board on a session that is already running or over is not news.
  // The phase is read from the live session itself: the board's copy of it can lag a render behind a new live session.
  // The line is set a moment after the status is emptied, so the same words said again are heard again; a later render
  // must not cancel that, so the timer is only dropped by the next announcement or when the screen goes.
  const heardPhase = useRef<{ live: LiveSession; phase: string } | undefined>(undefined);
  const phaseSay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(phaseSay.current), []);
  useEffect(() => {
    const phase = ready && live ? live.snapshot()?.phase ?? "idle" : undefined;
    if (!live || phase === undefined) { heardPhase.current = undefined; return; }
    const before = heardPhase.current?.live === live ? heardPhase.current.phase : undefined;
    heardPhase.current = { live, phase };
    if (before === undefined || before === phase || phase === "idle") return;
    clearTimeout(phaseSay.current);
    setSaid("");
    phaseSay.current = setTimeout(() => setSaid(phase === "live" ? SESSION_STARTED_SAID : SESSION_ENDED_SAID), 0);
  }, [running, ended, ready, live]);

  // A session that went live before may have ended with someone holding the floor, everyone following the host or its plan half way.
  // Those were of that time: this one starts with the floor free, nobody led, and the same plan at its beginning.
  const beginLive = useCallback(() => {
    const { room: r, live: lv, me: self } = ctxRef.current;
    if (r && !r.readOnly && lv?.snapshot()?.canStart) {
      const all = r.entries(), now = roomNow(), had = { floor: floorOf(all), lead: leadOf(all), plan: planOf(all) };
      const ops = [
        ...(had.floor?.who ? [{ op: "set" as const, id: FLOOR_ID, value: handedBack(had.floor, self, now) }] : []),
        ...(had.lead?.on ? [{ op: "set" as const, id: LEAD_ID, value: leading(had.lead, false, self, now) }] : []),
        ...(had.plan && had.plan.now >= 0 ? [{ op: "set" as const, id: PLAN_ID, value: goTo(had.plan, -1, self, now) }] : []),
      ];
      // The session starts without it too: whoever hosts can take the floor back and move the plan as before.
      if (ops.length > 0) track(r.batch(ops)).catch(() => {});
    }
    return lv?.start({ title: opening.title, kind: opening.kind });
  }, [track, opening.title, opening.kind]);
  const start = useCallback(() => host(beginLive(), START_FAILED), [host, beginLive]);

  // A start that failed says so in the place of the "not started" line, so that notice holds its button; it goes once the start is made.
  const [startingAgain, setStartingAgain] = useState(false);
  const startAgain = (e: MouseEvent) => {
    const button = e.currentTarget as HTMLElement, had = document.activeElement === button;
    const made = startingAgain ? undefined : beginLive();
    if (!made) return;
    setStartingAgain(true);
    made.then((r) => { if (r.ok) setNotice((n) => (n?.text === START_FAILED ? null : n)); }, () => {});
    void host(made, START_FAILED)?.finally(() => { setStartingAgain(false); if (had) setTimeout(() => { if (button.isConnected && focusLost()) button.focus({ preventScroll: true }); }, 0); });
  };

  // The voting rules are one entry of the room, written whole: the last person to set them wins.
  const setRules = useCallback((next: VoteRules) => {
    const { room: r, me: self } = ctxRef.current;
    if (!r) return;
    track(r.update(RULES_ID, { t: "rules", votes: next.votes, hidden: next.hidden, by: self, at: Date.now() }))
      .then(() => retried(RULES_ID, RULES_FAILED), failed(RULES_FAILED, RULES_ID));
  }, [failed, retried, track]);
  const showVotes = useCallback(() => setRules({ ...ctxRef.current.rules, hidden: false }), [setRules]);
  // Your own lanes (LaneEdit.tsx): for whoever runs the session, and not while looking back.
  const cardsInLane = useCallback((id: string) => lastBoard.current?.lanes.find((l) => l.lane.id === id)?.cards.length ?? 0, []);
  const laneFree = useCallback((id: string) => laneLocks.get(id)?.free !== false, [laneLocks]);
  const sayNotice = useCallback((text: string) => setNotice({ text, tone: "ok" }), []);
  const laneTools = useLaneTools({ on: canRun && !rewinding, room, kind, layout, me, cardsIn: cardsInLane, isFree: laneFree, track, failed, offerUndo, dropUndo, notice: sayNotice, said: setSaid });
  const laneDrag = useLaneDrag(laneTools);
  // Read once the board is drawn; one lane at a time has its own way in (LaneSwitch.tsx).
  useLaneSlide(lanesRef, narrow || !ready ? "" : lanes.map((l) => l.id).join(" "));
  const [lanesOpen, setLanesOpen] = useState(false);
  const openLanes = useCallback(() => setLanesOpen(true), []);
  // Where a new lane is being named; null while none is. Once it is on the board, the keyboard goes to its add field.
  const [makingLane, setMakingLane] = useState<number | null>(null);
  const laneAdded = useCallback((id: string) => {
    setMakingLane(null);
    setTimeout(() => {
      const el = lanesRef.current?.querySelector<HTMLElement>(`section.lane[data-lane="${CSS.escape(id)}"]`);
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
      el?.querySelector<HTMLElement>(".lane-add textarea")?.focus({ preventScroll: true });
    }, 0);
  }, []);
  const openWrapUp = useCallback(() => setWrapOpen(true), []);
  // What the live layer kept of the session that ended: who hosted it and when it started and ended.
  // Make a report… (ReportDialog.tsx): the board as Copy summary reads it, with the same words beside it, drawn again as it changes.
  const reportSource = (): ReportSource => {
    const read = readBoard(), lanes = read.lanes.map((l) => l.lane), says = live?.snapshot()?.state;
    const start = says?.startedAt, end = says?.endedAt;
    return {
      title: opening.title, kind, board: veiled ? veil(read) : read, veiled, entries,
      day: heldDay(), ...(start && end ? { ran: end - start } : {}), host: says?.host ?? null,
      namesOff, faceDown: down.length, open: stillOpen, answers: answerLines(answers.q.answers), tasks: outcomes, details: cardDetails, sizes: cardSizes,
      actions: actionsNow.current, timeline: timelineNow.current, sealed: agreementNow.current.sealed, weighed: decideOn, themes: themesNow.current,
      parked: ticketsNow.current.map((t) => ({ id: t.id, card: t.card, lane: laneTitle(lanes, t.card.lane) })),
      looking: stillLooking(looks.value.looks, cardWords), next: nextLine(plans.followUps),
    };
  };
  const liveEnd = wrapOpen ? (live?.snapshot()?.state ?? null) : null;
  // The wrap-up's Copy as a checklist: like Copy summary, says nothing when another copy or another room overtook it.
  const copyWrap = async (text: string): Promise<boolean | null> => {
    if (!room || !canCopy()) return null;
    const scope = room.scope.key, attempt = ++copyRequest.current;
    const current = () => copyRequest.current === attempt && ctxRef.current.room === room && canCopy() && mini.collab.scope().key === scope;
    const ok = await copyText(text, current);
    return current() ? ok : null;
  };
  // Writing round (Labs): one entry of the room, written whole. Whoever runs the session starts it for everyone, and
  // finishing it early writes it again with an end of now.
  const setRound = useCallback((next: Round) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    track(endingOnce(r.update(ROUND_ID, next), next, () => roundOf(r.entries()))).then(() => retried(ROUND_ID, ROUND_FAILED), failed(ROUND_FAILED, ROUND_ID));
  }, [failed, retried, track]);
  // The end of the session is the end of its writing round and its tables too: whoever ended it finishes them, so the recap that opens
  // for everyone has every card, and not only the ones each person could see until then.
  const ranLive = useRef<LiveSession | null>(null);
  useEffect(() => {
    const s = ready && live ? live.snapshot() : undefined, before = ranLive.current;
    ranLive.current = s?.phase === "live" ? live : null;
    if (!s || !live || before !== live || s.phase !== "ended" || s.state?.host.id !== s.me.id) return;
    const { room: r, me: self } = ctxRef.current;
    if (!r || r.readOnly) return;
    if (roundLive && round) setRound(finished(round, self, roomNow()));
    if (bo.live && bo.b) writeBreakout(BREAKOUT_ID, bringTablesBack(bo.b, self, roomNow()), BREAKOUT_FAILED);
  }, [running, ended, ready, live]);
  const setPlan = useCallback((next: Plan) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    track(r.update(PLAN_ID, next)).then(() => retried(PLAN_ID, PLAN_FAILED), failed(PLAN_FAILED, PLAN_ID));
  }, [failed, retried, track]);
  const setLead = useCallback((next: Lead) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    track(r.update(LEAD_ID, next)).then(() => retried(LEAD_ID, LEAD_FAILED), failed(LEAD_FAILED, LEAD_ID));
  }, [failed, retried, track]);
  const setFloor = useCallback((next: Floor) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    track(r.update(FLOOR_ID, next)).then(() => retried(FLOOR_ID, FLOOR_FAILED), failed(FLOOR_FAILED, FLOOR_ID));
  }, [failed, retried, track]);
  const setLook = useCallback((look: LookId) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    track(r.update(LOOK_ID, newLook(look, ctxRef.current.me, Date.now()))).then(() => retried(LOOK_ID, LOOK_FAILED), failed(LOOK_FAILED, LOOK_ID));
  }, [failed, retried, track]);
  const startRound = (minutes: number) => setRound(newRound(minutes, ctxRef.current.me, roomNow()));
  // Breakout groups (Labs): the breakout is one entry written whole by whoever runs the session; a person moving to a
  // table writes their own entry.
  const [boSetup, setBoSetup] = useState(false);
  const writeBreakout = useCallback<BreakoutWrite>((id, value, failure) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    const write: Promise<unknown> = r.update(id, value);
    track<unknown>(value.t === "breakout" ? endingOnce(write, value, () => breakoutOf(r.entries())) : write).then(() => retried(id, failure), failed(failure, id));
  }, [failed, retried, track]);
  // Names off (Labs): one entry of the room, written whole by whoever runs the session. Turning names off first stops
  // sharing which card this person is looking at; everyone else's Creative does the same as soon as it sees the change.
  const setNames = useCallback((off: boolean) => {
    const { room: r, me: self, live: lv } = ctxRef.current;
    if (!r || r.readOnly) return;
    if (off) lv?.lookAt(null);
    track(r.update(NAMES_ID, { t: "names", off, by: self, at: Date.now() })).then(() => retried(NAMES_ID, NAMES_FAILED), failed(NAMES_FAILED, NAMES_ID));
  }, [failed, retried, track]);
  // Whenever names go off or come back on, whoever made the change, everyone here hears it once; opening a session whose
  // names are already off says nothing (the pill shows it).
  const namesSeen = useRef<boolean | null>(null);
  useEffect(() => {
    if (!ready) { namesSeen.current = null; return; }
    if (namesOff) live?.lookAt(null);
    if (namesSeen.current !== null && namesSeen.current !== namesOff) setSaid(namesOff ? NAMES_OFF_SAID : NAMES_ON_SAID);
    namesSeen.current = namesOff;
  }, [namesOff, ready, live]);
  // Session helper (Labs, helper.ts): invited from More, it then keeps its own line above the board.
  const helperOn = useHelperLab();
  const helper = useMemo(() => (helperOn ? helperOf(rs.entries) : null), [helperOn, rs.entries]);
  const inviteHelper = () => {
    const { room: r, me: self } = ctxRef.current;
    if (r) track(r.update(HELPER_ID, helperInvite(self, Date.now()))).catch(failed("The helper was not invited"));
  };
  const here = useMemo(() => peers.map((p) => p.id), [peers]);
  // Action items (Labs, ActionStamps.tsx): any card can become one, with who does it and by when; they go to Tasks.
  const actionsOn = useActionItemsLab();
  const herePeople = useMemo(() => peers.flatMap((p) => (p.id && p.name ? [{ id: p.id, name: p.name }] : [])), [peers]);
  const actionItems = useActionItems({ on: actionsOn && room !== null, room, entries: rs.entries, cards, me, here: herePeople, hues, kind, readonly: rs.readOnly, ended, tasks: cardTasks.value, making: cardTasks.many });
  actionsNow.current = actionItems?.actions ?? [];
  // The cards by when they happen, in place of the lanes (Timeline.tsx, useTimeline.ts).
  const timeline = useTimeline({
    room, entries: rs.entries, board, me, here: herePeople, hues, readonly: !writable, namesOff, tasks: cardTasks.value,
    track, failed, offerUndo, dropUndo, said: setSaid, tell: (text) => setNotice({ tone: "ok", text }),
  });
  // With Everyone's pointers on (Labs), P points at a card; the timeline is then opened from More.
  const pointersOn = usePointersLab(), pointing = pointersOn && live !== null;
  const timelineView = useTimelineOpen(opening.session, timeline, room !== null && !loading && !rewinding, pointing);
  timelineNow.current = worthTelling(timeline.rows);
  timelineHide.current = timelineView.hide;
  timelineOpen.current = () => timelineView.show();
  const timelineShow = timelineView.show, timelineHues = timeline.hues, timelineRecap = useMemo(() => {
    const rows = worthTelling(timeline.rows);
    return rows.length > 0 ? { rows, hues: timelineHues, today: timeline.today, open: () => { timelineShow(); } } : null;
  }, [timeline.rows, timelineHues, timeline.today, timelineShow]);
  // Every card, part by part: the recap itself shows the first few of each and opens the rest in place. A card that is an action item is told of there.
  const actionList = actionItems?.actions;
  const recapParted = useMemo(() => recapGroups(recapParts(kind, board, { open: stillOpen, told: new Set(actionList?.map((a) => a.card)) }), answerLines(answers.q.answers), detailLinesOf), [kind, board, stillOpen, answers.q, actionList, detailLinesOf]);
  // Present a board (Labs, present.ts): the host picks a path through the board and walks the room through it. The show is
  // one entry of the room, written whole at each move; each stop is also put on screen, so people with the lab off see it.
  const presentOn = usePresentLab();
  const show = useMemo(() => (presentOn ? showOf(rs.entries) : null), [presentOn, rs.entries]);
  const [pathOpen, setPathOpen] = useState(false);
  const saveShow = useCallback((next: Show, spotOn: string | null) => {
    const { room: r, live: lv } = ctxRef.current;
    if (!r) return;
    track(r.update(SHOW_ID, next)).then(() => retried(SHOW_ID, SHOW_FAILED), failed(SHOW_FAILED, SHOW_ID));
    host(lv?.spotlight(spotOn));
  }, [failed, retried, track, host]);
  const startPresenting = (stops: Stop[]) => {
    setPathOpen(false);
    const first = stops[0];
    const v = first ? viewOf(first, board, stacks, stackNames) : null;
    saveShow(startShow(stops, ctxRef.current.me, Date.now()), v?.spot ?? null);
  };
  // Warm-ups (Labs): the warm-up is one entry, written whole; each answer is its person's own entry, so nobody's answer
  // can overwrite another's. The result card has an id of its own warm-up, so landing it twice writes one card.
  const setWarm = useCallback((next: Warmup) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    track(endingOnce(r.update(WARMUP_ID, next), next, () => warmupOf(r.entries()))).then(() => retried(WARMUP_ID, WARM_FAILED), failed(WARM_FAILED, WARMUP_ID));
  }, [failed, retried, track]);
  // Everyone else here now, by name: an idea sprint's goal is sized to them, and Pass the pen goes round them.
  const warmHere = useMemo(() => peers.filter((p) => p.id && p.id !== me.id && !looking.has(p.id)).map((p) => ({ id: p.id, name: p.name })), [peers, me.id, looking]);
  const warmOfferPeople = useMemo(() => [...new Map(peers.filter((p) => p.id && p.id !== me.id).map((p) => [p.id, { id: p.id, name: p.name, hue: p.hue }])).values()], [peers, me.id]);
  const startWarm = useCallback((game: Game, ask: string, options: string[]) => {
    setWarmDealing(null);
    setWarm(newWarmup(game, ask, options, ctxRef.current.me, roomNow(), warmKey(Math.random(), Math.random()), warmHere));
  }, [setWarm, warmHere]);
  const finishWarm = useCallback(() => { if (warm) setWarm(finishedWarm(warm, ctxRef.current.me, roomNow())); }, [warm, setWarm]);
  const answerWarm = useCallback((a: WarmGive) => {
    const { room: r, me: self } = ctxRef.current;
    if (!r || !warm) return;
    // A line of Pass the pen is kept under its turn, so each line its writer gives is an entry of its own.
    const id = answerId(warm.key, self.id, "n" in a ? a.n : undefined);
    track(r.update(id, { t: "warm", key: warm.key, ...a, by: self, at: roomNow() }))
      .then(() => retried(id, WARM_ANSWER_FAILED), failed(WARM_ANSWER_FAILED, id));
  }, [warm, failed, retried, track]);
  const landWarm = useCallback(() => {
    const { room: r, me: self } = ctxRef.current;
    if (!r || !warm || warm.landed) return;
    const now = roomNow();
    track(r.batch([
      { op: "set" as const, id: resultCardId(warm.key), value: resultCard(warm, warmAnswers, kind, self, now) },
      { op: "set" as const, id: WARMUP_ID, value: landedWarm(warm, now) },
    ])).then(() => retried(WARMUP_ID, WARM_LAND_FAILED), failed(WARM_LAND_FAILED, WARMUP_ID));
  }, [warm, warmAnswers, kind, failed, retried, track]);
  // The result goes on the board by itself a moment after the warm-up ends, so a late answer still counts: by whoever
  // started it, or, if they have gone, a little later by whoever runs the session now.
  const landNow = useRef(landWarm);
  landNow.current = landWarm;
  const warmOver = warm !== null && !warmLive && roomNow() >= warmEnd;
  // One that nobody answered has no result, so it leaves no card behind.
  const warmGave = warmAnswers.length > 0;
  useEffect(() => {
    if (!ready || !warm || !warmOver || !warmGave || warm.landed || rs.readOnly || roomNow() > warmEnd + RESULT_MS) return;
    const starter = warm.by.id === me.id;
    if (!starter && !canRun) return;
    const t = setTimeout(() => landNow.current(), Math.max(0, warmEnd + (starter ? LATE_MS : LATE_MS * 3) - roomNow()));
    return () => clearTimeout(t);
  }, [ready, warm, warmEnd, warmOver, warmGave, rs.readOnly, me.id, canRun]);
  // A warm-up starting or ending is said once to everyone. One already on or over when the board loaded is not news.
  const heardWarm = useRef<{ key: string; live: boolean } | null>(null);
  useEffect(() => {
    if (!ready || !warmLabOn) { heardWarm.current = null; return; }
    // A session with no warm-up yet: the first one to start is news.
    if (!warm) { heardWarm.current ??= { key: "", live: false }; return; }
    const before = heardWarm.current;
    heardWarm.current = { key: warm.key, live: warmLive };
    if (!before || (before.key === warm.key && before.live === warmLive)) return;
    if (before.key !== warm.key && !warmLive) return;
    const text = warmLive ? startedText(warm) : warmOverText(warm, warmAnswers);
    setSaid("");
    const t = setTimeout(() => setSaid(text), 0);
    return () => clearTimeout(t);
  }, [warm?.key, warmLive, ready, warmLabOn]);
  const finishRound = useCallback(() => {
    if (round) setRound(revealOn ? endSoon(round, ctxRef.current.me, roomNow()) : finished(round, ctxRef.current.me, roomNow()));
  }, [round, setRound, revealOn]);
  // Reveal together: when everyone here is done, one window (see finisherOf) ends the round on the shared count.
  const everyoneDone = revealOn && roundLive && allDone(drafters);
  useEffect(() => {
    const s = live?.snapshot(), host = s?.phase === "live" ? s.state?.host.id : undefined;
    if (!everyoneDone || !round || !canRun || finisherOf(drafters, round, host) !== me.id) return;
    if (round.ends - roomNow() <= COUNT_MS + 250) return;
    setRound(endSoon(round, ctxRef.current.me, roomNow()));
  }, [everyoneDone, round, canRun, me.id]);
  // Rewind: opens at the start of the session, so Play or the arrow keys walk it forward from the first card.
  const openRewind = () => {
    const now = Date.now();
    const s0 = spanOf(entries, now);
    if (!s0) return;
    setRewind({ opened: now, at: s0.from, focus: true });
    setSaid(REWIND_SAID);
  };
  const moveRewind = useCallback((at: number) => setRewind((r) => (r ? { ...r, at, focus: false } : r)), []);
  const closeRewind = useCallback(() => {
    setRewind(null);
    setSaid(NOW_SAID);
    screen.current?.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]')?.focus();
  }, []);
  // Parking lot (Labs): a ticket comes back into its lane, the way it went; Surprise me picks one at random.
  const bringBack = useCallback((t: Ticket) => {
    const r = ctxRef.current.room;
    if (!r || r.readOnly) return;
    setSaid("");
    const lane = laneTitle(lanesNow.current, t.card.lane);
    track(r.batch([{ op: "del" as const, id: parkId(t.id) }]))
      .then(() => { retried(t.id, BACK_FAILED); setSaid(backSaid(t, lane)); }, failed(BACK_FAILED, t.id));
  }, [track, retried, failed]);
  // Agree together (Labs): this person agrees or takes it back; whoever runs the session decides or takes the card off.
  const agree = useCallback((yes: boolean) => {
    const { room: r, me: self } = ctxRef.current;
    const on = agreementNow.current.call;
    if (!r || r.readOnly || !on) return;
    const id = agreeId(on.id, self.id);
    setSaid("");
    track(r.batch([yes ? { op: "set" as const, id, value: { t: "agree" as const, card: on.id, by: self, at: Date.now() } } : { op: "del" as const, id }]))
      .then(() => { retried(on.id, AGREE_FAILED); setSaid(yes ? "You agree." : "You took your agreement back."); }, failed(AGREE_FAILED, on.id));
  }, [track, retried, failed]);
  const dropCall = useCallback(() => {
    const r = ctxRef.current.room;
    const { call: on, agreed } = agreementNow.current;
    if (!r || r.readOnly || !on) return;
    setSaid("");
    track(r.batch([{ op: "del" as const, id: CALL_ID }, ...agreed.map((p) => ({ op: "del" as const, id: agreeId(on.id, p.id) }))]))
      .then(() => { retried(on.id, CALL_FAILED); setSaid("The card is off the table."); }, failed(CALL_FAILED, on.id));
  }, [track, retried, failed]);
  const decide = useCallback(() => {
    const { room: r, me: self } = ctxRef.current;
    const { call: on, agreed } = agreementNow.current;
    if (!r || r.readOnly || !on || agreed.length === 0) return;
    const with_ = agreed.slice(0, SEALED_MAX);
    const to = decidedLane(lanesNow.current);
    const v = cardsNow.current.get(on.id);
    setSaid("");
    track(r.batch([
      { op: "set" as const, id: sealedId(on.id), value: { t: "sealed" as const, card: on.id, with: with_, by: self, at: Date.now() } },
      { op: "del" as const, id: CALL_ID },
      ...agreed.map((p) => ({ op: "del" as const, id: agreeId(on.id, p.id) })),
    ])).then(async () => {
      retried(on.id, DECIDE_FAILED);
      // Moved as any move is: a stack goes with its top card, and a card moved out of a stack leaves it.
      if (to && v && v.card.lane !== to.id) {
        const st = stacksNow.current;
        const going = [v, ...(st.piles.get(v.id) ?? []).flatMap((id) => cardsNow.current.get(id) ?? [])];
        const ok = await Promise.all(going.map((c) => patchCard(c, { lane: to.id }, "The card was not moved")));
        if (st.under.has(v.id)) track(r.batch([{ op: "del" as const, id: stackId(v.id) }])).catch(failed(STACK_FAILED, v.id));
        setSaid(sealSaid(on.card.text, with_, ok[0] ? to.title : null));
      } else setSaid(sealSaid(on.card.text, with_, null));
    }, failed(DECIDE_FAILED, on.id));
  }, [track, retried, failed, patchCard]);
  const surprise = useCallback(() => {
    const t = drawOne(ticketsNow.current);
    if (t) bringBack(t);
  }, [bringBack]);
  const setGuide = useCallback((next: Guide) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    track(r.update(GUIDE_ID, next)).then(() => retried(GUIDE_ID, GUIDE_FAILED), failed(GUIDE_FAILED, GUIDE_ID));
  }, [failed, retried, track]);
  // A round starting or ending is said once to everyone. When it ends, the cards that were face down turn over into their
  // lanes one after another, in the order they were written (not under reduced motion). A round already on or over when
  // the board loaded is not news.
  const [turning, setTurning] = useState<ReadonlyMap<string, number>>(NO_TURN);
  const heardRound = useRef<{ live: boolean; down: readonly Down[] } | null>(null);
  useEffect(() => {
    // This is one pane's display setting, not a start or finish by the shared round's organizer.
    if (!ready || !roundLabOn) { heardRound.current = null; return; }
    const before = heardRound.current;
    heardRound.current = { live: roundLive, down };
    if (!before || before.live === roundLive) return;
    let text: string;
    if (roundLive && round) {
      const mins = Math.max(1, Math.round((round.ends - round.starts) / 60_000));
      text = `A writing round has started: ${minutesText(mins)}. Other people's cards stay face down until it ends.`;
    } else {
      text = overText(roundTally);
      if (before.down.length > 0 && motionLevel() === "full") setTurning(new Map(before.down.map((d, i) => [d.id, i])));
    }
    setSaid("");
    const t = setTimeout(() => setSaid(text), 0);
    return () => clearTimeout(t);
  }, [roundLive, ready, roundLabOn]);
  useEffect(() => {
    if (turning.size === 0) return;
    const t = setTimeout(() => setTurning(NO_TURN), TURN_MS);
    return () => clearTimeout(t);
  }, [turning]);
  // Hidden votes shown: the counts come in one card after another (not under reduced motion), and everyone hears it once.
  // Rules that were already set when the board loaded are not news.
  const [revealing, setRevealing] = useState(false);
  const heardRules = useRef<VoteRules | null>(null);
  useEffect(() => {
    if (!ready) { heardRules.current = null; return; }
    const before = heardRules.current;
    heardRules.current = rules;
    if (!before || before.hidden === rules.hidden) return;
    setSaid("");
    const t = setTimeout(() => setSaid(rules.hidden ? "Votes are hidden until they are shown." : "Votes are shown."), 0);
    if (!rules.hidden && motionLevel() === "full") setRevealing(true);
    return () => clearTimeout(t);
  }, [rules, ready]);
  // Sessions over days: when wrapping up starts and the plan lets the counts go, they come in the same way.
  const daysVeiled = useRef(false);
  useEffect(() => {
    const was = daysVeiled.current;
    daysVeiled.current = daysGate?.veil === true;
    if (was && !daysVeiled.current && !rules.hidden && motionLevel() === "full") setRevealing(true);
  }, [daysGate, rules.hidden]);
  useEffect(() => {
    if (!revealing) return;
    const t = setTimeout(() => setRevealing(false), REVEAL_MS);
    return () => clearTimeout(t);
  }, [revealing]);
  // The voting choices replace the menu rows. Returning from them keeps the keyboard on the Voting row.
  const [menuView, setMenuView] = useState<"main" | "more" | "voting" | "round" | "warmup">("main");
  /** The rows that open another view of the menu, and the view each was in: Back goes there, and the keyboard to that row. */
  const menuOpeners = { more: useRef<HTMLSpanElement>(null), voting: useRef<HTMLSpanElement>(null), round: useRef<HTMLSpanElement>(null), warmup: useRef<HTMLSpanElement>(null) };
  const menuParent = useRef<"main" | "more">("main");
  const menuLeft = useRef<keyof typeof menuOpeners | null>(null);
  const menuSwitched = useRef(false);
  useLayoutEffect(() => {
    if (!menuSwitched.current || !menu) return;
    menuSwitched.current = false;
    const from = menuLeft.current;
    menuLeft.current = null;
    const returned = from && menuOpeners[from].current?.closest<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)');
    (returned || document.querySelector<HTMLElement>('[role="menu"][aria-label="Session options"] button[role="menuitem"]:not(:disabled)'))?.focus();
  }, [menuView, menu]);
  const showMenuView = (v: typeof menuView) => () => {
    menuSwitched.current = true;
    menuLeft.current = v === "main" ? (menuView === "main" ? null : menuView) : v === "more" && menuView !== "main" && menuView !== "more" ? menuView : null;
    if (v !== "main" && v !== "more" && (menuView === "main" || menuView === "more")) menuParent.current = menuView;
    setMenuView(v);
  };
  const menuBack = () => showMenuView(menuParent.current)();
  const moreGroups = useMenuGroups("creative-session");
  // The keyboard shortcuts: `?` anywhere outside a field, or More. From the menu the sheet opens once the menu has handed
  // the keyboard back to More, so closing the sheet returns it there.
  const [keysOpen, setKeysOpen] = useState(false);
  const openKeys = useCallback(() => setKeysOpen(true), []);
  useHelpKey(openKeys);
  // The keyboard is never left on nothing: when what had it goes (the stage or Full view as the card leaves the screen,
  // a notice put away, a card deleted), it goes to the card that was on screen, else the lane's card, else its add field.
  const screen = useRef<HTMLElement | null>(null);
  // Hop in (hop.ts): opened from a row, a ticket or the starting-now bar, the screen grows out of what was pressed; when
  // it can't, the session slides in as before.
  const [hop] = useState(() => takeHop());
  const hopped = enter && hop !== null;
  useLayoutEffect(() => { if (hopped && !playHop(screen.current, hop)) screen.current?.classList.add("slide-in"); }, []);
  const lastStage = useRef<string | null>(null);
  if (stageId !== null) lastStage.current = stageId;
  // A card moved from its menu goes with the keyboard to its new lane; on a phone that lane is shown a render later,
  // so the card is remembered (followFocus) until it can take the keyboard.
  useEffect(() => {
    const follow = followFocus.current;
    if (follow === null) return;
    const { id } = follow;
    if (!follow.sure && !focusLost()) { followFocus.current = null; return; }
    const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
    if (!el) { followFocus.current = null; return; }
    if (el.closest("[hidden]")) return;
    followFocus.current = null;
    el.focus();
  });
  // Opened from the list: the row or button pressed there went with the list, so the keyboard starts at this session's title.
  useEffect(() => {
    if (enter && focusLost()) screen.current?.querySelector<HTMLElement>(".heading h1")?.focus({ preventScroll: true });
  }, []);
  useKeepFocus(screen, (lost) => {
    const lanes = lanesRef.current;
    const open = (el: HTMLElement | null | undefined) => (el && !el.closest("[hidden]") ? el : null);
    // Ending the session from the live bar, or the host ending it under the stage or Full view: the keyboard goes to the
    // recap, which opens for the end.
    if (lost.closest(".live-bar, .live-bar-group, .stage, .creative-focus") && ctxRef.current.live?.snapshot()?.phase === "ended") {
      const recap = screen.current?.querySelector<HTMLElement>(".recap-toggle");
      if (recap) { recap.focus({ preventScroll: true }); return; }
    }
    // A warm-up's box goes when its time is up or the pen moves on, often mid-word: on a card the next letters would vote,
    // move or label it, so the keyboard waits on the warm-up itself.
    const warmUp = lost.closest(".warm-say, .warm-change") && screen.current?.querySelector<HTMLElement>(".warm.on, .warm.over");
    if (warmUp) { warmUp.focus({ preventScroll: true }); return; }
    // A start that failed: the notice took the place of the slim line, with the button to try again.
    const again = lost.closest("section.start") && screen.current?.querySelector<HTMLElement>(".creative-notice[data-tone=danger] button");
    if (again) { again.focus({ preventScroll: true }); return; }
    const moved = (lost.closest(".card[data-card]") as HTMLElement | null)?.dataset.card;
    const home = moved ? lanes?.querySelector<HTMLElement>(`[data-card="${CSS.escape(moved)}"]`) : null;
    const stays = moved !== undefined && letGone.current.delete(moved);
    if (home?.closest("[hidden]") && !stays) { followFocus.current = moved ? { id: moved } : null; return; }
    const was = lost.closest(".stage, .creative-focus") && lastStage.current;
    const to = open(home)
      ?? (was ? open(lanes?.querySelector<HTMLElement>(`[data-card="${CSS.escape(was)}"]`)) : null)
      ?? open(lanes?.querySelector<HTMLElement>('section.lane:not([hidden]) .card[tabindex="0"]'))
      ?? open(lanes?.querySelector<HTMLElement>("section.lane:not([hidden]) .lane-add textarea"));
    to?.focus();
  });
  const laneOfCard = useCallback((id: string) => cards.get(id)?.card.lane, [cards]);
  // Everyone's pointers: what "look here" brings into view and what a screen reader hears.
  const showLaneId = useCallback((id: string) => { const i = board.lanes.findIndex((l) => l.lane.id === id); if (narrow && i >= 0) showLane(i); }, [board.lanes, narrow, showLane]);
  const pointNames = useMemo(() => ({ card: (id: string) => cards.get(id)?.card.text, lane: (id: string) => board.lanes.find((l) => l.lane.id === id)?.lane.title }), [cards, board.lanes]);
  const focusLabel = useCallback((id: string): string | null => {
    const c = cards.get(id);
    return c ? oneLine(c.card.text, 40) : null;
  }, [cards]);
  // Faces (Labs): a face card says whether the person hosts and which card they are on, read from the live session when shown.
  const faceInfo = useCallback((peer: CollabPeerLike): FaceInfo | null => {
    const who = live?.snapshot().people.find((p) => p.id === peer.id);
    if (!who) return null;
    return { host: who.host, looking: who.focus ? focusLabel(who.focus) : null };
  }, [live, focusLabel]);

  // Session commands (Labs, commands.ts and CommandBar.tsx): K opens a bar that reaches the session's own actions by
  // name, plus H, 1 to 5 and N. Every row calls an action this screen already has; the bar adds none.
  const commandsOn = useCommandsLab();
  const showPeopleNow = useRef(showPeople);
  showPeopleNow.current = showPeople;
  const [commandsAsked, setCommandsAsked] = useState(0);
  const reach = useCallback((id: string, then?: (el: HTMLElement) => void) => {
    const lane = board.lanes.findIndex((l) => l.cards.some((c) => c.id === id));
    if (lane < 0) return;
    if (narrow) showLane(lane);
    setPulse((p) => ({ id, n: (p?.n ?? 0) + 1 }));
    setTimeout(() => {
      const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      if (!el) return;
      el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
      el.focus({ preventScroll: true });
      then?.(el);
    }, 0);
  }, [board.lanes, narrow, showLane]);
  const laneField = useCallback((lane: string, focusCard: boolean) => {
    const i = board.lanes.findIndex((l) => l.lane.id === lane);
    const title = board.lanes[i]?.lane.title;
    if (i < 0 || !title) return;
    if (narrow) showLane(i);
    setTimeout(() => {
      const section = lanesRef.current?.querySelector<HTMLElement>(`section.lane[aria-label="${CSS.escape(title)}"]`);
      const to = (focusCard ? section?.querySelector<HTMLElement>('.card[tabindex="0"]') : null) ?? section?.querySelector<HTMLElement>(".lane-add textarea");
      to?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
      to?.focus({ preventScroll: true });
    }, 0);
  }, [board.lanes, narrow, showLane]);
  const commandDo = useMemo<CommandDo>(() => {
    const card = (id: string) => cardsNow.current.get(id);
    const withCard = (id: string, f: (c: CardView) => void) => { const c = card(id); if (c) f(c); };
    const liveNow = () => ctxRef.current.live;
    return {
      add: (lane, text) => { addHere(lane, text); laneField(lane, false); },
      goTo: (id) => reach(id),
      goToLane: (lane) => laneField(lane, true),
      addHere: (lane) => laneField(lane, false),
      vote: (id) => withCard(id, (c) => { reach(id); act.vote(c, true); }),
      label: (id, l) => withCard(id, (c) => { reach(id); act.label(c, l); }),
      move: (id, lane) => withCard(id, (c) => act.move(c, lane)),
      edit: (id) => reach(id, (el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: KEYS.edit, bubbles: true, cancelable: true }))),
      cardReact: (id, kind) => withCard(id, (c) => { reach(id); act.react(c, kind); }),
      react: (kind) => { if (liveNow()?.react(kind)) { setSaid(""); setTimeout(() => setSaid(`Sent ${REACT_TEXT[kind].name}`), 0); } },
      hand: (up) => { if (liveNow()?.raiseHand(up)) { setSaid(""); setTimeout(() => setSaid(up ? "Your hand is up" : "Your hand is down"), 0); } },
      timer: (n) => { void host(liveNow()?.setTimer(n)); },
      stopTimer: () => { void host(liveNow()?.clearTimer()); },
      start: () => { void start(); },
      show: (id) => act.show(id),
      wave: (id, name) => { const l = liveNow(); if (l) sendWave(l, id, name); },
      people: () => setPeople(!showPeopleNow.current),
      listPeople: () => showPeopleList(),
      bring: () => bring.open(),
      copy: () => { void handoffNow.current.copy(); },
      showVotes: () => showVotes(),
      board: () => { void handoffNow.current.putOnBoard(); },
      app: () => { void handoffNow.current.makeApp(null); },
      full: () => setFull((f) => !f),
      keys: () => openKeys(),
      round: (n) => setRound(newRound(n, ctxRef.current.me, roomNow())),
      finishRound: () => finishRound(),
    };
  }, [act, addHere, bring.open, finishRound, host, laneField, openKeys, reach, setRound, showPeopleList, showVotes, start]);
  const buildCommands = (query: string, from: string | null, recent: readonly string[]) => {
    const snap = live?.snapshot() ?? null;
    const asCard = (c: CardView): CommandCard => ({ id: c.id, text: c.card.text, lane: c.card.lane, by: writerOf(c.card), mine: c.mine, label: isLabel(c.card.label) ? c.card.label : null });
    const all = board.lanes.flatMap((l) => l.cards);
    const from_ = from ? cards.get(from) : undefined;
    const latest = (id: string) => all.filter((c) => c.card.by?.id === id).sort((a, b) => b.card.at - a.card.at)[0];
    const people: CommandPerson[] = (snap?.people ?? []).filter((p) => !p.me).map((p) => {
      const looking = p.focus ? cards.get(p.focus) : undefined;
      const last = looking ?? latest(p.id);
      return { id: p.id, name: p.name, hue: p.hue, hand: p.hand !== null, host: p.host, at: last ? asCard(last) : null, looking: looking !== undefined };
    });
    const world: CommandWorld = {
      lanes: board.lanes.map((l) => ({ id: l.lane.id, title: l.lane.title })),
      addLane: from_?.card.lane ?? board.lanes[narrow ? at : 0]?.lane.id ?? "",
      cards: all.map(asCard),
      card: from_ ? asCard(from_) : null,
      writable: writable && !ended,
      cardReacts: reactOn,
      live: live && snap ? { running: snap.phase === "live", canStart: snap.canStart, canControl: snap.canControl, hand: snap.me.hand, timer: !!snap.state?.timer, onScreen: snap.state?.spotlight ?? null } : null,
      people,
      wave: playOn && !!live,
      copy: copyable,
      showVotes: canRun && veiled,
      full: hasStage,
      peopleShown: showPeople,
      round: canRun && roundLabOn ? { on: roundLive, minutes: ROUND_MINUTES } : null,
    };
    return commandsFor(world, commandDo, query, recent);
  };
  const commandKeys: SessionKeys = running ? {
    hand: () => { const s = live?.snapshot(); if (s) commandDo.hand(!s.me.hand); },
    react: (kind) => commandDo.react(kind),
    ...(writable && !ended ? { add: (id: string) => { const c = cards.get(id); if (c) commandDo.addHere(c.card.lane); } } : {}),
  } : writable && !ended ? { add: (id: string) => { const c = cards.get(id); if (c) commandDo.addHere(c.card.lane); } } : {};

  // The rows of More, in the order they are drawn. A row that does not apply here is left out, not greyed. `rank` says which stay in
  // sight when there are more than ten (menuRows.tsx): what most people come for and what is running now, then the ways on, then the rest.
  const menuDo = (run: () => void) => () => { setMenu(null); run(); };
  const menuRows = (): MenuRow[] => {
    const others = peers.some((p) => p.id !== me.id);
    return rowsOf([
      bring.can && { key: "bring-in", rank: 1, row: <MenuItem icon="upload" shortcut={KEYS.bring.toUpperCase()} onClick={menuDo(() => { setTimeout(bring.open, 0); })}>{BRING_LABEL}</MenuItem> },
      copyable && { key: "copy", rank: 1, row: <MenuItem icon="copy" onClick={menuDo(() => { void copy(); })}>Copy summary</MenuItem> },
      canRun && rules.hidden && { key: "show-votes", rank: 1, row: <MenuItem icon="eye" onClick={menuDo(showVotes)}>{SHOW_VOTES}</MenuItem> },
      // What is running now, and its way out.
      canRun && roundLabOn && roundLive && { key: "round-end", rank: 1, row: <MenuItem icon="check" onClick={menuDo(finishRound)}>Finish the writing round</MenuItem> },
      canRun && bo.lab && bo.live && !!bo.b && { key: "groups-end", rank: 1, row: <MenuItem icon="users" onClick={menuDo(() => { if (bo.b) writeBreakout(BREAKOUT_ID, bringTablesBack(bo.b, ctxRef.current.me, roomNow()), BREAKOUT_FAILED); })}>Bring everyone back</MenuItem> },
      canRun && !!sizing.round.table && { key: "size-end", rank: 1, row: <MenuItem icon="check" onClick={menuDo(sizing.round.finish)}>{STOP_SIZING}</MenuItem> },
      canRun && warmLabOn && warmLive && { key: "warm-end", rank: 1, row: <MenuItem icon="check" onClick={menuDo(finishWarm)}>Finish the warm-up</MenuItem> },
      !!live && huddleOn && inHuddle(live) && { key: "huddle-end", rank: 1, row: <MenuItem icon="logout" onClick={menuDo(() => { if (live) leaveHuddle(live); })}>Leave the huddle</MenuItem> },
      // Where the session goes on.
      copyable && { key: "canvas", group: "keep", rank: 2, row: <MenuItem icon="grid" onClick={menuDo(() => { void putOnBoard(); })}>Put on a board</MenuItem> },
      copyable && { key: "app", group: "keep", rank: 2, row: <MenuItem icon="puzzle" onClick={menuDo(() => { void makeApp(null); })}>Make an app from this</MenuItem> },
      canCopy() && mayTask && { key: "task", group: "keep", rank: 2, row: <MenuItem icon={TASK_ICON} onClick={menuDo(() => { void addToTask(); })}>{ADD_TO_TASK}</MenuItem> },
      carryOn && canCopy() && { key: "take", group: "keep", rank: 2, row: <MenuItem icon="popout" onClick={menuDo(() => { void takeAway(null); })}>{TAKE_SHAPE}</MenuItem> },
      bringable && otherPlaces > 0 && { key: "bring", group: "keep", rank: 2, row: <MenuItem icon="plus" onClick={menuDo(() => setBringing(true))}>{BRING}</MenuItem> },
      toBuild.length > 0 && { key: "fan-out", group: "keep", rank: 2, row: <MenuItem icon="wand" onClick={menuDo(() => { void fanOutToBuilder(); })}>{fanOutLabel(toBuild.length)}</MenuItem> },
      !!live && { key: "people", rank: 1, row: <MenuItem icon="users" onClick={menuDo(() => setPeople(!showPeople))}>{showPeople ? "Hide people" : "Show people"}</MenuItem> },
      canRun && { key: "voting", rank: 1, row: <MenuItem icon="sliders" sub={rulesSummary(rules)} onClick={showMenuView("voting")}><span ref={menuOpeners.voting}>Voting</span></MenuItem> },
      // Running the session: what its host turned on in Labs.
      canRun && roundLabOn && !roundLive && { key: "round", group: "run", rank: 2, row: <MenuItem icon="edit" onClick={showMenuView("round")}><span ref={menuOpeners.round}>Writing round</span></MenuItem> },
      canRun && bo.lab && !(bo.live && bo.b) && { key: "groups", group: "run", rank: 2, row: <MenuItem icon="users" onClick={menuDo(() => setBoSetup(true))}>Breakout groups</MenuItem> },
      presentOn && canShow && board.cards > 0 && !show?.on && { key: "present", group: "run", rank: 2, row: <MenuItem icon="play" onClick={menuDo(() => setPathOpen(true))}>{PRESENT_LABEL}</MenuItem> },
      decideOn && !rs.readOnly && board.cards >= 2 && { key: "decide", group: "run", rank: 2, row: <MenuItem icon="columns" onClick={menuDo(() => setDecideAsk((n) => n + 1))}>Weigh up a choice</MenuItem> },
      canRun && warmLabOn && !warmLive && { key: "warm", group: "run", rank: 2, row: <MenuItem icon="zap" onClick={showMenuView("warmup")}><span ref={menuOpeners.warmup}>Warm up</span></MenuItem> },
      canRun && gamesOn && { key: "game", group: "run", rank: 2, row: <MenuItem icon="zap" onClick={menuDo(() => setGameSheet(true))}>Play a game</MenuItem> },
      canRun && (namesLabOn || namesOff) && { key: "names", group: "room", rank: namesOff ? 1 : 3, row: <MenuItem icon={namesOff ? "user" : "eyeoff"} disabled={!namesOff && !canTurnNamesOff(room)} sub={!namesOff && !canTurnNamesOff(room) ? NAMES_NEEDS_PORTAL : undefined} onClick={menuDo(() => setNames(!namesOff))}>{namesOff ? TURN_ON : TURN_OFF}</MenuItem> },
      calm.canCalm && !!live && { key: "calm", group: "room", rank: 2, row: <MenuItem icon="shield" onClick={menuDo(() => setCalmOpen(true))}>Keep the room calm</MenuItem> },
      canRun && overDaysOn && { key: "days", group: "run", rank: 3, row: <MenuItem icon="sunmoon" onClick={menuDo(() => { setTimeout(openOverDays, 0); })}>Run over days</MenuItem> },
      canRun && alongLabOn && { key: "along", group: "run", rank: 3, row: <MenuItem icon="flag" onClick={menuDo(() => setAlongSetup(true))}>{alongRunning ? "Edit the build-along" : "Run a build-along"}</MenuItem> },
      togetherOn && { key: "together", group: "run", rank: 3, row: <TogetherMenuRow kind={kind} onPick={() => setMenu(null)} /> },
      helperOn && !rs.readOnly && !helper && { key: "helper", group: "people", rank: 3, row: <MenuItem icon="wand" agent onClick={menuDo(inviteHelper)}>Invite the helper</MenuItem> },
      // The people here.
      !!live && playOn && others && { key: "wave", group: "people", rank: 3, row: <MenuItem icon="hand" onClick={menuDo(() => { if (live) sendWave(live, null); })}>Wave at everyone</MenuItem> },
      !!live && playOn && others && { key: "say", group: "people", rank: 3, row: <MenuItem icon="chat" onClick={menuDo(() => { if (live) setTimeout(() => openSay(live), 0); })}>Say something</MenuItem> },
      !!live && huddleOn && !inHuddle(live) && { key: "huddle", group: "people", rank: 2, row: <MenuItem icon="mic" onClick={menuDo(() => { if (live) joinHuddle(live); })}>Join the huddle</MenuItem> },
      !!live && (playOn || soundsOn) && { key: "sounds", group: "people", rank: 3, row: <MenuItem icon="speaker" check={soundsOn} onClick={menuDo(() => { setSoundOn(!soundsOn); setSaid(soundsOn ? "Sounds off" : "Sounds on"); })}>Play sounds</MenuItem> },
      // The cards as they are shown.
      (board.cards > 0 || timeline.rows.length > 0) && !rewinding && { key: "timeline", group: "board", rank: timelineNow.current.length > 0 ? 1 : 2, row: <MenuItem icon="cal" shortcut={pointing && !timelineView.open ? undefined : KEYS.timeline.toUpperCase()} check={timelineView.open} onClick={menuDo(() => { if (timelineView.open) closeMap(null); else timelineView.show(); })}>{TIMELINE}</MenuItem> },
      linksOn && board.cards > 1 && { key: "map", group: "board", rank: 2, row: <MenuItem icon="map" check={mapOpen} onClick={menuDo(() => setMapOpen(!mapOpen))}>{SHOW_MAP}</MenuItem> },
      sortOn && board.cards > 1 && { key: "find-groups", group: "board", rank: 2, row: <MenuItem icon="layers" check={findingGroups} onClick={menuDo(() => setFindingGroups(!findingGroups))}>Find groups</MenuItem> },
      sortOn && !!stacks && stacks.piles.size > 1 && { key: "stacks", group: "board", rank: 3, row: allStacksOpen
        ? <MenuItem icon="up" onClick={menuDo(() => { setOpenStacks(NONE); setSaid(foldedText(stacks.piles.size)); })}>Close all stacks</MenuItem>
        : <MenuItem icon="down" onClick={menuDo(() => { setOpenStacks(new Set(stacks.piles.keys())); setSaid(unfoldedText(stacks.piles.size)); })}>Open all stacks</MenuItem> },
      stickerOn && !rs.readOnly && { key: "stickers", group: "board", rank: 3, row: <MenuItem icon="star" check={sheetOpen} onClick={menuDo(() => setSheetOpen(!sheetOpen))}>Sticker sheet</MenuItem> },
      canRun && looksOn && { key: "look", group: "room", rank: 3, row: <MenuItem icon="sunmoon" sub={LOOK_NAME[lookWant]} onClick={menuDo(() => setLookOpen(true))}>Session look</MenuItem> },
      history.on && { key: "history", group: "board", rank: 2, row: <MenuItem icon="history" sub={history.shelf.length > 0 ? `${history.shelf.length} removed` : undefined} onClick={menuDo(() => setHistoryOpen(true))}>{HISTORY_TITLE}</MenuItem> },
      rewindLabOn && !!span && !rewinding && { key: "rewind", group: "board", rank: 3, row: <MenuItem icon="history" onClick={menuDo(openRewind)}>Rewind the session</MenuItem> },
      templatesOn && { key: "template", group: "keep", rank: 3, row: <MenuItem icon="layers" onClick={menuDo(() => setSaveOpen(true))}>{SAVE_TITLE}</MenuItem> },
      !!liveWindowLink && { key: "live-window", group: "keep", rank: 3, row: <MenuItem icon="link" onClick={menuDo(() => { void copyLiveWindow(); })}>{COPY_LIVE_WINDOW}</MenuItem> },
      findOn && board.cards > 0 && { key: "find-board", group: "find", rank: 3, row: <MenuItem icon="search" shortcut={findKeys()} onClick={menuDo(() => { setTimeout(openFind, 0); })}>{FIND_LABEL}</MenuItem> },
      voiceOn && { key: "recently-said", group: "find", rank: 3, row: <MenuItem icon="history" shortcut={RECENT_KEYS} onClick={menuDo(() => { setTimeout(() => setRecentOpen(true), 0); })}>{RECENT_TITLE}</MenuItem> },
      commandsOn && { key: "commands", group: "find", rank: 3, row: <MenuItem icon="search" shortcut="K" onClick={menuDo(() => { setTimeout(() => setCommandsAsked((n) => n + 1), 0); })}>{COMMANDS_TITLE}</MenuItem> },
      !!looks.value.ask && { key: "ask-look", group: "people", rank: 3, row: <MenuItem icon="user" onClick={menuDo(() => { looks.value.ask?.(null); })}>{ASK_TO_LOOK}</MenuItem> },
      { key: "keys", group: "find", rank: 3, row: <MenuItem icon="keyboard" shortcut="?" onClick={menuDo(() => { setTimeout(openKeys, 0); })}>{SHORTCUTS_TITLE}</MenuItem> },
      canRun && !rewinding && board.cards > 0 && !sizing.round.table && { key: "size", group: "run", rank: 3, row: <MenuItem icon="layers" onClick={menuDo(() => setSizeSetup(true))}>{SIZE_WORK}</MenuItem> },
      // Tips while you learn (Labs, SessionTips.tsx): only once they were turned off.
      tipsOn && tipMemory.off && { key: "tips", group: "find", rank: 3, row: <MenuItem icon="info" onClick={menuDo(showTipsAgain)}>{TIPS_AGAIN_LABEL}</MenuItem> },
      // The order of the cards as one checked pair, at the foot.
      ...(sortable ? ORDERS.map((o, i) => ({
        key: `order-${o.value}`, rank: 1 as const, foot: true, sep: i === 0,
        row: <MenuItem check={order === o.value} onClick={menuDo(() => changeOrder(o.value))}>{o.label}</MenuItem>,
      })) : []),
      dimmable && { key: "dim", group: "board", rank: 3, foot: true, sep: true, row: <MenuItem check={dim} onClick={menuDo(() => { setDim(!dim); setSaid(dim ? DIM_OFF_SAID : DIM_ON_SAID); })}>{DIM_LABEL}</MenuItem> },
    ]);
  };

  return (
    // Cards about a part show their chips in a build session with Build an app together on, whose stage starts them.
    <LanesHere.Provider value={lanes}>
    <AboutLab.Provider value={togetherOn}>
    <AnswersProvider value={answers}>
    <CardDetailsContext.Provider value={details}>
    <SizesContext.Provider value={sizing.cards}>
    <Sources.Provider value={sources}>
    <Records.Provider value={records}>
    <CardTasksProvider value={cardTasks.value}>
    <LooksProvider value={looks.value}>
    <PlansProvider value={plans.value}>
    <TactileOn.Provider value={tactile}>
    <main ref={screen} class={`creative-app session${alone ? " alone" : ""} ${kind}${enter && !hopped ? " slide-in" : ""}${roundLive ? " round-on" : ""}${tactile ? " tactile" : ""}${remixOn && dealing ? " remix-arrive" : ""}${rewinding ? " rewinding" : ""}${DARK_LOOKS.has(lookShown) ? " dark" : ""}${calm.calm.room?.paused ? " calm-paused" : ""}`} data-faces={faces ? "" : undefined} data-session-look={lookShown === "plain" ? undefined : lookShown}>
      <ActionItemsContext.Provider value={actionItems}>
      <TimelineProvider value={timelineView.value}>
      <header class="bar">
        <IconButton icon="left" label="All sessions" onClick={onBack} />
        {marksOn && <SessionMark session={opening.session} kind={kind} cards={rs.status === "loading" ? 0 : board.cards} when={markWhen(opening, Date.now(), onNow(opening, Date.now()))} size="head" />}
        <div class="heading">
          <SessionTitleM title={opening.title} rename={rs.readOnly ? undefined : renameTo} onError={renameFailed} save={room ? saveState : null} />
          <p class="muted"><span class="kind-item"><Icon name={KIND_ICON[kind]} size={12} />{KIND_LABEL[kind]}{board.cards > 0 && <span class="muted">{" ·"}</span>}</span>{board.cards > 0 && <>{" "}<span class="tally">{tallyOf(board)}</span></>}{/* Someone who can only look is told so in words, where the board says what it is. */}{room && rs.readOnly && rs.status !== "loading" && <><span class="view-only"> · View only</span>{"\u00a0· "}<LinkButton onClick={() => mini.collab.who?.({ ask: true, item: opening.title })}>Ask for access…</LinkButton></>}{origin && !trail && <span class="origin"> · {originWords(origin, opening.title)}</span>}{originBack && !trail && <Button kind="ghost" size="sm" class="origin-back" onClick={() => { void openSource(originBack.app, originBack.params); }}>{`Open in ${APP_NAME[originBack.app]}`}</Button>}{onTasks && <OnTasksChip on={onTasks} />}<FollowUpChip plans={plans.followUps} open={plans.value.open} /></p>
          {remixOn && remix && <RemixLine source={{ session: opening.session, title: opening.title, kind }} board={board} votesShown={!veiled} loaded={loaded} hooks={remix} />}
          {(!!trail?.length || !!where.chip) && (
            <div class="session-trail">
              <Trail stops={(trail ?? []).map((s, i) => ({ app: TRAIL_APP_NAME[s.from], icon: TRAIL_APP_ICON[s.from], title: s.title, where: TRAIL_HERE_WHERE[s.from], ...(trailHere[i] ? { here: trailHere[i] } : {}), ...(s.back ? { onOpen: () => { const b = s.back; if (b) void openSource(s.from, b); } } : {}) }))}
                here={{ app: "Creative", icon: TRAIL_APP_ICON.creative, title: opening.title, ...(where.chip ? { open: where.chip } : {}) }} />
              {where.sheet}
            </div>
          )}
          {boardBack}
          {/* The screen in the session (Labs, ScreenPeek.tsx): a small sketch of the Builder app a review session is about. */}
          <ScreenPeek session={opening.session} kind={kind} entries={rs.entries} onPart={aboutOpen ? startAbout : undefined} />
        </div>
        <span class="grow" />
        {room && heardOn && live && running && canShow && (
          <HeardChip live={live} session={opening.session} entries={rs.entries} peers={peers} me={me} wave={playOn}
            onRound={canRun && roundLabOn && !roundLive ? () => startRound(ROUND_MINUTES[0]) : undefined} />
        )}
        {room && namesOff && <NamesPill canRun={canRun} full={canTurnNamesOff(room)} people={hereIds.length} onTurnOn={() => setNames(false)} />}
        {room && activityOn && <ActivityLine activity={activity} hues={hues} onShowCard={showCard} hasCard={hasCard} />}
        {room && kudosOn && <KudosLayer room={room} entries={rs.entries} me={me} peers={peers} session={opening.session} title={opening.title} readonly={rs.readOnly} opener={kudosOpen} />}
        {room && (doorway ? <SessionDoorway room={room} peers={rs.room === room ? peers : []} onOverflow={showPeopleList} /> : <PeopleHereM peers={peers} onOverflow={showPeopleList} faces={faces} info={faces ? faceInfo : undefined} />)}
        {room && inviteOn && room.scope.kind !== "personal" && <InviteButton open={inviting} onOpen={() => setInviting(true)} />}
        {room && <StatusPill scope={room.scope} peers={peers} status={rs.status} compact />}
        {room && <CalmChip state={calm} onOpen={() => setCalmOpen(true)} />}
        {room && hasMenu && <IconButton icon="more" label="More" haspopup="menu" expanded={menu !== null} onClick={(e) => { setMenuView("main"); setMenu(menu ? null : menuAt(e)); }} />}
      </header>
      {menu && menuView === "voting" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Session options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={menuBack}>Back</MenuItem>
          <MenuSep />
          {VOTE_BUDGETS.map((n) => (
            <MenuItem key={n} check={rules.votes === n} onClick={() => { setMenu(null); setRules({ ...rules, votes: n }); }}>{budgetText(n)}</MenuItem>
          ))}
          <MenuSep />
          <MenuItem icon={rules.hidden ? "eyeoff" : "eye"} check={rules.hidden} onClick={() => { setMenu(null); setRules({ ...rules, hidden: !rules.hidden }); }}>{HIDE_VOTES}</MenuItem>
        </Popover>
      )}
      {menu && menuView === "round" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Session options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={menuBack}>Back</MenuItem>
          <MenuSep />
          {ROUND_MINUTES.map((n) => (
            <MenuItem key={n} icon="clock" onClick={() => { setMenu(null); startRound(n); }}>{`Write for ${minutesText(n)}`}</MenuItem>
          ))}
        </Popover>
      )}
      {menu && menuView === "warmup" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Session options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={menuBack}>Back</MenuItem>
          <MenuSep />
          {GAMES.map((g) => (
            // Pass the pen needs someone to pass it to.
            g === "pen" && warmHere.length === 0
              ? <MenuItem key={g} icon={GAME_ICON[g]} sub="Needs someone else here" disabled>{GAME_NAME[g]}</MenuItem>
              : <MenuItem key={g} icon={GAME_ICON[g]} sub={GAME_HINT[g]} onClick={() => { setMenu(null); setDealFrom(0); setWarmDealing(g); }}>{GAME_NAME[g]}</MenuItem>
          ))}
        </Popover>
      )}
      {menu && (menuView === "main" || menuView === "more") && (
        <Popover x={menu.x - (carryOn ? TAKE_WIDTH - MENU_WIDTH : 0)} y={menu.y} width={carryOn ? TAKE_WIDTH : MENU_WIDTH} label="Session options" onClose={() => setMenu(null)}>
          {menuView === "main"
            ? <FrontRows rows={menuRows()} more={MORE_SESSION} moreRef={menuOpeners.more} onMore={showMenuView("more")} />
            : <RestRows rows={menuRows()} onBack={showMenuView("main")} names={MORE_NAMES} open={moreGroups} />}
        </Popover>
      )}
      {lanesOpen && laneTools && <LanesSheet tools={laneTools} cardsIn={cardsInLane} onClose={() => setLanesOpen(false)} />}
      {calmOpen && calm.canCalm && live && <CalmPanel state={calm} live={live} lanes={lanes} me={me} onClose={() => setCalmOpen(false)} />}
      {inviting && inviteOn && room && <InviteSheet session={opening.session} title={opening.title} kind={kind} scope={room.scope} here={peers.length}
        door={live ? { closed: !!door.mine, onChange: door.setClosed } : undefined} onClose={() => setInviting(false)} />}
      {bring.sheet}
      {copyable && makeTasks.sheet}
      <DoorKnocks door={door} onSaid={setSaid} />
      <DoorScreen door={door} guest={!!room && isGuest(room.scope)} onBack={onBack} />
      {bringing && bringable && room && (
        <BringSheet scope={room.scope} kind={kind} me={me.id} isLocked={(l) => { const at = calm.lockFor(l); return !!at && !at.free; }} onAdd={bringIn} onClose={() => setBringing(false)} />
      )}
      {saveOpen && room && (
        <SaveTemplate title={opening.title} kind={kind} lanes={saveLanes} cards={saveCards} guide={guide} me={me}
          onClose={() => setSaveOpen(false)} onSaved={() => setSaid(SAVED_SAID)} />
      )}
      {hostNotes && <HostNotesDialog title={opening.title} kind={kind} notes={hostNotes} hues={hues} onClose={() => setNotesOpen(false)} />}
      {lookOpen && canRun && looksOn && (
        <LookPicker current={lookWant} kind={kind} onClose={() => setLookOpen(false)}
          onPick={(look, from) => { setLookOpen(false); if (look === lookWant) return; lookFrom.current = from; setLook(look); }} />
      )}
      {keysOpen && <KeyboardSheet groups={sessionShortcuts({ commands: commandsOn, pointers: pointing })} readonly={rs.readOnly} onClose={() => setKeysOpen(false)} />}
      {commandsOn && room && !loading && <SessionCommands build={buildCommands} cardText={focusLabel} keys={commandKeys} asked={commandsAsked} />}
      {launchOn && launchOpen && (() => {
        const ran = live?.snapshot().state;
        return <LaunchSheet session={opening.session} title={opening.title} kind={kind} entries={unparked} me={me} host={ran?.host ?? null}
          hidden={veiled} day={ran?.startedAt ?? Date.now()} onClose={() => setLaunchOpen(false)} />;
      })()}
      {history.on && historyOpen && (
        <HistoryPanel changes={history.changes} shelf={history.shelf} undone={history.undone} steps={history.steps}
          canUndo={history.canUndo} canRedo={history.canRedo} readonly={rs.readOnly} said={history.said} laneTitle={undoLaneTitle} textOf={history.textOf}
          onUndo={() => void history.undo()} onRedo={() => void history.redo()} onUndoStep={(s) => void history.undoStep(s)}
          onPutBack={(s) => void history.putBack(s)} onClose={() => setHistoryOpen(false)} />
      )}

      {/* One line at a time above the board, in one place and one order (topLine.ts). The slot stays while the lines in it
          change, so the board eases down for the first one and back after the last, and does not move between them. */}
      {above === "error" && error ? <OpenFailed error={error} retry={retry} /> : above !== null && above !== "start" && (
        <NoticeSlot class={above === "offline" ? "creative-offline-slot" : above === "failed" || above === "notice" ? "creative-error-slot creative-said-slot" : "creative-error-slot"} inPlace={startLine}>
          {above === "draft" && draft ? (
            <Banner key={draft.id} class="creative-notice" tone="danger" role="alert" title={draft.reason}
              dismissLabel="Dismiss card draft" onDismiss={() => setDrafts(previous => previous.filter(d => d.id !== draft.id))}>
              <input class="inp" aria-label="Card draft" readOnly value={draft.text} />
              {drafts.length > 1 && <span>{drafts.length - 1} more to review</span>}
            </Banner>
          ) : above === "offline" ? (
            <Banner key="offline" class="creative-notice creative-offline" tone="info" icon="cloudoff" toneLabel="" role="status">{rs.readOnly ? OFFLINE_VIEW_TEXT : OFFLINE_TEXT}</Banner>
          ) : (above === "failed" || above === "notice") && notice ? (
            <Banner key={above} class="creative-notice" tone={above === "failed" ? "danger" : "ok"} role={above === "failed" ? "alert" : "status"} onDismiss={() => setNotice(null)}
              action={startLine && notice.text === START_FAILED ? <Button size="sm" busy={startingAgain} disabled={startingAgain} onClick={startAgain}>Start session</Button> : notice.again ? <Button size="sm" onClick={notice.again}>Try again</Button> : notice.offer && !rs.readOnly ? <Button size="sm" onClick={notice.offer.run}>{notice.offer.label}</Button> : undefined}>{notice.text}</Banner>
          ) : above === "unlisted" ? (
            <Banner key="unlisted" class="creative-notice" tone="info" toneLabel="" role="status" onDismiss={() => setUnlistedAway(true)}
              action={rs.readOnly ? undefined : <Button size="sm" busy={relisting} disabled={relisting} onClick={relist}>Put it back</Button>}>{OFF_LIST}</Banner>
          ) : above === "catchUp" && caught ? (
            <CatchUpLine caught={caught} steps={total} walked={walked.size} hues={hues} onStep={stepCatchUp} onClose={() => { closeCatchUp(); setSaid(""); }} />
          ) : above === "lastTime" && last.offer ? (
            <LastTimeLine last={last.offer} title={opening.title} onBring={bringLast} onClose={() => { last.close(); setSaid(""); }} />
          ) : above === "doneOnBoard" && doneCards ? (
            <Banner key="done" class="creative-notice" tone="info" toneLabel="" role="status" onDismiss={() => setDoneAway(true)}
              action={rs.readOnly ? undefined : <Button size="sm" onClick={() => act.moveMany(doneCards.lane.id, doneCards.cards)}>{moveDoneLabel(doneCards)}</Button>}>{doneOnBoardText(doneCards.cards.length)}</Banner>
          ) : null}
        </NoticeSlot>
      )}

      {live && (
        <>
          <LiveHeader live={live} opening={opening} invites={room !== null && room.scope.kind !== "personal" && !inviteOn} onPeople={showPeopleList} onStart={start} onSaid={setSaid} next={copyable ? next : nextOne} readonly={rs.readOnly} cards={!loading && board.cards > 0} alone={alone}
            lobby={lobbyOn ? room : null} onScreen={stageView ? oneLine(stageView.text) : null} waits={above !== null && above !== "start"} onLine={setStartLine} />
          <LivePhone live={live} title={opening.title} card={stageView} order={phoneOrder} voted={rs.readOnly || !onStage || (spent !== undefined && !onStage.mine) ? undefined : onStage.mine}
            onVote={() => { if (onStage) act.vote(onStage); }} onShow={(id) => act.show(id)} />
          {/* What the host reaches for while the session runs stands on one line, not one line each. */}
          {(planLabOn || leadLabOn || floorLabOn) && (
            <div class="host-line">
              {planLabOn && room && !loading && !rs.readOnly && <HostPlan live={live} plan={plan} kind={kind} me={me} write={setPlan} />}
              {leadLabOn && room && !loading && <LeadControls live={live} lead={lead} me={me} write={setLead} board={lanesRef} showCard={leadShowCard} cardText={cardText} />}
              {floorLabOn && room && !loading && <FloorControls live={live} floor={floor} me={me} write={setFloor} />}
            </div>
          )}
          {/* One stage for as long as a card is on screen: another card cross-fades into it (see Stage). */}
          {/* The slot opens to the stage's height as it arrives, and closes under the picture of it as it leaves, so the
              board below glides rather than jumps. */}
          {stageView && <div class="stage-slot"><Stage view={stageView} pending={shownPending} canShow={canShow} onTakeOff={() => act.show(null)} onFull={() => setFull(true)} box={stageBox} /></div>}
          {fullOpen && stageView && (
            <FocusView view={stageView} card={cards.get(stageView.id)} pending={shownPending} readonly={rs.readOnly} onVote={act.vote} onClose={() => setFull(false)} veiled={veiled} spent={spent} />
          )}
          {!stageView && stageLeaving && (
            <div class="stage-slot closing" aria-hidden="true">
              {/* Drawn as the stage was, its buttons included (as pictures), so it leaves at the height it had. */}
              <section class="stage leaving" aria-hidden="true">
                <span class="stage-label"><Icon name="eye" size={12} />{STAGE_LABEL}</span>
                <div class="stage-swap"><p dir="auto" class="stage-text">{stageLeaving.text}</p></div>
                <span class="muted stage-meta">{stageLeaving.lane} · {stageLeaving.by}</span>
                <span class="stage-actions">
                  <span class="btn sm"><Icon name="window" size={14} />Full view</span>
                  {canShow && <span class="btn sm"><Icon name="eyeoff" size={14} />Take off screen</span>}
                </span>
              </section>
            </div>
          )}
        </>
      )}

      {room && !loading && rewinding && span && rewind && (
        <RewindBar span={span} at={rewind.at} ticks={ticks} moments={moments} tally={rewindTally} onAt={moveRewind} onClose={closeRewind} focus={rewind.focus} />
      )}
      {room && !loading && !rewinding && agreement.call && (
        <AgreeBar
          card={agreement.call.card} by={agreement.call.by} agreed={agreement.agreed} here={agreeHere} me={me}
          canAgree={!rs.readOnly} canRun={canRun} onAgree={() => agree(true)} onWithdraw={() => agree(false)} onDecide={decide} onDrop={dropCall}
        />
      )}
      {room && !loading && !rewinding && sizing.round.table && (
        <SizeStage round={sizing.round} sizes={cardSizes} lanes={board.lanes} me={me.id} canChoose={!rs.readOnly} canRun={canRun} names={!namesOff} onDetails={details.open} />
      )}
      {room && !loading && <CalmBand state={calm} me={me.id} />}
      {/* Sessions over days (Labs, overDays.ts): the parts on a clock, everyone's hour of the day, notes for whoever's next. */}
      {room && !loading && (
        <SessionOverDays session={opening.session} me={me} peers={peers} canRun={canRun} readonly={rs.readOnly} onGate={setDaysGate} />
      )}
      {room && !loading && roundLive && round && (
        <RoundBar round={round} count={roundTally} canRun={canRun} onFinish={finishRound} />
      )}
      {room && !loading && guide && <GuideLine guide={guide} kind={kind} canRun={canRun} me={me} onMove={setGuide} />}
      {room && !loading && kind === "build" && (
        <BuildTogether room={room} entries={rs.entries} board={board} kind={kind} me={me} peers={peers} session={opening.session} title={opening.title} readOnly={rs.readOnly}
          onPart={aboutOpen ? startAbout : undefined} pointing={aboutOpen ? aboutAsk?.about : undefined} />
      )}
      {room && !loading && alongLabOn && (
        <BuildAlong room={room} entries={rs.entries} session={opening.session} me={me} canRun={canRun} readOnly={rs.readOnly} here={alongHere}
          suggested={alongSuggested} setup={alongSetup} onSetupClose={closeAlongSetup} onSay={setSaid} />
      )}
      {room && !loading && bo.lab && (
        <BreakoutHere bo={bo} entries={rs.entries} board={board} here={peers} me={me} canRun={canRun} ready={loaded && rs.room === room}
          lanes={lanesRef} setup={boSetup} onSetupClose={() => setBoSetup(false)} write={writeBreakout} />
      )}
      {room && !loading && decideOn && (
        <DecideSpace room={room} entries={rs.entries} me={me} runs={canRun} readonly={rs.readOnly} ask={decideAsk} hues={hues}
          cards={decideCards.cards} shortlist={decideCards.shortlist} />
      )}
      {room && !loading && gamesOn && (
        <GameStage room={room} game={game} entries={rs.entries} board={boardNow} me={me} peers={peers} here={takingPart} canRun={canRun}
          readOnly={rs.readOnly} veiled={veiled} chooser={gameSheet} onChooser={setGameSheet} track={track} failed={failed} said={setSaid} />
      )}
      {room && !loading && warmLabOn && warmDealing && canRun && !warmLive && (
        <WarmDeal key={`${warmDealing}-${dealFrom}`} game={warmDealing} kind={kind} from={dealFrom} onStart={(ask, options) => startWarm(warmDealing, ask, options)} onCancel={() => setWarmDealing(null)} />
      )}
      {room && !loading && warmLabOn && canRun && !rs.readOnly && warm === null && !warmDealing && !warmOfferOff && (cards.size === 0 || warmWaiting) && warmHere.length > 0 && (
        <WarmOffer people={warmOfferPeople} waiting={warmWaiting} onPick={(g) => { setDealFrom(0); setWarmDealing(g); }} onDismiss={() => setWarmOfferOff(true)} />
      )}
      {room && !loading && warm && warmShown && (
        <WarmPanel key={warm.key} warm={warm} answers={warmAnswers} me={me.id} kind={kind} canRun={canRun} readonly={rs.readOnly}
          onAnswer={answerWarm} onIdea={(text) => add(RESULT_LANE[kind], text)} onFinish={finishWarm} onLand={landWarm} onClose={() => setWarmClosed(warm.key)}
          onAgain={() => { setDealFrom(nextDeal(warm.game, kind, warm.ask)); setWarmDealing(warm.game); }} />
      )}
      {room && !loading && draftRound && <DraftStrip people={drafters} nameless={namesOff} done={imDone} onDone={setImDone} />}
      {room && !loading && <EchoLine echoes={echoes} me={me.name} host={lanesRef} />}
      {room && !loading && (rules.votes > 0 || veiled) && (
        <VoteMeter rules={rules} left={left} used={used} canRun={canRun} onShow={showVotes} nudged={nudge > 0} coins={coinsOn} />
      )}
      {room && !loading && <SessionLooks />}
      {room && !loading && <ActionItemsLayer cardText={(id) => cards.get(id)?.card.text ?? ""} />}
      {/* Catch me up (Labs, catchMeUp.ts): the story so far for someone who walks in late or looks away. */}
      {room && !loading && (
        <CatchMeUp live={live} scope={room.scope.key} session={opening.session} ready={ready} entries={entries} board={board} me={me.id} veiled={veiled} round={round} peers={peers} hues={hues} lanesRef={lanesRef} narrow={narrow} showLane={showLane} onJump={() => setFind(NO_FIND)} />
      )}
      {room && !loading && helper && (
        <SessionHelper room={room} helper={helper} entries={rs.entries} board={board} kind={kind} veiled={veiled} roundOn={roundLive} roundStarts={round?.starts ?? null}
          ended={ended} me={me} readOnly={rs.readOnly} here={here} stacks={stacks} spot={spot} track={track} failed={failed} said={setSaid} />
      )}
      {room && !loading && findable && (
        <FindCards find={find} onFind={setFind} counts={counts} open={openQuestions} writers={boardWriters} me={me.id} found={found?.size ?? board.cards} total={board.cards} onGo={goToFound} byVotes={sortable ? { on: byVotes, set: (on) => changeOrder(on ? "votes" : "written") } : undefined} />
      )}
      {(room || loading) && (
        <div class={`work${showPeople && live ? " with-people" : ""}${timelineView.open ? " on-timeline" : ""}`}>
          {timelineView.open && <Timeline key={opening.session} here={timeline} kind={kind} narrow={narrow} only={found} at={timelineView.card} onClose={closeMap} />}
          {/* The Aurora look's field of glyphs, behind the lanes (Labs, SessionLook.tsx). */}
          {room && !loading && lookShown === "aurora" && <LookField seed={opening.session} cards={board.cards} />}
          {room && (steadyOn
            ? <SteadyM room={room} entries={rs.entries} offline={offline} me={me} peers={peers} laneName={steadyLaneTitle} quiet={clashQuiet} />
            : <ReconnectingM reconnecting={reconnecting} />)}
          {pourOn && room && !loading && !rs.readOnly && !rewinding && (
            <SessionPour lanes={board.lanes} peers={peers} lanesRef={lanesRef} showLane={showLane} add={(lane, text, from) => addHere(lane, text, undefined, from)}
              dragged={() => { const d = draggingRef.current; return d ? cards.get(d.id) ?? null : null; }} />
          )}
          {findOn && room && !loading && board.cards > 0 && (
            <SessionFind board={board} stacks={stacks} openStacks={openStacks} onStackToggle={onStackToggle} lanesRef={lanesRef} narrow={narrow} showLane={showLane}
              here={hues} onShow={running && canShow ? act.show : undefined} say={setSaid} />
          )}
          {narrow && !loading && (
            <div class="lane-tabs">
            <LaneSwitch
              lanes={board.lanes.map((l) => ({ id: l.lane.id, title: l.lane.title, count: found ? l.cards.filter((c) => found.has(c.id)).length : l.cards.length, panel: `${laneUid}-${l.lane.id}`, color: l.lane.color, life: life.lives.get(l.lane.id) }))}
              active={at} onPick={showLane}
            />
            {laneTools && <IconButton icon="edit" size={14} label={EDIT_LANES} onClick={() => setLanesOpen(true)} />}
            </div>
          )}
          {findOpen && !loading && (
            <FindGroups found={foundGroups} lanes={lanesRef} textOf={textOfCard} onGroup={groupFound} readonly={rs.readOnly} onLook={lookFound}
              onClose={() => { setFindingGroups(false); screen.current?.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]')?.focus(); }} />
          )}
          {/* Once the lane that came in has slid into place, its cards play their own arrivals again (styles.css). */}
          <InkScope on={inkOn} room={signalRoom} live={live} me={me} readonly={rs.readOnly} entries={rs.entries} lanes={inkLanes}>
          {/* Zoom and board map (Labs, BoardZoom.tsx): with it on and the lanes side by side, the board zooms and pans as one plane. */}
          <div class="lanes-frame" data-wide={!narrow && !boardMapOn && lanes.length > 3 ? "" : undefined}>
          <BoardZoom on={boardMapOn && !narrow && !loading} live={live} board={board} onSay={setSaid}>
          <div class={`lanes${narrow ? " one" : ""}${most !== undefined ? " lit" : ""}${dimmed ? " dim-cold" : ""}`} ref={lanesRef} style={{ "--lanes": lanes.length } as JSX.CSSProperties} {...(laneTools ? laneDrag : null)} {...keysMark} onFocusIn={onLanesFocus} data-enter={narrow && enterFrom ? enterFrom : undefined}
            onAnimationEnd={(e) => { if (e.animationName === "creative-lane-in" && (e.target as Element).parentElement === e.currentTarget) setEnterFrom(null); }}
            aria-busy={loading ? "true" : undefined}>
            {loading ? slowLoad && <BoardSkeleton /> : lanesFound.map((l, i) => (
              <LaneColumn
                key={l.lane.id} view={l} laneOptions={laneMoves} laneKeys={laneOptions} readonly={rs.readOnly || rewinding} lock={laneLocks.get(l.lane.id)} spot={spot} canShow={canShow} act={cardAct} onAdd={addHere} onAddList={addList} unsent={unsent} session={opening.session}
                starters={fresh ? STARTERS[kind][l.lane.id] : undefined} shortcut={i === 0} others={board.cards > 0} landed={landed.ids} follow={landed.follow} arrived={arrived}
                drag={dragging} onDrag={touchOnly ? undefined : onDrag} onDrop={onDrop} onSort={canSort ? onSort : undefined} dropAt={dropAt?.get(l.lane.id)} holdOver={hold.over === l.lane.id}
                panel={narrow ? `${laneUid}-${l.lane.id}` : undefined} tools={laneLocks.get(l.lane.id)?.free === false ? undefined : laneTools} onLaneAfter={setMakingLane} onAllLanes={openLanes} hidden={narrow && i !== at} away={lanesShown.away} most={most} hues={most !== undefined || faces ? hues : undefined}
                marks={marks} pulse={pulse} picked={pickedIds} reacts={reacts} stuck={stuck} meId={me.id} onTheBoard={onTheBoard}
                every={found ? lanesShown.lanes[i]?.cards : undefined}
                stacks={found ? undefined : stacks} stackNames={stackNames} sealed={agreeLabOn ? agreement.sealed : undefined} openStacks={openStacks} onStackToggle={onStackToggle} onStackDrop={stacks && !touchOnly ? onStackDrop : undefined}
                veiled={veiled} byVotes={byVotes} spent={spent} coins={coinsOn} revealing={revealing}
                pile={piles.get(l.lane.id)} turning={turning.size > 0 ? turning : undefined} writing={writers.lanes.get(l.lane.id)} called={running && l.lane.id === calledId} writingCount={writingIn.get(l.lane.id)}
                about={aboutAsk && aboutOpen && l.lane.id === aboutTo ? aboutAsk : undefined} onAboutClear={clearAbout}
                namesOff={namesOff} mineAnon={mineAnon}
              />
            ))}
            {laneTools && !narrow && !loading && <NewLane tools={laneTools} open={makingLane} onOpen={setMakingLane} onAdded={laneAdded} />}
            {live && leadLabOn && <LeadMark live={live} lead={lead} host={lanesRef} />}
            {linksOn && room && !loading && (
              <LinksLayer room={room} entries={entries} board={board} stacks={stacks} openStacks={openStacks} cards={cards} me={me} hues={hues} readOnly={rs.readOnly}
                narrow={narrow} touchOnly={touchOnly} lanesRef={lanesRef} showLane={showLane} pickRef={linkPick} track={track} failed={failed} said={setSaid} offerUndo={offerUndo}
                live={live} signal={signalRoom} />
            )}
            {linksOn && mapOpen && room && !loading && (
              <IdeaMap entries={entries} board={board} cards={cards} hues={hues} lanesRef={lanesRef} onClose={closeMap} />
            )}
            {live && <ReactionFloatM live={live} floats={!playOn} />}
            {!loading && <SessionPins session={opening.session} lanesRef={lanesRef} me={me} peers={peers} readonly={rs.readOnly} open={landing && "pin" in landing ? landing.pin : undefined} />}
            {live && playOn && <PlayAir live={live} host={lanesRef} />}
            {draftRound && <RevealCount round={draftRound} />}
            {room && !loading && occasion && <OccasionLights occasion={occasion} here={hereIds} hues={hereHues} />}
            {signalRoom && live && playOn && <PlaySays live={live} room={signalRoom} me={me.id} host={lanesRef} />}
            {sortOn && room && !loading && (
              <HandsLayer peers={rs.peers as readonly HandPeer[]} meId={me.id} lanes={lanesRef} onBoard={onTheBoard}
                textOf={textOfCard} topOf={topOfCard} />
            )}
            {sortOn && room && !loading && (
              <PeerGathers peers={rs.peers as readonly HandPeer[]} meId={me.id} lanes={lanesRef} onBoard={onTheBoard}
                textOf={textOfCard} topOf={topOfCard} />
            )}
            {signalRoom && live && huddleOn && <HuddleHalos live={live} room={signalRoom} me={me} host={lanesRef} />}
            {/* Everyone's pointers (Labs, PointerLayer.tsx): draws nothing while its switch is off. */}
            {room && <PointerLayer room={room} live={live} board={lanesRef} laneOf={laneOfCard} showLane={showLaneId} names={pointNames} />}
          </div>
          </BoardZoom>
          </div>
          </InkScope>
          {picking && (
            <PickedBar count={picked.length} lanes={lanesToGo} readonly={rs.readOnly} sessions={copyTo} onCopyTo={copyToSession} onTake={carryOn && canCopy() ? () => { void takeAway(pickedNow.current); } : undefined} onMove={act.moveMany} onLabel={act.labelMany} onSend={copyable ? onPickedSend : undefined} onTasks={copyable ? onPickedTasks : undefined} voted={picked.every((c) => c.mine)} left={left} onVote={act.voteMany} onCopy={act.copyMany} onDelete={act.removeMany} onClear={unpick} />
          )}
          {holdLab && writable && <HoldMoveSaid said={hold.said} />}
          {lifeLab && narrow && <span class="sr-only lane-life-said" role="status" aria-live="polite">{life.said}</span>}
          {thumbLab && narrow && !loading && room && (
            <ThumbDock lanes={board.lanes.map((l) => l.lane)} at={at} onStep={showLane} onAdd={toAddField} readonly={rs.readOnly} live={live ?? null}
              fresh={(id) => (life.lives.get(id)?.fresh ?? 0) > 0} />
          )}
          {showPeople && live && (
            <aside ref={peopleList} class="people" aria-label="People" tabIndex={-1}
              onKeyDown={e => {
                const from = peopleFrom.current, session = screen.current, panel = e.currentTarget;
                if (!from || !session || e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat ||
                    !panel.contains(panel.ownerDocument.activeElement)) return;
                // The overflow button may have vanished when somebody left. Keep a way back to this session’s controls.
                const to = from.isConnected && session.contains(from) ? from : session.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
                if (!to?.isConnected) return;
                e.preventDefault();
                peopleFrom.current = null;
                to.focus();
              }}>
              <h2>People</h2>
              <PeopleList session={live} focusLabel={focusLabel} doorway={doorway} />
            </aside>
          )}
        </div>
      )}
      {/* What can be taken back lies over the foot of the board for its few seconds, so nothing moves under the hand of the person who
          pressed. The place itself takes no room and stays, for the picture of a notice that is put away (slide.ts closeNotice). */}
      {room && (
        <div class="creative-undo-float">
          {undoShown && !error && undoOffer && <UndoNotice text={undoOffer.text} said={undoOffer.said} open={undoOffer.open} onUndo={undoRemoval} onDismiss={dropUndo} hold={holdUndo} />}
          {recapLeft && !undoShown && <RecapBack key={recapLeft.id} left={recapLeft} keys={() => !picking && !draggingRef.current && !overlayOpen()} onDone={() => setRecapLeft(null)} />}
        </div>
      )}
      {presentOn && pathOpen && canShow && (
        <PathSheet board={board} stacks={stacks} names={stackNames} veiled={veiled} saved={show?.stops ?? null} onStart={startPresenting} onClose={() => setPathOpen(false)} />
      )}
      {presentOn && live && show && room && !loading && (
        <PresentLayer live={live} room={signalRoom} show={show} board={board} stacks={stacks} names={stackNames} me={me} lanesRef={lanesRef}
          onMove={(step, spotOn) => saveShow(moveTo(show, step, ctxRef.current.me, Date.now()), spotOn)}
          onEnd={() => saveShow(endShow(show, ctxRef.current.me, Date.now()), null)} />
      )}
      {room && !loading && tickets.length > 0 && (
        <ParkLot tickets={tickets} lanes={lanes} canWrite={!rs.readOnly && !rewinding} ends={opening.ends} onBack={bringBack} onSurprise={surprise} opened={parkedAt} />
      )}
      {room && board.cards > 0 && <RecapPanel recap={board} groups={recapParted} share={share} canCopy={copyable} onCopy={onRecapCopy} onCopyLane={onRecapCopyLane} onSave={onRecapSave} next={over === "again" ? undefined : next} onWrapUp={wrapUpOn && ended ? openWrapUp : undefined} onLaunch={launchOn ? onRecapLaunch : undefined} ended={ended} session={opening.session} arrive={wasEmpty.current} offline={offline} veiled={veiled} awards={awards} themes={themes} taken={taken} tasks={outcomes} could={copyable && cardTasks.many && (ended || outcomes.size > 0) ? couldBeTasks(nextTasks, cardTasks.value.task) : 0} onCould={onRecapTasks} looking={stillLooking(looks.value.looks, cardWords, me.id)} onTasks={onTasks} sentOn={sentShown} onSentOpen={onSentOpen} followUps={plans.followUps} onPlan={plans.value.open} canVote={!rs.readOnly && !ended} onNotes={iHosted ? openNotes : undefined} onCard={onRecapCard} timeline={timelineRecap} />}
      {room && reportOpen && board.cards > 0 && <ReportDialog key={opening.session} session={opening.session} source={reportSource()} allowed={canCopy} onClose={() => setReportOpen(false)} />}
      {room && sizeSetup && canRun && board.cards > 0 && (
        <SizeSetup lanes={board.lanes} sizes={cardSizes} picked={picked.map((c) => c.id)} first={sizing.cards.scale} free={(lane) => laneLocks.get(lane.id)?.free !== false} onStart={sizing.round.start} onClose={() => setSizeSetup(false)} />
      )}
      {room && openCard && (
        <CardDetailsDialog key={openCard.id} view={openCard} lane={laneHolding(openCard.id)?.title ?? ""} veiled={veiled} here={openHere}
          answers={answers.q.asks.has(openCard.id) || answers.q.answers.has(openCard.id)} onEdit={() => commandDo.edit(openCard.id)} task={cardTasks.value.act(openCard.id)}
          onNote={copyable ? () => { void noteOf(openCard); } : undefined} />
      )}
      {room && wrapOpen && (
        <WrapUp title={opening.title} kind={kind} board={board} open={stillOpen} actions={actionItems?.actions} entries={entries} veiled={veiled} hues={hues}
          host={liveEnd?.host ?? null} start={liveEnd?.startedAt} end={liveEnd?.endedAt ?? undefined}
          canRun={canRun} onShowVotes={showVotes} canSend={copyable}
          onApp={(id) => { setWrapOpen(false); void makeApp(id ? cardsNow.current.get(id) ?? null : null); }}
          onBoard={() => { setWrapOpen(false); void putOnBoard(); }}
          onReport={() => { setWrapOpen(false); setReportOpen(true); }} onCopy={copyWrap} onClose={() => setWrapOpen(false)} />
      )}
      {room && keysLine && <p class="keys-line muted">{rs.readOnly ? READ_KEYS : CARD_KEYS}</p>}
      {signalRoom && live && playOn && <PlayTray live={live} room={signalRoom} me={me.id} />}
      {room && sheetOpen && <StickerSheet host={lanesRef} onStamp={onStamp} onClose={() => { setSheetOpen(false); screen.current?.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]')?.focus(); }} />}
      {room && live && playOn && <PlaySayBox live={live} />}
      {room && (playOn || occasionsOn) && <PlayMoments entries={rs.entries} cards={board.cards} here={hereIds} hues={hereHues} veiled={veiled} ready={loaded && rs.room === room}
        base={playOn} extra={occasionMoments} />}
      {signalRoom && live && huddleOn && <HuddleDock live={live} room={signalRoom} me={me} host={lanesRef} cardLabel={focusLabel} session={opening.session} />}
      {/* Tips while you learn (Labs, SessionTips.tsx): one short tip at a time, beside the control it is about. */}
      {tipsOn && room && (
        <SessionTips root={screen} ready={!loading && rs.room === room} readonly={rs.readOnly} board={board} entries={entries} me={me.id} live={live}
          running={running} host={canShow} onScreen={stageId !== null} stacksOn={stacksOn} votesLeft={rules.votes > 0 ? left : null}
          busy={menu !== null || keysOpen || fullOpen || stageId !== null || roundLive || catchUpShown} onSaid={setSaid} />
      )}
      {/* The screen's one hidden status line: what a key press did, or that the board is still loading. */}
      <VoiceLine text={slowLoad ? "Loading the board" : said} />
      {/* Hear live sessions calmly (Labs, voice.ts): one voice for everything said about the session, and Recently said. */}
      {voiceOn && <LiveVoice onGo={goToCard} cardHere={onTheBoard} open={recentOpen} onOpenChange={setRecentOpen} />}
      {/* Sound for live moments (Labs, useSound.ts): off unless Creative's `labsSound` is on; other streams call cue() from sound.ts. A part of its own, so a reaction does not draw this screen again. */}
      <SessionSound kind={kind} meId={me.id} peers={peers} board={board} arrived={arrived} hidden={rules.hidden} roundLive={roundLive} live={live} ready={ready} playOn={playOn} />
      </TimelineProvider>
      </ActionItemsContext.Provider>
      {lookShift && <LookShift shift={lookShift} me={me.id} kind={kind} onSettle={settleLook} />}
    </main>
    </TactileOn.Provider>
    {cardTasks.dialog}
    </PlansProvider>
    {looks.dialog}
    </LooksProvider>
    </CardTasksProvider>
    </Records.Provider>
    </Sources.Provider>
    </SizesContext.Provider>
    </CardDetailsContext.Provider>
    </AnswersProvider>
    </AboutLab.Provider>
    </LanesHere.Provider>
  );
}
