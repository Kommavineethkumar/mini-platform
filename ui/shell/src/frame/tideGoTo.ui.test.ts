// @vitest-environment happy-dom
// Tide (command.html#tide): "an item opens in the pane that owns it". With the lab on, a live toast an app raised from a
// pane that is open in this workspace, and not the pane the person is in, offers Go to <app>. Only the press moves focus
// there; nothing runs, the toast stays with its own action, and once that pane is focused the button goes. With the lab
// off, for Mini's own notices, a closed pane or another workspace's, there is no button.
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
import { clearLabUse, quietDays } from "../state/labUse";
import { apps, contexts, focusedId, layout, toast, toasts } from "../state/store";
import { emptyLayout, type ShellLayout } from "../state/layout";
import { Toasts } from "./Overlays";
import { GO_TO_NAME_MAX, goToLabel, goToPane, goToPress } from "./tideGoTo";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOTES = "dev.mini.notes";
const EDITOR = "dev.mini.editor";
const app = (id: string, name: string) => ({
  id, enabled: true, scope: { kind: "user" },
  manifest: { name, capabilities: [], views: [{ id: "main", slots: ["pane"] }], entry: { ui: "ui/index.html" } },
}) as never;
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" as const });
const twoPanes = (): ShellLayout => ({ ...emptyLayout(2), items: [pane("p1", NOTES), pane("p2", EDITOR)] });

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
  apps.value = [app(NOTES, "Notes"), app(EDITOR, "Editor")];
  layout.value = twoPanes();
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

describe("which pane a live notice can go to", () => {
  const l = twoPanes();
  it("is the pane that sent it, when it is open here and not the one in focus", () => {
    expect(goToPane({ source: { app: NOTES, item: "p1" } }, l, "", "p2", "Notes")).toEqual({ item: "p1" });
    expect(goToPane({ source: { app: NOTES, item: "p1" } }, l, "", "p1", "Notes")).toBeNull();
  });
  it("is none for Mini's own notices, a closed pane or another workspace's", () => {
    expect(goToPane({}, l, "", "p2", "Mini")).toBeNull();
    expect(goToPane({ source: { app: "core" } }, l, "", "p2", "Mini")).toBeNull();
    expect(goToPane({ source: { app: NOTES, item: "gone" } }, l, "", "p2", "Notes")).toBeNull();
    expect(goToPane({ source: { app: NOTES, item: "p1", workspace: "w2" } }, l, "w1", "p2", "Notes")).toBeNull();
  });
  it("for a notice the host raised with no pane, is the first pane of the app, unless the person is in one", () => {
    expect(goToPane({ source: { app: NOTES } }, l, "", "p2", "Notes")).toEqual({ item: "p1" });
    expect(goToPane({ source: { app: EDITOR } }, l, "", "p2", "Editor")).toBeNull();
    expect(goToPane({ source: { app: "dev.mini.mail" } }, l, "", "p2", "Mail")).toBeNull();
  });
  it("names the app on the button, or says its pane when the name is long", () => {
    expect(goToLabel("Notes")).toBe("Go to Notes");
    expect(goToLabel("x".repeat(GO_TO_NAME_MAX + 1))).toBe("Go to its pane");
    expect(goToLabel("  ")).toBe("Go to its pane");
  });
});

describe("the toast", () => {
  it("offers Go to Notes beside its own action, and only the press moves focus; the toast stays", () => {
    const undo = vi.fn();
    const id = toast("Note moved to Trash", { from: "Notes", source: { app: NOTES, item: "p1" }, action: "Undo", onAction: undo });
    draw();
    expect(labels(id)).toEqual(["Go to Notes", "Undo"]);
    expect(item(id).actions?.[0]?.kind).toBe("ghost");
    expect(focusedId.value).toBe("p2");
    press(id, "Go to Notes");
    expect(focusedId.value).toBe("p1");
    expect(undo).not.toHaveBeenCalled();
    expect(toasts.value.some((t) => t.id === id)).toBe(true);
    // Now in that pane: the button goes, the toast's own action stays.
    expect(labels(id)).toEqual(["Undo"]);
  });

  it("has no button while the person is in that pane, and gains one when they move away", () => {
    focusedId.value = "p1";
    const id = toast("Saved", { from: "Notes", source: { app: NOTES, item: "p1" } });
    draw();
    expect(item(id).actions).toBeUndefined();
    act(() => { focusedId.value = "p2"; });
    expect(labels(id)).toEqual(["Go to Notes"]);
  });

  it("has no button for Mini's own notices, a closed pane or another workspace's pane", () => {
    contexts.value = { local: [], active: { workspace: "here" } } as never;
    const own = toast("Copied");
    const closed = toast("Saved", { from: "Notes", source: { app: NOTES, item: "gone" } });
    const away = toast("Synced", { from: "Notes", source: { app: NOTES, item: "p1", workspace: "elsewhere" } });
    draw();
    expect(item(own).actions).toBeUndefined();
    expect(item(closed).actions).toBeUndefined();
    expect(item(away).actions).toBeUndefined();
  });

  it("has no button with Tide off", () => {
    labTide.value = false;
    const id = toast("Saved", { from: "Notes", source: { app: NOTES, item: "p1" } });
    draw();
    expect(item(id).actions).toBeUndefined();
  });

  it("does nothing on a press once the pane has closed or Tide went off", () => {
    const id = toast("Saved", { from: "Notes", source: { app: NOTES, item: "p1" } });
    const t = must(toasts.value.find((x) => x.id === id));
    layout.value = { ...emptyLayout(1), items: [pane("p2", EDITOR)] };
    expect(goToPress(t)).toBe(false);
    expect(focusedId.value).toBe("p2");
    layout.value = twoPanes();
    labTide.value = false;
    expect(goToPress(t)).toBe(false);
    expect(focusedId.value).toBe("p2");
    labTide.value = true;
    expect(goToPress(t)).toBe(true);
    expect(focusedId.value).toBe("p1");
  });

  it("names an app whose name reads as Mini by its id, as its mark does", () => {
    apps.value = [...apps.value, app("com.example.mini", "Mini")];
    layout.value = { ...twoPanes(), items: [...twoPanes().items, pane("p3", "com.example.mini")] };
    const id = toast("Done", { from: "Mini", source: { app: "com.example.mini", item: "p3" } });
    draw();
    expect(labels(id)).toEqual(["Go to com.example.mini"]);
  });

  it("a press that moved counts as use of Tide; one that did not move does not", () => {
    clearLabUse();
    const used = () => quietDays("tide", true, Date.now() + 60 * 86_400_000) === 60;
    const id = toast("Saved", { from: "Notes", source: { app: NOTES, item: "p1" } });
    const t = must(toasts.value.find((x) => x.id === id));
    labTide.value = false;
    goToPress(t);
    labTide.value = true;
    expect(used()).toBe(false);
    expect(goToPress(t)).toBe(true);
    expect(used()).toBe(true);
    clearLabUse();
  });
});
