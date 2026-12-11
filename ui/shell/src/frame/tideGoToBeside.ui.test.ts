// @vitest-environment happy-dom
// Tide (command.html#tide): "an item opens in the pane that owns it, or splits beside the focused pane". With the lab
// on, a live toast from an app whose pane is closed, or that is not open in this workspace, offers Open <app> beside.
// Only the press opens the app in a new pane beside the focused one; it never closes a pane, never runs the toast's own
// action, and the toast then belongs to the new pane. With the lab off, for Mini's own notices, another workspace's, an
// app that is off, or no free column, there is no button.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { labTide, labTideLine } from "../state/labSignals";
import { apps, contexts, focusedId, layout, toast, toasts, winW } from "../state/store";
import { emptyLayout, type ShellLayout } from "../state/layout";
import { Toasts } from "./Overlays";
import { GO_TO_NAME_MAX, besideLabel, besidePane, besidePress } from "./tideGoTo";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOTES = "dev.mini.notes";
const EDITOR = "dev.mini.editor";
const app = (id: string, name: string, o: { enabled?: boolean; slots?: string[] } = {}) => ({
  id, enabled: o.enabled ?? true, scope: { kind: "user" },
  manifest: { name, capabilities: [], views: [{ id: "main", slots: o.slots ?? ["pane"] }], entry: { ui: "ui/index.html" } },
}) as never;
const pane = (id: string, appId = EDITOR) => ({ id, appId, viewId: "main", slot: "pane" as const });
const onePane = (): ShellLayout => ({ ...emptyLayout(1), items: [pane("p2")] });
const full = (): ShellLayout => ({ ...emptyLayout(3), items: [pane("a"), pane("b"), pane("c")] });

interface Action { label: string; kind?: string; run: () => void }
interface Item { id: string | number; text: string; actions?: Action[] }
let root: HTMLElement;
const items = () => must(stack.props.at(-1), "toast stack props").items as Item[];
const item = (id: number) => must(items().find((t) => t.id === id), `toast ${id}`);
const labels = (id: number) => (item(id).actions ?? []).map((a) => a.label);
const draw = () => act(() => { render(h(Toasts, {}), root); });
const press = (id: number, label: string) => act(() => { must(item(id).actions?.find((a) => a.label === label), label).run(); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  stack.props = [];
  toasts.value = [];
  winW.value = 1600;
  apps.value = [app(NOTES, "Notes"), app(EDITOR, "Editor")];
  layout.value = onePane();
  focusedId.value = "p2";
  labTide.value = true;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false;
  labTideLine.value = false;
  toasts.value = [];
  apps.value = [];
  layout.value = emptyLayout();
  focusedId.value = null;
  contexts.value = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("which app a live notice can open beside", () => {
  it("is the app when its pane is closed or it is not open here, it is on, and a column is free", () => {
    expect(besidePane({ source: { app: NOTES, item: "gone" } }, onePane(), "", "Notes", 3)).toEqual({ app: NOTES });
    expect(besidePane({ source: { app: NOTES } }, onePane(), "", "Notes", 3)).toEqual({ app: NOTES });
  });
  it("is none when Go to can reach a pane, for Mini's own notices, or another workspace's", () => {
    expect(besidePane({ source: { app: EDITOR, item: "p2" } }, onePane(), "", "Editor", 3)).toBeNull();
    expect(besidePane({ source: { app: EDITOR } }, onePane(), "", "Editor", 3)).toBeNull();
    expect(besidePane({}, onePane(), "", "Mini", 3)).toBeNull();
    expect(besidePane({ source: { app: "core" } }, onePane(), "", "Mini", 3)).toBeNull();
    expect(besidePane({ source: { app: NOTES, item: "gone", workspace: "w2" } }, onePane(), "w1", "Notes", 3)).toBeNull();
  });
  it("is none for an app that is off, gone or can't be a pane", () => {
    apps.value = [app(NOTES, "Notes", { enabled: false }), app(EDITOR, "Editor")];
    expect(besidePane({ source: { app: NOTES } }, onePane(), "", "Notes", 3)).toBeNull();
    apps.value = [app(NOTES, "Notes", { slots: ["dock"] }), app(EDITOR, "Editor")];
    expect(besidePane({ source: { app: NOTES } }, onePane(), "", "Notes", 3)).toBeNull();
    expect(besidePane({ source: { app: "dev.mini.mail" } }, onePane(), "", "Mail", 3)).toBeNull();
  });
  it("never closes a pane: with every column taken, or a window that holds one pane, it is none", () => {
    expect(besidePane({ source: { app: NOTES } }, full(), "", "Notes", 3)).toBeNull();
    expect(besidePane({ source: { app: NOTES } }, onePane(), "", "Notes", 1)).toBeNull();
  });
  it("names the app on the button, or not when the name is long", () => {
    expect(besideLabel("Notes")).toBe("Open Notes beside");
    expect(besideLabel("x".repeat(GO_TO_NAME_MAX + 1))).toBe("Open beside");
    expect(besideLabel(" ")).toBe("Open beside");
  });
});

describe("the toast", () => {
  it("offers Open Notes beside its own action; only the press opens it, and the toast then belongs to the new pane", () => {
    const undo = vi.fn();
    const id = toast("Note moved to Trash", { from: "Notes", source: { app: NOTES, item: "gone" }, action: "Undo", onAction: undo });
    draw();
    expect(labels(id)).toEqual(["Open Notes beside", "Undo"]);
    expect(item(id).actions?.[0]?.kind).toBe("ghost");
    // Nothing opens until the press.
    expect(layout.value.items.map((i) => i.appId)).toEqual([EDITOR]);
    press(id, "Open Notes beside");
    const its = layout.value.items;
    expect(its.map((i) => i.appId)).toEqual([EDITOR, NOTES]);
    const fresh = must(its[1], "new pane").id;
    expect(focusedId.value).toBe(fresh);
    expect(undo).not.toHaveBeenCalled();
    const t = must(toasts.value.find((x) => x.id === id), "toast");
    expect(t.source).toEqual({ app: NOTES, item: fresh });
    // In the new pane now: no button; moving away offers Go to that pane, not a second Open beside.
    expect(labels(id)).toEqual(["Undo"]);
    act(() => { focusedId.value = "p2"; });
    expect(labels(id)).toEqual(["Go to Notes", "Undo"]);
  });

  it("offers it for a notice the host raised for an app not open here", () => {
    const id = toast("New mail from Dana", { from: "Notes", source: { app: NOTES } });
    draw();
    expect(labels(id)).toEqual(["Open Notes beside"]);
  });

  it("offers nothing with every column taken, for another workspace's notice, or Mini's own", () => {
    contexts.value = { local: [], active: { workspace: "here" } } as never;
    layout.value = full();
    focusedId.value = "a";
    const closed = toast("Saved", { from: "Notes", source: { app: NOTES, item: "gone" } });
    const away = toast("Synced", { from: "Notes", source: { app: NOTES, item: "gone", workspace: "elsewhere" } });
    const own = toast("Copied");
    draw();
    expect(item(closed).actions).toBeUndefined();
    expect(item(away).actions).toBeUndefined();
    expect(item(own).actions).toBeUndefined();
    // A column frees up: the button comes.
    act(() => { layout.value = { ...emptyLayout(2), items: [pane("a"), pane("b")] }; });
    expect(labels(closed)).toEqual(["Open Notes beside"]);
    expect(item(away).actions).toBeUndefined();
  });

  it("has no button with Tide off", () => {
    labTide.value = false;
    const id = toast("Saved", { from: "Notes", source: { app: NOTES, item: "gone" } });
    draw();
    expect(item(id).actions).toBeUndefined();
  });

  it("does nothing on a press once Tide went off, the app went off, a pane opened or the columns filled", () => {
    const id = toast("Saved", { from: "Notes", source: { app: NOTES } });
    const t = must(toasts.value.find((x) => x.id === id));
    labTide.value = false;
    expect(besidePress(t)).toBeNull();
    labTide.value = true;
    apps.value = [app(NOTES, "Notes", { enabled: false }), app(EDITOR, "Editor")];
    expect(besidePress(t)).toBeNull();
    apps.value = [app(NOTES, "Notes"), app(EDITOR, "Editor")];
    layout.value = { ...emptyLayout(2), items: [pane("p2"), pane("n1", NOTES)] };
    expect(besidePress(t)).toBeNull();
    layout.value = full();
    expect(besidePress(t)).toBeNull();
    expect(layout.value.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    layout.value = onePane();
    expect(besidePress(t)).not.toBeNull();
    expect(layout.value.items.map((i) => i.appId)).toEqual([EDITOR, NOTES]);
  });
});
