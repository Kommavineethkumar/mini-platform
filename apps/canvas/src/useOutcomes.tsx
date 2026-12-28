// What came of this board, wired to it: which tasks and questions there are (outcomes.ts), where a press on a row goes, the row of the
// More menu, and the panel while it is open. On the team's own board only; anywhere else there is nothing to open. The panel is a file
// of its own, read when it first opens.
import type { ComponentChild, ComponentType } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { boardNow, LIST_PEOPLE, UPDATE_TASK } from "./boardTasks";
import type { MoreRow } from "./boardMenus";
import type { ThreadId, ThreadView } from "./feedback";
import type { ShownState } from "./frameStands";
import { giveTask } from "./handToWhom";
import { leadsOf, undecided } from "./voteLeads";
import { readPeople, type BoardTasks } from "./MakeTask";
import type { Doc, ShapeId } from "./model";
import { madeTasks, questionsOf } from "./outcomes";
import type { OutcomesProps } from "./OutcomesPanel";
import type { CanvasChat } from "./panelHooks";
import type { ShareDraft } from "./ShareOutcomes";
import { boardsHere } from "./sessionBoards";
import type { Asks } from "./useAsks";
import type { Stored } from "./workshop";

/** Below this a panel covers the board (styles.css). */
const NARROW = "(max-width: 560px)";
export const OUTCOMES = "What came of this board";
/** Giving a task may wait for an approval. */
const GIVE_MS = 90_000;

let loaded: ComponentType<OutcomesProps> | null = null;
function usePanel(open: boolean): ComponentType<OutcomesProps> | null {
  const [Panel, setPanel] = useState<{ it: ComponentType<OutcomesProps> } | null>(loaded && { it: loaded });
  useEffect(() => {
    if (!open || Panel) return;
    let live = true;
    void import("./OutcomesPanel").then((m) => { loaded = m.OutcomesPanel; if (live) setPanel({ it: m.OutcomesPanel }); });
    return () => { live = false; };
  }, [open, Panel]);
  return Panel?.it ?? null;
}

export interface Outcomes {
  /** Its row in the More menu; `some`: there is something to list, so it is not kept behind "More…". */
  row: MoreRow; some: boolean;
  panel: ComponentChild; open: boolean;
}

export function useOutcomes(o: {
  /** The team's own board, open and read; undefined on any other. */
  scope: CollabScope | undefined;
  open: boolean; setOpen(on: boolean): void;
  tasks: Pick<BoardTasks, "links" | "place" | "reading" | "makeOne" | "again">;
  /** What is on the board, and the dots on it while a dot vote's votes are shown. */
  doc: Doc; dots: ReadonlyMap<ShapeId, number> | null;
  /** Where the frames stand (FrameState.tsx). */
  frames: readonly ShownState[];
  has(id: ShapeId): boolean;
  views: readonly ThreadView[]; comments: { status: string; error: string | null; retry: (() => void) | undefined };
  workshop: readonly Stored<unknown>[];
  me: string; readOnly: boolean; online: boolean; chat: CanvasChat;
  /** Selects a shape and brings it into view; one hidden in Layers cannot be shown. */
  show(shape: ShapeId): void; hidden(shape: ShapeId): boolean; toast(text: string): void; focusBoard(): void;
  asks: Asks | null;
  /** Said in the board's own notice: what was done, or why it was not. */
  say(text: string, ok: boolean): void;
  openWorkshop(): void; openChat(): void;
}): Outcomes | null {
  const { scope, open, chat, asks } = o, { links, place } = o.tasks, Panel = usePanel(open && !!scope);
  // Whether a shape is still there changes with the board, so its answers are part of what the list is made of.
  const there = [...links.keys()].filter(o.has).join(" ");
  const made = useMemo(() => madeTasks(links, o.has, o.workshop, (id) => { const v = o.views.find((x) => (x.id as string) === id); return !v || v.orphan ? null : v.value.shape && o.has(v.value.shape) ? v.value.shape : v.value.frame; }), [links, o.workshop, there, o.views]);
  const questions = useMemo(() => questionsOf(o.views), [o.views]);
  // Read from every shape of the board, so only while the list is up.
  const dots = o.dots && [...o.dots].join(" "), leads = useMemo(() => (open ? leadsOf({ doc: o.doc, workshop: o.workshop, dots: o.dots, links, views: o.views }) : []), [open, o.doc, o.workshop, dots, links, o.views]);
  const deciding = useMemo(() => undecided(o.workshop), [o.workshop]);
  // What was typed for one board is never offered on another.
  const drafts = useRef<{ key: string; draft: ShareDraft }>({ key: "", draft: { text: null, sent: null } });
  if (!scope) return null;
  if (drafts.current.key !== scope.key) drafts.current = { key: scope.key, draft: { text: null, sent: null } };
  const goTo = (id: ShapeId) => {
    if (o.hidden(id)) { o.toast("This is hidden on the board. Show it again in Layers."); return; }
    o.show(id);
    // A narrow pane has no room beside the board: the list would cover the place it goes to.
    if (window.matchMedia?.(NARROW).matches) { o.setOpen(false); o.focusBoard(); }
  };
  const project = scope.label.project, name = boardsHere(scope).name;
  const thread = (id: ThreadId) => o.views.find((v) => v.id === id), where = scope.label.project ?? scope.label.workspace;
  return {
    some: made.length + questions.length > 0 || !!deciding, open,
    row: { label: OUTCOMES, icon: "flag", check: open, run: () => o.setOpen(!open) },
    panel: open && Panel && (
      <Panel key={scope.key} board={name} made={made} questions={questions} place={place} me={o.me} readOnly={o.readOnly}
        reading={o.tasks.reading || (o.comments.status === "loading" && !o.comments.error)}
        problem={o.comments.error ? { text: "The comments could not be opened, so questions are not listed.", retry: o.comments.retry } : null}
        share={chat.status === "ready" && chat.canWrite ? { kind: project ? "project" : "workspace", name, online: o.online, send: (text, id) => chat.send(text, id) } : null}
        where={where} leads={leads} deciding={deciding} frames={o.frames} makeOne={place ? o.tasks.makeOne : null} say={o.say}
        give={o.readOnly || !place ? null : {
          where,
          people: async () => { const list = readPeople(await mini.call<unknown>(LIST_PEOPLE, {}, { context: { ...place }, timeoutMs: 15_000 })); if (!list) throw new Error("No list of people."); return list; },
          give: async (task, to) => {
            const out = await giveTask({ task, to, read: () => boardNow(place, [task]), update: (input) => mini.call(UPDATE_TASK, input, { context: { ...place }, timeoutMs: GIVE_MS }) });
            o.tasks.again();
            return out;
          },
        }}
        ask={o.readOnly || !asks ? null : {
          answer: (id) => asks.open(id, true), again: asks.again, can: asks.canTell && asks.online,
          untold: (id) => { const v = thread(id); return !!v && asks.told(v) === "not"; },
          tell: async (id) => { const v = thread(id); if (v) await asks.tell(v); },
        }}
        draft={drafts.current.draft} goTo={goTo} openThread={(id) => asks?.open(id)} openWorkshop={o.openWorkshop} openChat={o.openChat} onClose={() => o.setOpen(false)} />
    ),
  };
}
