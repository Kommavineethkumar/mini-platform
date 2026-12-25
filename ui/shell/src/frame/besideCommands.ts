// What sits beside the Chat, from the command bar. Opening a chat next to a page or a note is how a person works with the Agent; these
// two entries save them copying it across.
//  - "Add what's beside this to Chat": listed while an Agent view is on screen with a page, a note, a task… open beside it. It asks that
//    view to add them (the Agent reads them the way its own Add menu does, with the same approvals), and moves focus there. The Agent's
//    own Add menu offers the same as one row (apps/agent/src/ui/Composer.tsx).
//  - "Add a note beside": a new, empty note in the next pane, to write while the chat is open. Notes opens it ready to type.
// Neither has a toolbar button, a menu row or a setting: they are reached by search, and by the bar's own shortcut. Spread into
// frame/commands.ts.
import { besideWorldNow, answerBeside } from "../state/besideViews";
import { visibleFrames } from "../state/frames";
import { AGENT_APP } from "../state/labs";
import { appById, focusView, focusedId, layout, openView, paletteOpen, toast } from "../state/store";
import { columns } from "../state/layout";
import { mayMake } from "../state/teamWrites";
import { framesOf, post, type FrameCtx } from "./bridge";

export const BESIDE_ADD = "beside.add";
export const BESIDE_NEW_NOTE = "beside.note";
const NOTES_APP = "dev.mini.notes";

/** The Agent view the entry would ask: the focused one when it has something beside it, else the first on screen that does. */
export function besideTarget(): FrameCtx | undefined {
  const w = besideWorldNow();
  const ready = framesOf(AGENT_APP).filter((f) => f.ready && visibleFrames.peek().has(f.itemId) && answerBeside(f, w).length > 0);
  const order = new Map(columns(layout.peek()).map((it, i) => [it.id, i]));
  return ready.find((f) => f.itemId === focusedId.peek()) ?? ready.sort((a, b) => (order.get(a.itemId) ?? 99) - (order.get(b.itemId) ?? 99))[0];
}

const notesAvailable = () => !!appById.value.get(NOTES_APP)?.enabled && mayMake(NOTES_APP);

export const BESIDE_COMMANDS: Record<string, () => void> = {
  [BESIDE_ADD]: () => {
    paletteOpen.value = false;
    const agent = besideTarget();
    if (!agent) { toast("Nothing is open beside Chat to add.", { icon: "warn" }); return; }
    focusView(agent.itemId);
    post(agent, { type: "command", name: "beside.add", args: {} });
  },
  [BESIDE_NEW_NOTE]: () => {
    paletteOpen.value = false;
    if (!notesAvailable()) { toast("Notes is not available in this workspace.", { icon: "warn" }); return; }
    openView({ appId: NOTES_APP, placement: "beside", newInstance: true, params: { fresh: true } });
  },
};

export const BESIDE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  {
    name: BESIDE_ADD, title: "Add what's beside this to Chat", sub: "What is open next to Chat, as context for your message",
    keywords: ["beside", "next to", "split", "open pages", "this page", "this note", "context", "add context", "attach", "chat", "agent", "what's beside"],
    icon: "doc", available: () => !!besideTarget(),
  },
  {
    name: BESIDE_NEW_NOTE, title: "Add a note beside", sub: "A new note in the next pane, to write while you work",
    keywords: ["note", "new note", "jot", "write", "beside", "next to", "split", "pane"],
    icon: "doc", available: notesAvailable,
  },
];
