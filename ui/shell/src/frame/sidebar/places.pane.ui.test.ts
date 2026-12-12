// @vitest-environment happy-dom
// Gravity, with Pins as places (sidebar.html#places, "Open app & split panes": "A pin opens in the focused pane, or in the pane
// that already shows its page"). With two Notes panes side by side, going back to a pinned note opens it in the pane that
// already shows it, else in the focused Notes pane, and no longer always in the first one. Notes, the Editor, the Reader and the
// Agent say which pinned item their pane shows (`gravity.place`); the shell keeps it only from them, only while the lab is on. The real
// shell bridge and store; nothing mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ViewItem } from "../../state/layout";
import { labGravity } from "../../state/labSignals";
import { clearPlacePanes, paneForPlace, placePanes, placeShown } from "../../state/gravityPlacePane";
import { parseGravityPlace } from "../../state/gravityPlacePaneMsg";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts } from "../../state/store";
import { markReady, registerFrame } from "../bridge";
import { wireGravityBrowser } from "../gravityBrowser";
import { sidebarCommand } from "./commands";

const HOST = "http://127.0.0.1:7410";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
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

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const acts = [{ id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }];
const note = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, actions: acts, ...extra });

let left: ReturnType<typeof frame>;
let right: ReturnType<typeof frame>;
beforeEach(() => {
  heard.length = 0;
  toasts.value = [];
  labGravity.value = true;
  clearPlacePanes();
  wireGravityBrowser();
  apps.value = [app(N, "Notes"), app(E, "Editor")];
  layout.value = { mode: 2, items: [v("notes-l", N), v("notes-r", N), v("ed", E)] } as never;
  focusedId.value = "notes-r";
  left = frame(N, "notes-l");
  right = frame(N, "notes-r");
  frame(E, "ed");
});
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labGravity.value = false; clearPlacePanes(); });

describe("which pane a place opens in", () => {
  it("opens in the focused Notes pane, not the first one", async () => {
    await sidebarCommand(note("q"), "activate");
    expect(focusedId.value).toBe("notes-r");
    expect(heard).toEqual(["notes-r:activate"]);
    heard.length = 0;
    await sidebarCommand(note("q"), "action", { action: "place" });
    expect(heard).toEqual(["notes-r:action:place"]);
  });

  it("opens in the pane that already shows it, even when another Notes pane is focused", async () => {
    left.say({ type: "gravity.place", row: "q" });
    expect(placePanes.value.get("notes-l")).toEqual({ appId: N, id: "q" });
    await sidebarCommand(note("q"), "action", { action: "place" });
    expect(focusedId.value).toBe("notes-l");
    expect(heard).toEqual(["notes-l:action:place"]);
    // Another note still opens in the focused pane.
    heard.length = 0;
    await sidebarCommand(note("other"), "activate");
    expect(heard).toEqual(["notes-l:activate"]);
  });

  it("keeps the old choice with the lab off, for a row that is no place, and when the focused pane is another app's", async () => {
    labGravity.value = false;
    await sidebarCommand(note("q"), "activate");
    expect(heard).toEqual(["notes-l:activate"]);
    labGravity.value = true;
    heard.length = 0;
    focusedId.value = "notes-r";
    await sidebarCommand(note("plain", { actions: [{ id: "unpin", label: "Unpin" }] }), "activate");
    expect(heard).toEqual(["notes-l:activate"]);
    heard.length = 0;
    focusedId.value = "ed";
    await sidebarCommand(note("q"), "activate");
    expect(heard).toEqual(["notes-l:activate"]);
  });

  it("ignores a pane that is not on screen", async () => {
    layout.value = { mode: 1, items: [v("notes-l", N), v("notes-r", N), v("ed", E)] } as never;
    right.say({ type: "gravity.place", row: "q" });
    focusedId.value = "notes-l";
    await sidebarCommand(note("q"), "activate");
    expect(heard).toEqual(["notes-l:activate"]);
  });
});

describe("what a pane says it shows", () => {
  it("is kept only from Notes, the Editor, the Reader and the Agent, only with the lab on, and forgotten on reload or lab off", () => {
    labGravity.value = false;
    left.say({ type: "gravity.place", row: "q" });
    expect(placePanes.value.size).toBe(0);
    labGravity.value = true;
    frame("dev.mini.browser", "br").say({ type: "gravity.place", row: "t1" });
    frame("dev.mini.files", "fi").say({ type: "gravity.place", row: "f1" });
    expect(placePanes.value.size).toBe(0);
    const ag = frame("dev.mini.agent", "ag");
    ag.say({ type: "gravity.place", row: "c1" });
    expect(placePanes.value.get("ag")).toEqual({ appId: "dev.mini.agent", id: "c1" });
    ag.say({ type: "gravity.place", row: null });
    expect(placePanes.value.size).toBe(0);
    left.say({ type: "gravity.place", row: "q" });
    right.say({ type: "gravity.place", row: "r" });
    expect([...placePanes.value.keys()]).toEqual(["notes-l", "notes-r"]);
    right.say({ type: "gravity.place", row: null });
    expect([...placePanes.value.keys()]).toEqual(["notes-l"]);
    markReady(left.ctx);
    expect(placePanes.value.size).toBe(0);
    left.say({ type: "gravity.place", row: "q" });
    labGravity.value = false;
    expect(placePanes.value.size).toBe(0);
  });

  it("is checked: an id the host would take, or null", () => {
    expect(parseGravityPlace({ row: "src/util.ts" })).toEqual({ type: "gravity.place", row: "src/util.ts" });
    expect(parseGravityPlace({ row: null })).toEqual({ type: "gravity.place", row: null });
    for (const id of [undefined, "", " q", "q\n", 4, "x".repeat(201)]) expect(parseGravityPlace({ row: id })).toBeNull();
  });

  it("chooses by the rules, purely", () => {
    const panes = [
      { id: "a", appId: N, viewId: "main", onScreen: true },
      { id: "b", appId: N, viewId: "main", onScreen: true },
      { id: "c", appId: N, viewId: "side", onScreen: true },
    ];
    const shows = new Map([["b", { appId: N, id: "q" }], ["c", { appId: N, id: "z" }]]);
    expect(paneForPlace({ appId: N, id: "q" }, panes, "a", "main", shows)).toBe("b");
    expect(paneForPlace({ appId: N, id: "x" }, panes, "a", "main", shows)).toBe("a");
    expect(paneForPlace({ appId: N, id: "z" }, panes, null, "main", shows)).toBeNull(); // not the app's main view
    expect(paneForPlace({ appId: E, id: "q" }, panes, "a", "main", shows)).toBeNull(); // another app's item
    placeShown("a", N, "q");
    placeShown("a", N, "q");
    expect(placePanes.value.get("a")).toEqual({ appId: N, id: "q" });
  });
});

describe("a row asked into one pane (Kin's Open beside, two rows of one app)", () => {
  it("is shown in the pane named, though another Notes pane is focused or says it shows that note", async () => {
    right.say({ type: "gravity.place", row: "q" });
    await sidebarCommand(note("q"), "activate", {}, "notes-l");
    expect(focusedId.value).toBe("notes-l");
    expect(heard).toEqual(["notes-l:activate"]);
  });

  it("asks no other pane when the one named has no frame, so the row never lands in the other pane", async () => {
    regs.shift()?.unregister(); // the left pane's frame
    expect(await sidebarCommand(note("q"), "activate", {}, "notes-l")).toBeNull();
    expect(heard).toEqual([]);
  });
});
