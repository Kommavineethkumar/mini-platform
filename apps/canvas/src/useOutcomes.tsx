// What came of this board, wired to it: which tasks and questions there are (outcomes.ts), where a press on a row goes, the row of the
// More menu, and the panel while it is open. On the team's own board only; anywhere else there is nothing to open. The panel is a file
// of its own, read when it first opens.
import type { ComponentChild, ComponentType } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CollabScope } from "@mini/types";
import type { ShapeTask, TaskPlace } from "./boardTasks";
import type { MoreRow } from "./boardMenus";
import type { ThreadId, ThreadView } from "./feedback";
import type { ShapeId } from "./model";
import { madeTasks, questionsOf } from "./outcomes";
import type { OutcomesProps } from "./OutcomesPanel";
import type { CanvasChat } from "./panelHooks";
import type { ShareDraft } from "./ShareOutcomes";
import { boardsHere } from "./sessionBoards";
import type { Stored } from "./workshop";

/** Below this a panel covers the board (styles.css). */
const NARROW = "(max-width: 560px)";
export const OUTCOMES = "What came of this board";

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
  links: ReadonlyMap<ShapeId, ShapeTask>; place: TaskPlace | undefined; reading: boolean;
  has(id: ShapeId): boolean;
  views: readonly ThreadView[]; comments: { status: string; error: string | null; retry: (() => void) | undefined };
  workshop: readonly Stored<unknown>[];
  me: string; readOnly: boolean; online: boolean; chat: CanvasChat;
  /** Selects a shape and brings it into view; one hidden in Layers cannot be shown. */
  show(shape: ShapeId): void; hidden(shape: ShapeId): boolean; toast(text: string): void; focusBoard(): void;
  openThread(id: ThreadId): void; openWorkshop(): void; openChat(): void;
}): Outcomes | null {
  const { scope, open, chat } = o, Panel = usePanel(open && !!scope);
  // Whether a shape is still there changes with the board, so its answers are part of what the list is made of.
  const there = [...o.links.keys()].filter(o.has).join(" ");
  const made = useMemo(() => madeTasks(o.links, o.has, o.workshop), [o.links, o.workshop, there]);
  const questions = useMemo(() => questionsOf(o.views), [o.views]);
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
  return {
    some: made.length + questions.length > 0, open,
    row: { label: OUTCOMES, icon: "flag", check: open, run: () => o.setOpen(!open) },
    panel: open && Panel && (
      <Panel key={scope.key} board={name} made={made} questions={questions} place={o.place} me={o.me} readOnly={o.readOnly}
        reading={o.reading || (o.comments.status === "loading" && !o.comments.error)}
        problem={o.comments.error ? { text: "The comments could not be opened, so questions are not listed.", retry: o.comments.retry } : null}
        share={chat.status === "ready" && chat.canWrite ? { kind: project ? "project" : "workspace", name, online: o.online, send: (text, id) => chat.send(text, id) } : null}
        draft={drafts.current.draft} goTo={goTo} openThread={o.openThread} openWorkshop={o.openWorkshop} openChat={o.openChat} onClose={() => o.setOpen(false)} />
    ),
  };
}
