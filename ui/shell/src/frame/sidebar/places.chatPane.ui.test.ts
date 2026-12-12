// @vitest-environment happy-dom
// Gravity, with Pins as places (sidebar.html#places, "Open app & split panes": "A pin opens in the focused pane, or in the pane
// that already shows its page"), for Agent chats. Round fifty-eight gave pinned chats only the focused-pane rule; now each Agent
// pane says which pinned chat it shows (`gravity.place`, apps/agent/src/core/placePane.ts), so going back to a pinned chat opens
// it in the Agent pane that already shows it, and another pane's chat is not replaced. The real shell bridge and store; nothing
// mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ViewItem } from "../../state/layout";
import { labGravity } from "../../state/labSignals";
import { clearPlacePanes, placePanes } from "../../state/gravityPlacePane";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts } from "../../state/store";
import { markReady, registerFrame } from "../bridge";
import { wireGravityBrowser } from "../gravityBrowser";
import { sidebarCommand } from "./commands";

const HOST = "http://127.0.0.1:7410";
const A = "dev.mini.agent";
const regs: { unregister(): void }[] = [];
/** Which pane answered each sidebar command, as "pane:command:action". */
const heard: string[] = [];

function frame(appId: string, itemId: string) {
  const win = {
    postMessage: (m: Record<string, unknown>) => {
      if (m.type !== "command" || typeof m.name !== "string" || !m.name.startsWith("sidebar.")) return;
      const a = m.args as { action?: string };
      heard.push(`${itemId}:${m.name.slice(8)}${a.action ? `:${a.action}` : ""}`);
      queueMicrotask(() => say({ type: "commandResult", re: m.id, output: { done: true } }));
    },
  } as unknown as Window;
  const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, say };
}

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock"] }, { id: "panel", title: name, slots: ["sidebar-panel"] }] } }) as never;
const v = (id: string, viewId = "main", slot = "pane"): ViewItem => ({ id, appId: A, viewId, slot } as ViewItem);
const acts = [{ id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }, { id: "archive", label: "Archive" }];
const chat = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: A, id, kind: "chat", title: `Chat ${id}`, actions: acts, ...extra });

let left: ReturnType<typeof frame>;
let right: ReturnType<typeof frame>;
beforeEach(() => {
  heard.length = 0;
  toasts.value = [];
  labGravity.value = true;
  clearPlacePanes();
  wireGravityBrowser();
  apps.value = [app(A, "Agent")];
  layout.value = { mode: 2, items: [v("ag-l"), v("ag-r")] } as never;
  focusedId.value = "ag-r";
  left = frame(A, "ag-l");
  right = frame(A, "ag-r");
});
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labGravity.value = false; clearPlacePanes(); });

describe("a pinned Agent chat opens in the pane that shows it", () => {
  it("goes back in the left pane that shows it, though the right pane is focused", async () => {
    left.say({ type: "gravity.place", row: "ring" });
    expect(placePanes.value.get("ag-l")).toEqual({ appId: A, id: "ring" });
    await sidebarCommand(chat("ring"), "action", { action: "place" });
    expect(focusedId.value).toBe("ag-l");
    expect(heard).toEqual(["ag-l:action:place"]);
    // Pressing the row itself lands there too.
    heard.length = 0;
    focusedId.value = "ag-r";
    await sidebarCommand(chat("ring"), "activate");
    expect(heard).toEqual(["ag-l:activate"]);
  });

  it("opens another pinned chat in the focused pane, so the left pane's chat is not replaced", async () => {
    left.say({ type: "gravity.place", row: "ring" });
    await sidebarCommand(chat("queues"), "activate");
    expect(focusedId.value).toBe("ag-r");
    expect(heard).toEqual(["ag-r:activate"]);
  });

  it("follows what the pane says now: a pane that moved to another chat or to none no longer counts", async () => {
    left.say({ type: "gravity.place", row: "ring" });
    left.say({ type: "gravity.place", row: "other" });
    await sidebarCommand(chat("ring"), "activate");
    expect(heard).toEqual(["ag-r:activate"]);
    heard.length = 0;
    left.say({ type: "gravity.place", row: "ring" });
    left.say({ type: "gravity.place", row: null });
    await sidebarCommand(chat("ring"), "activate");
    expect(heard).toEqual(["ag-r:activate"]);
  });

  it("keeps the old choice with the lab off, for a chat that is no place, and for a panel or a pane not on screen", async () => {
    left.say({ type: "gravity.place", row: "ring" });
    labGravity.value = false;
    await sidebarCommand(chat("ring"), "activate");
    expect(heard).toEqual(["ag-l:activate"]); // the app's first pane, as before
    labGravity.value = true;
    heard.length = 0;
    left.say({ type: "gravity.place", row: "plain" });
    await sidebarCommand(chat("plain", { actions: [{ id: "pin", label: "Pin to top" }, { id: "archive", label: "Archive" }] }), "activate");
    expect(heard).toEqual(["ag-l:activate"]); // not a place: the old choice, which is the first pane
    heard.length = 0;
    // A sidebar panel that says it shows the chat is not the main view, and a pane off screen is not on screen.
    layout.value = { mode: 1, items: [v("ag-l"), v("ag-r"), v("ag-p", "panel", "sidebar-panel")] } as never;
    const panel = frame(A, "ag-p");
    focusedId.value = "ag-l";
    clearPlacePanes();
    panel.say({ type: "gravity.place", row: "ring" });
    right.say({ type: "gravity.place", row: "ring" });
    await sidebarCommand(chat("ring"), "activate");
    expect(heard).toEqual(["ag-l:activate"]);
  });

  it("never takes the word with the lab off, and forgets it when the pane reloads", () => {
    labGravity.value = false;
    left.say({ type: "gravity.place", row: "ring" });
    expect(placePanes.value.size).toBe(0);
    labGravity.value = true;
    left.say({ type: "gravity.place", row: "ring" });
    markReady(left.ctx);
    expect(placePanes.value.size).toBe(0);
  });
});
