// @vitest-environment happy-dom
// The palette commands for arranging panes: listed, announced, undoable, focus kept on the moved pane.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PALETTE_COMMANDS, runCommand } from "./commands";
import { commandQuestion } from "./paneCommands";
import { CORE, type ShellLayout } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { focusedId, layout, layoutHistory, toasts, winW } from "../state/store";
import { assertiveText, pendingAnnouncement, politeText, resetAnnouncements } from "../state/announce";

vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));
const pane = (id: string) => ({ id, appId: CORE, viewId: id, slot: "pane" as const });
const set = (l: ShellLayout, focus: string) => { layout.value = l; focusedId.value = focus; layoutHistory.value = emptyHistory; toasts.value = []; resetAnnouncements(); };
const ids = () => layout.value.items.filter((i) => i.slot === "pane").map((i) => i.id);
const entry = (n: string) => PALETTE_COMMANDS.find((c) => c.name === n)!;

const tick = () => Promise.resolve();
beforeEach(() => { winW.value = 2400; set({ mode: 2, items: [pane("a"), pane("b")] }, "a"); });

describe("pane commands", () => {
  it("are in the palette and only offered when they can work", async () => {
    for (const n of ["layout.restoreDefault", "layout.undo", "pane.move.left", "pane.move.right", "pane.move.up", "pane.move.down", "pane.swapNext", "pane.toNewPane"]) expect(entry(n)).toBeTruthy();
    expect(entry("pane.move.left").available()).toBe(false); // already leftmost
    expect(entry("pane.move.right").available()).toBe(true);
    expect(entry("layout.undo").available()).toBe(false);
  });

  it("moves the focused pane, announces it, keeps it focused, and undoes", async () => {
    expect(runCommand("pane.move.right")).toBe(true);
    expect(ids()).toEqual(["b", "a"]);
    expect(focusedId.value).toBe("a");
    expect(pendingAnnouncement("arrange")).toMatch(/moved/i); // coalesced for 200 ms, like every arrange announcement
    expect(entry("layout.undo").available()).toBe(true);
    runCommand("layout.undo");
    expect(ids()).toEqual(["a", "b"]);
    await tick();
    expect(politeText.value).toBe("Layout change undone.");
  });

  it("swaps with the next pane, wrapping around", async () => {
    set({ mode: 2, items: [pane("a"), pane("b")] }, "b");
    runCommand("pane.swapNext");
    expect(ids()).toEqual(["b", "a"]);
    expect(focusedId.value).toBe("b");
  });

  it("says so when a move is impossible", async () => {
    runCommand("pane.move.left");
    await tick();
    expect(assertiveText.value).not.toBe("");
    expect(entry("layout.undo").available()).toBe(false);
  });

  it("restores the default with an announcement and a visible Undo", async () => {
    runCommand("layout.restoreDefault");
    expect(layout.value.mode).toBe(1);
    expect(ids()).toEqual(["a", "b"]);
    await tick();
    expect(politeText.value).toMatch(/restored to default/i);
    const t = toasts.value[0]!;
    expect(t.action).toBe("Undo");
    t.onAction!();
    expect(layout.value.mode).toBe(2);
    runCommand("layout.restoreDefault");
    runCommand("layout.restoreDefault");
    await tick();
    expect(politeText.value).toMatch(/already the default/i);
  });

  it("asks its one line in the palette only when a restore would change something (SHL-22)", () => {
    expect(commandQuestion("layout.restoreDefault")).toEqual({ line: "Put the panes back to the default? Undo stays in the toast.", button: "Restore" });
    runCommand("layout.restoreDefault");
    expect(commandQuestion("layout.restoreDefault")).toBeNull(); // already the default: nothing to ask
    expect(commandQuestion("layout.restoreDefault", { always: true })).not.toBeNull(); // a palette in its own window cannot tell
    expect(commandQuestion("layout.undo")).toBeNull(); // Undo layout change runs at once, as before
    expect(commandQuestion(undefined)).toBeNull();
  });
});
