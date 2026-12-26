// "Talk about these in a session": a column's open tasks, or the selected ones, as cards for a live session in Creative
// (docs/design/cross-app-flow.md). A card is a task's title and the way back to it, nothing else of the task. Creative asks
// which cards and which session before it adds anything, so Board asks nothing. Offered only while Creative is here and on.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini, sendToSession, sessionCardsHere, SESSION_CARDS_LIMITS, type SessionCardsSend } from "@mini/sdk";
import { IconButton, MenuItem, Popover } from "@mini/kit";
import type { Board, Task } from "./core";

export const TALK_LABEL = "Talk about these in a session";
export const TALK_ICON = "users";
const MENU_WIDTH = 248;

/** Whether Creative is here and on. Asked while there is something to send, and again when the apps change. */
export function useCreativeHere(want: boolean): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (!want) return;
    let live = true;
    const ask = () => void sessionCardsHere(mini).then((a) => a === "on", () => false).then((yes) => { if (live) setHere(yes); });
    ask();
    const off = mini.on("apps.changed", ask);
    return () => { live = false; off(); };
  }, [want]);
  return want && here;
}

/** The tasks as Creative takes them: the titles, in the order given, each with the way back to its task. */
export const talkAbout = (title: string, tasks: readonly Pick<Task, "id" | "title">[]): SessionCardsSend => ({
  from: "board", title, kind: "meeting",
  cards: tasks.map((t) => ({ text: t.title, back: { view: "main", params: { task: t.id } } })),
});

/** What selected tasks are called together: their column when they share one, else the board. */
export function selectionTitle(tasks: readonly Pick<Task, "column">[], board: Board): string {
  const [first] = tasks;
  const column = first && tasks.every((t) => t.column === first.column) ? board.columns.find((c) => c.id === first.column)?.name : undefined;
  return column ?? board.project?.name ?? board.workspace?.name ?? "Board";
}

/** The tasks top to bottom as the board or the table draws them; one that is not drawn stays where it was, after the others. */
export function asOnScreen(tasks: readonly Task[]): Task[] {
  const at = new Map([...document.querySelectorAll<HTMLElement>("[data-task]")].map((el, i) => [el.dataset.task ?? "", i]));
  return [...tasks].sort((a, b) => (at.get(a.id) ?? at.size) - (at.get(b.id) ?? at.size));
}

/** Opens Creative with these tasks. Says when some stayed behind, or why it did not open. */
export async function talkInSession(title: string, tasks: readonly Task[], say: (words: string) => void): Promise<void> {
  const sent = await sendToSession(mini, talkAbout(title, tasks));
  const most = SESSION_CARDS_LIMITS.cards;
  if (!sent.ok) { mini.ui.toastError(sent.message); say(sent.message); return; }
  if (tasks.length <= most) return;
  const words = `The first ${most} of ${tasks.length} went to Creative.`;
  mini.ui.toast(words); say(words);
}

/** The menu of one column: "More" beside its name. */
export function ColumnMenu({ name, onTalk }: { name: string; onTalk: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  const open = () => {
    const r = root.current?.getBoundingClientRect();
    setAt(at || !r ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
  };
  return (
    <span ref={root} class="col-more">
      <IconButton icon="more" size={13} label={`More for ${name}`} haspopup="menu" expanded={!!at} onClick={open} />
      {at && <Popover x={at.x} y={at.y} width={MENU_WIDTH} label={name} onClose={() => setAt(null)}>
        <MenuItem icon={TALK_ICON} onClick={() => { setAt(null); onTalk(); }}>{TALK_LABEL}</MenuItem>
      </Popover>}
    </span>
  );
}
