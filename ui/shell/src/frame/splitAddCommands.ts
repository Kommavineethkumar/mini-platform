// Add a web page or a chat in the next pane, from the command bar. These are the command bar's twins of the pane menu's Add rows
// (the note entry is "Add a note beside", frame/besideCommands.ts). Listed only while there is room for another pane. They have
// no toolbar button or setting of their own; spread into frame/commands.ts.
import { addToSplit, splitAddChoices, splitRoom, type SplitAddKind } from "../state/splitAdd";
import { paletteOpen } from "../state/store";

export const SPLIT_ADD_PAGE = "split.addPage";
export const SPLIT_ADD_CHAT = "split.addChat";

const run = (kind: SplitAddKind) => () => { paletteOpen.value = false; addToSplit(kind); };
const can = (kind: SplitAddKind) => () => splitRoom().ok && splitAddChoices().some((c) => c.kind === kind);

export const SPLIT_ADD_COMMANDS: Record<string, () => void> = {
  [SPLIT_ADD_PAGE]: run("page"),
  [SPLIT_ADD_CHAT]: run("chat"),
};

export const SPLIT_ADD_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  {
    name: SPLIT_ADD_PAGE, title: "Add a web page beside", sub: "A new tab in the next pane",
    keywords: ["new tab in split", "new tab", "web page", "browser", "beside", "next to", "split", "pane", "add", "option click"],
    icon: "globe", available: can("page"),
  },
  {
    name: SPLIT_ADD_CHAT, title: "Add a chat beside", sub: "Chat in the next pane",
    keywords: ["chat", "agent", "ask", "beside", "next to", "split", "pane", "add"],
    icon: "agent", available: can("chat"),
  },
];
