// Live board (Labs, off by default): the contract with Canvas (spec 10.3) and what a run keeps about its board.
import type { BoardDoc, Said, Scene } from "@mini/boardkit";
import type { RunNow } from "./now";

export type StepStatus = "todo" | "doing" | "done" | "holding" | "waiting_owner" | "skipped";

/** The Agent's desired state for one task's frame. Canvas owns the shapes; this is what they should say. */
export interface LiveBoardDoc {
  v: 1;
  /** Run id: the frame's stable key. */
  task: string;
  title: string;
  /** Display name of the person who started the task. */
  owner?: string;
  status: "active" | "complete";
  steps: LiveBoardStep[];
  ideas?: Array<{ id: string; text: string; from?: string }>;
  noticed?: Array<{ id: string; text: string }>;
  /** `on` is a step id or an edit id. */
  notes?: Array<{ id: string; on: string; text: string; kind: "declined" | "late" | "info" }>;
  links?: Array<{ from: string; toTask: string; toStep?: string; label?: string }>;
  /** The step where the Agent's cursor sits. */
  focus?: string;
  /** The whole picture of the task, drawn as cards (the board kit's description). The title and the steps are the doc's own. */
  board?: LivePicture;
  /** The board explained, scene by scene: what the Agent wrote, and the rest from the cards themselves. */
  film?: Scene[];
  /** The Agent's newest answers to what the person said to the board. */
  said?: Said[];
  /** How the run stands right now. Only on a chat's own board: a question and a pause are its person's alone. */
  now?: RunNow;
}
export type LivePicture = Omit<BoardDoc, "title" | "steps">;

export interface LiveBoardStep {
  id: string;
  text: string;
  status: StepStatus;
  /** Step ids this one follows; omitted: it follows the previous step. */
  after?: string[];
  /** Lines shown when expanded. */
  detail?: string[];
  expanded?: boolean;
  /** The "Changed because…" mark. */
  changed?: string;
  /** ShapeId of a person's shape this step takes over. */
  adopt?: string;
}

export type BoardEditKind = "add" | "change" | "remove" | "connect" | "disconnect";

/** One change a person made on the board, as `agent.run.board.v1` delivers it. `before` and `after` are their writing: untrusted. */
export interface BoardEdit {
  id: string;
  by: { id: string; name: string };
  at: number;
  kind: BoardEditKind;
  step?: string;
  shape?: string;
  before?: string;
  after?: string;
  near?: string[];
  /** On a card of the picture: its id ("goal" and "decision" for those two), and which field was changed. */
  card?: string;
  field?: BoardField;
}
export const BOARD_FIELDS = ["title", "value", "note", "when", "facts", "object"] as const;
export type BoardField = (typeof BOARD_FIELDS)[number];

/** What the model may answer an edit with (`board_respond`). */
export type BoardVerdict = "follow" | "decline" | "owner" | "later";
/** What Canvas is told about an edit (`canvas.liveboard.apply.v1` `resolve`). */
export type ResolveVerdict = "seen" | "follow" | "decline" | "owner";
export interface BoardResolve { edit: string; verdict: ResolveVerdict; note?: string }

/** The longest chat id Canvas takes for a board (its manifest says so). */
export const MAX_CHAT = 200;
/** The chat's own, private board. Every chat has one: a task never goes on a shared board unless the person chose it. */
export const chatTarget = (conversationId: string): BoardTarget => ({ session: conversationId.slice(0, MAX_CHAT) });
/** A board as a call names it. A Canvas from before chats had boards does not know `session` and would draw on the shared board: no
 *  workspace is called "-", so that one refuses. */
export const boardOnWire = (board: BoardTarget): BoardTarget => (board.session === undefined ? board : { ...board, ws: "-" });
/** The board the frame goes on: a workspace's or project's shared board, or a chat's own. Absent: the shared board the task runs in. */
export interface BoardTarget { ws?: string; prj?: string; /** The chat whose own, private board it is. */ session?: string }

export interface ApplyInput { doc: LiveBoardDoc; resolve?: BoardResolve[]; board?: BoardTarget }
export interface ApplyOutput { applied: boolean; frame?: string; link?: string }

/** The setting: start a board when the work has a few steps, for every task, or only when the person asks. */
export type BoardMode = "auto" | "always" | "ask";
export const BOARD_MODES: readonly BoardMode[] = ["auto", "always", "ask"];

/**
 * Where an edit stands. `new`: arrived, the model has not been shown it. `shown`: the model has it and has not answered.
 * `later`: the model put it off. `owner`: waiting for the task's owner. `follow` and `decline` are final.
 */
export type EditState = "new" | "shown" | "later" | "owner" | "follow" | "decline";

export interface TrackedEdit {
  edit: BoardEdit;
  state: EditState;
  /** The reason given with `decline`, or the note for `owner`. */
  note?: string;
  /** The step the edit is about, as the Agent resolved it (the edit's own, or the one it was working on). */
  step?: string;
  answeredAt?: number;
  /** The model has been told that the picture cannot hold this edit as it is. */
  told?: true;
}

export interface ApplyResult {
  at: number;
  applied: boolean;
  /** Why it was not applied: `unavailable` (Canvas missing or closed), `denied`, `error`. */
  reason?: "unavailable" | "denied" | "error";
  error?: string;
}

/** Everything a run keeps about its board (`Run.liveBoard`), saved with the run so it survives a reload or a resume. */
export interface LiveBoardState {
  /** A board is being drawn for this run. */
  on: boolean;
  mode: BoardMode;
  /** Why it is on: the setting, the size of the plan, the model, or the person. */
  startedBy?: "always" | "plan" | "model" | "person";
  /** The person closed it: nothing turns it back on but the person. */
  closed?: boolean;
  board?: BoardTarget;
  doc: LiveBoardDoc;
  /** Where each step came from: plan and checklist steps follow their source; the model's own stay as drawn. */
  origin: Record<string, "plan" | "todo" | "model">;
  edits: TrackedEdit[];
  /** The scenes the model wrote. The doc's film is made from these and the cards (`filmFor`). */
  film?: Scene[];
  said?: Said[];
  /** The model has been shown how to explain the board. */
  taught?: true;
  /** Verdicts Canvas has not confirmed yet (sent with the next write, dropped once it applies). */
  resolves: BoardResolve[];
  /** Steps held by the hold rule right now (drawn as "holding"). */
  held: string[];
  /** The frame and its link, from Canvas's last answer. */
  frame?: string;
  link?: string;
  lastApply?: ApplyResult;
  /** The run ended, but the final drawing has not answered yet. An earlier successful drawing is not its receipt. */
  finalApplyPending?: true;
  /** How many times the run was sent back at its end to answer edits. */
  finishNudges?: number;
  /** When the last "draw" or "close" the run acted on was asked (so each is acted on once). */
  requestAt?: number;
}

/** `RunOptions.liveBoard`: present only with the Labs switch on. */
export interface LiveBoardOptions {
  /** The run answers a message the person sent themselves: asking for a drawing in it moves the chat to Canvas (`board_open`). */
  asks?: boolean;
  /** The host's own choice of model, by name, for a run that names none: what it costs is shown on the board. */
  model?: string;
  mode: BoardMode;
  /** The side of the Chat | Canvas switch that a new chat starts on. A chat that exists keeps it itself (`Conversation.canvas`). */
  canvas?: boolean;
  /** The person asked for a board for this task ("Draw this on a board"). */
  draw?: boolean;
  board?: BoardTarget;
  /** "Continue from this board": the earlier task whose frame this one reads and links back to. */
  continueFrom?: string;
  /** Display name of the person who started the task. */
  owner?: string;
}

export const APPLY_ACTION = "canvas.liveboard.apply.v1";
/** The board kit in use on this device: `{ inUse: true }` answers with that one alone. */
export const KITS_ACTION = "canvas.kit.list.v1";
export const BUILDER_KITS_ACTION = "builder.kit.list.v1";
export const READ_ACTION = "canvas.liveboard.read.v1";
export const FORGET_ACTION = "canvas.board.forget.v1";
export const BOARD_ACTION = "agent.run.board.v1";

export const MAX_STEPS = 60;
export const MAX_TEXT = 300;
export const MAX_DETAIL_LINES = 12;
export const MAX_SIDE_ITEMS = 20;
export const MAX_NOTES = 40;
export const MAX_EDITS = 200;
export const MAX_EDIT_TEXT = 2000;
/** The longest id Canvas's manifest takes for a task, a step or anything else it keys a frame by (and an adopted shape's). */
export const MAX_KEY = 64;
/** Ids Canvas takes as keys: what the Agent may send as a task, step, idea, note or link id. */
export const KEY_ID = /^[A-Za-z0-9._:-]{1,64}$/;
/** A plan or checklist this long gets a board on its own in Automatic. */
export const AUTO_MIN_STEPS = 3;
/** How often a run is sent back at its end to answer edits before they are left for the owner. */
export const MAX_FINISH_NUDGES = 2;
