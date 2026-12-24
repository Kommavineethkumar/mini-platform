// @vitest-environment happy-dom
// Commands that were renamed in plain words (docs/dev/SIMPLE_FIRST.md) are still found by the word they had before.
import { describe, expect, it } from "vitest";
import { scoreItem } from "../state/rank";
import { CAIRN_PALETTE_COMMANDS } from "./cairnCommands";
import { CHROME_PALETTE_COMMANDS } from "./chromeCommands";
import { COMMONS_PALETTE_COMMANDS } from "./commonsCommands";
import { TAIL_PALETTE_COMMANDS } from "./pointerTailCommands";
import { RECEIPT_PALETTE_COMMANDS } from "./receiptCommands";
import { RIM_PALETTE_COMMANDS } from "./rimCommands";
import { TAPE_PALETTE_COMMANDS } from "./tapeCommands";

const ROWS = [...CAIRN_PALETTE_COMMANDS, ...CHROME_PALETTE_COMMANDS, ...COMMONS_PALETTE_COMMANDS, ...TAIL_PALETTE_COMMANDS, ...RECEIPT_PALETTE_COMMANDS, ...RIM_PALETTE_COMMANDS, ...TAPE_PALETTE_COMMANDS];
const found = (q: string) => ROWS.filter((c) => scoreItem({ id: c.name, kind: "view", title: c.title, sub: c.sub, keywords: c.keywords, icon: c.icon }, q) > 0).map((c) => c.title);

describe("a renamed command", () => {
  it.each([
    ["stones", "Pane notes"],
    ["leave a stone", "Leave a note on this pane"],
    ["stand in the commons", "Panes standing around you"],
    ["ambient rim", "Light on busy panes: bright"],
    ["pointer tail", "Show running work beside the pointer"],
    ["tape", "Desk history"],
    ["data receipt", "See what Mini keeps on this device"],
    ["band steps aside", "Keep the top bar in this pane"],
  ])("is found by its old words, %s", (old, title) => {
    expect(found(old)).toContain(title);
    expect(title.toLowerCase()).not.toContain(old);
  });
});
