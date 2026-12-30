// @vitest-environment happy-dom
// Glide (lab `labs.glide`, frame/Glide.tsx): Control+Tab pulls back onto a canvas of the open views, Tab moves, letting
// go of Control lands, Escape stays. With the lab off the chord does nothing. Motion is reduced here, so every glide
// jumps and lands at once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Glide, isGlideChord } from "./Glide";
import { glideCommand } from "./glideCommands";
import { columnSlots, type ShellLayout, type ViewItem } from "../state/layout";
import { apps, canUndoLayoutChange, focusedId, islands, layout, layoutHistory, undoLayout } from "../state/store";
import { openList, resetOpenAppsForTest } from "../state/openApps";
import { labGlide, resetLabsForTest } from "../state/labs";
import { glideFromFrame, glideRequest, requestGlide, resetGlideForTest } from "../state/glideStore";
import * as bridge from "./bridge";
import { PALETTE_COMMANDS } from "./commands";

const app = (id: string, name = id.toUpperCase()) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const item = (appId: string): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot: "pane" });
let root: HTMLElement;

function mount(l: ShellLayout, focus = l.items[0]?.id ?? null) {
  layout.value = l; focusedId.value = focus;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Glide, {}), root));
}
const key = (type: "keydown" | "keyup", k: string, o: KeyboardEventInit = {}) =>
  act(() => { window.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...o })); });
const overlay = () => root.querySelector('[data-testid="glide"]');
const selected = () => root.querySelector('.gl-rail [aria-selected="true"]')?.id.replace("gl-opt-", "");
const front = () => columnSlots(layout.value, layout.value.mode)[0]?.id;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number);
  document.documentElement.setAttribute("data-motion", "reduced");
  apps.value = [app("a"), app("b"), app("c")];
  resetLabsForTest(); resetGlideForTest();
});
afterEach(() => {
  if (root) { act(() => render(null, root)); root.remove(); }
  document.documentElement.removeAttribute("data-motion");
  layout.value = { mode: 1, items: [] }; focusedId.value = null; apps.value = []; islands.value = {};
  resetLabsForTest(); resetGlideForTest(); resetOpenAppsForTest();
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("Glide", () => {
  it("the chord is Control+Tab (Ctrl+Tab), never with Command or Alt", () => {
    expect(isGlideChord({ key: "Tab", ctrlKey: true, metaKey: false, altKey: false })).toBe(true);
    expect(isGlideChord({ key: "Tab", ctrlKey: true, metaKey: true, altKey: false })).toBe(false);
    expect(isGlideChord({ key: "Tab", ctrlKey: true, metaKey: false, altKey: true })).toBe(false);
    expect(isGlideChord({ key: "Tab", ctrlKey: false, metaKey: false, altKey: false })).toBe(false);
  });

  it("does nothing with the lab off", () => {
    mount({ mode: 1, items: [item("a"), item("b")] });
    key("keydown", "Tab", { ctrlKey: true });
    expect(overlay()).toBeNull();
    expect(front()).toBe("a1");
  });

  it("opens on the next view, moves with Tab and lands on Control's release", () => {
    labGlide.value = true;
    mount({ mode: 1, items: [item("a"), item("b"), item("c")] });
    key("keydown", "Tab", { ctrlKey: true });
    expect(overlay()).not.toBeNull();
    expect(root.querySelectorAll(".gl-card")).toHaveLength(3);
    expect(selected()).toBe("b1");
    key("keydown", "Tab", { ctrlKey: true });
    expect(selected()).toBe("c1");
    key("keydown", "Tab", { ctrlKey: true, shiftKey: true });
    expect(selected()).toBe("b1");
    key("keyup", "Control");
    expect(overlay()).toBeNull();
    expect(front()).toBe("b1");
    expect(focusedId.value).toBe("b1");
    expect(layout.value.items).toHaveLength(3); // nothing closed
    // One layout change, undoable.
    expect(canUndoLayoutChange.value).toBe(true);
    act(() => { undoLayout(); });
    expect(front()).toBe("a1");
  });

  it("orders the views most recent first", () => {
    labGlide.value = true;
    mount({ mode: 1, items: [item("a"), item("b"), item("c")] }, "c1");
    act(() => { focusedId.value = "b1"; });
    act(() => { focusedId.value = "a1"; });
    key("keydown", "Tab", { ctrlKey: true });
    expect([...root.querySelectorAll(".gl-card")].map((c) => c.getAttribute("data-item"))).toEqual(["a1", "b1", "c1"]);
    key("keydown", "Escape", { ctrlKey: true });
  });

  it("Escape goes back with no change", () => {
    labGlide.value = true;
    mount({ mode: 1, items: [item("a"), item("b")] });
    key("keydown", "Tab", { ctrlKey: true });
    key("keydown", "Escape", { ctrlKey: true });
    expect(overlay()).toBeNull();
    expect(front()).toBe("a1");
    expect(canUndoLayoutChange.value).toBe(false);
  });

  it("says so, and stays closed, when only one view is open", () => {
    labGlide.value = true;
    mount({ mode: 1, items: [item("a")] });
    key("keydown", "Tab", { ctrlKey: true });
    expect(overlay()).toBeNull();
  });

  it("from the palette it stays open until Return; Space shows everything", async () => {
    labGlide.value = true;
    mount({ mode: 1, items: [item("a"), item("b"), item("c")] });
    glideCommand();
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(overlay()).not.toBeNull();
    key("keyup", "Control"); // no held key: letting go of Control does not land
    expect(overlay()).not.toBeNull();
    key("keydown", " ");
    expect(overlay()?.hasAttribute("data-overview")).toBe(true);
    key("keydown", "ArrowDown");
    expect(selected()).toBe("c1");
    key("keydown", "Enter");
    expect(overlay()).toBeNull();
    expect(front()).toBe("c1");
  });

  it("a click on a card lands there", () => {
    labGlide.value = true;
    mount({ mode: 1, items: [item("a"), item("b"), item("c")] });
    key("keydown", "Tab", { ctrlKey: true });
    act(() => { (root.querySelector('.gl-card[data-item="c1"]') as HTMLElement).click(); });
    expect(overlay()).toBeNull();
    expect(front()).toBe("c1");
  });

  it("in a split, a view already on screen is focused without moving anything", () => {
    labGlide.value = true;
    const l: ShellLayout = { mode: 2, items: [item("a"), item("b"), item("c")] };
    mount(l, "a1");
    key("keydown", "Tab", { ctrlKey: true });
    // Order: a (front), then b and c in layout order; b is on screen.
    expect(selected()).toBe("b1");
    key("keyup", "Control");
    expect(focusedId.value).toBe("b1");
    expect(columnSlots(layout.value, 2).map((i) => i?.id)).toEqual(["a1", "b1"]);
  });

  it("cards carry the app's live line, and N glides to the view that needs you", () => {
    labGlide.value = true;
    islands.value = { c: { appId: "c", kind: "needs", text: "Allow a file write?", at: 1 }, b: { appId: "b", kind: "working", text: "Reading", progress: 0.4, at: 1 } } as never;
    mount({ mode: 1, items: [item("a"), item("b"), item("c")] });
    key("keydown", "Tab", { ctrlKey: true });
    expect(root.querySelector('.gl-card[data-item="c1"] .gl-status.needs')?.textContent).toContain("Allow a file write?");
    expect(root.querySelector('.gl-card[data-item="b1"] .gl-progress')).not.toBeNull();
    expect(selected()).toBe("b1");
    key("keydown", "n", { ctrlKey: true });
    expect(selected()).toBe("c1");
    key("keyup", "Control");
    expect(front()).toBe("c1");
  });
});

describe("Glide between open apps out of sight", () => {
  const cards = () => [...root.querySelectorAll(".gl-card")].map((c) => c.getAttribute("data-item"));

  it("with one pane, the apps opened before are on the canvas, and landing brings one back", () => {
    labGlide.value = true;
    openList.value = [{ appId: "a", at: 30 }, { appId: "b", at: 10 }, { appId: "c", at: 20 }];
    mount({ mode: 1, items: [item("a")] });
    key("keydown", "Tab", { ctrlKey: true });
    expect(cards()).toEqual(["a1", "open:c", "open:b"]);
    expect(selected()).toBe("open:c");
    key("keyup", "Control");
    expect(overlay()).toBeNull();
    expect(columnSlots(layout.value, 1)[0]?.appId).toBe("c");
  });

  it("an app in a pane or the dock is not there twice, and each stands where it was last in front", () => {
    labGlide.value = true;
    openList.value = [{ appId: "a", at: 30 }, { appId: "b", at: 10 }, { appId: "c", at: 20 }];
    mount({ mode: 2, items: [item("a"), item("b")] });
    key("keydown", "Tab", { ctrlKey: true });
    expect(cards()).toEqual(["a1", "open:c", "b1"]);
    key("keydown", "Escape", { ctrlKey: true });
    act(() => { layout.value = { mode: 1, items: [item("a"), item("b"), { ...item("c"), slot: "dock" }] }; });
    key("keydown", "Tab", { ctrlKey: true });
    expect(cards()).toEqual(["a1", "b1"]);
  });

  it("an app closed while the canvas is up leaves it", () => {
    labGlide.value = true;
    openList.value = [{ appId: "a", at: 30 }, { appId: "b", at: 10 }, { appId: "c", at: 20 }];
    mount({ mode: 1, items: [item("a")] });
    key("keydown", "Tab", { ctrlKey: true });
    act(() => { openList.value = openList.value.filter((o) => o.appId !== "c"); });
    expect(cards()).toEqual(["a1", "open:b"]);
    key("keydown", "Escape", { ctrlKey: true });
    expect(columnSlots(layout.value, 1)[0]?.appId).toBe("a");
  });
});

describe("Glide: keys, the lab switch and landing on the right view", () => {
  const three = (): ShellLayout => ({ mode: 1, items: [item("a"), item("b"), item("c")] });
  const cards = () => [...root.querySelectorAll(".gl-card")].map((c) => c.getAttribute("data-item"));
  const press = (k: string, o: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
    act(() => { window.dispatchEvent(e); });
    return e;
  };
  const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });

  it("Shift+Control+Tab opens on the last view and goes backwards", () => {
    labGlide.value = true;
    mount(three());
    key("keydown", "Tab", { ctrlKey: true, shiftKey: true });
    expect(selected()).toBe("c1");
    key("keydown", "Tab", { ctrlKey: true, shiftKey: true });
    expect(selected()).toBe("b1");
    key("keyup", "Control");
    expect(front()).toBe("b1");
  });

  it("a held Tab moves one view per press, and never opens it again", () => {
    labGlide.value = true;
    mount(three());
    key("keydown", "Tab", { ctrlKey: true });
    expect(selected()).toBe("b1");
    key("keydown", "Tab", { ctrlKey: true, repeat: true });
    key("keydown", "Tab", { ctrlKey: true, repeat: true });
    expect(selected()).toBe("b1");
    key("keydown", "Tab", { ctrlKey: true });
    expect(selected()).toBe("c1");
    key("keydown", "Escape", { ctrlKey: true });
    expect(overlay()).toBeNull();
    const again = press("Tab", { ctrlKey: true, repeat: true });
    expect(overlay()).toBeNull();
    expect(again.defaultPrevented).toBe(true); // swallowed, not handed to the page behind
  });

  it("with the lab off Control+Tab is not prevented and the palette has no Glide command", () => {
    mount(three());
    const e = press("Tab", { ctrlKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(overlay()).toBeNull();
    expect(PALETTE_COMMANDS.find((c) => c.name === "glide.open")?.available()).toBe(false);
    labGlide.value = true;
    expect(PALETTE_COMMANDS.find((c) => c.name === "glide.open")?.available()).toBe(true);
  });

  it("turning the lab off with the canvas open closes it and takes the key listeners away", () => {
    labGlide.value = true;
    mount(three());
    key("keydown", "Tab", { ctrlKey: true });
    expect(overlay()).not.toBeNull();
    const remove = vi.spyOn(window, "removeEventListener");
    act(() => { labGlide.value = false; });
    expect(overlay()).toBeNull();
    expect(remove.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(["keydown", "keyup", "blur"]));
    const e = press("Tab", { ctrlKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(overlay()).toBeNull();
    expect(front()).toBe("a1");
  });

  it("the window losing focus cancels with no change", () => {
    labGlide.value = true;
    mount(three());
    key("keydown", "Tab", { ctrlKey: true });
    expect(overlay()).not.toBeNull();
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(overlay()).toBeNull();
    expect(front()).toBe("a1");
  });

  it("lands when Control was let go unheard: the next key press without Control lands", () => {
    labGlide.value = true;
    mount(three());
    key("keydown", "Tab", { ctrlKey: true });
    expect(selected()).toBe("b1");
    const e = press("x"); // no ctrlKey, and no keyup was ever heard
    expect(overlay()).toBeNull();
    expect(front()).toBe("b1");
    expect(e.defaultPrevented).toBe(true);
  });

  it("Escape cancels after a missed Control keyup instead of landing", () => {
    labGlide.value = true;
    const before = three();
    mount(before);
    const history = layoutHistory.value;
    key("keydown", "Tab", { ctrlKey: true });
    expect(selected()).toBe("b1");
    const escapeKey = press("Escape"); // Control is up, but the window did not get its keyup.
    expect(escapeKey.defaultPrevented).toBe(true);
    expect(overlay()).toBeNull();
    expect(front()).toBe("a1");
    expect(focusedId.value).toBe("a1");
    expect(layout.value).toBe(before);
    expect(layoutHistory.value).toBe(history);
  });

  it("lands on the chosen view even when focus moved during the glide", () => {
    labGlide.value = true;
    mount({ mode: 2, items: [item("a"), item("b"), item("c")] }, "a1");
    key("keydown", "Tab", { ctrlKey: true });
    key("keydown", "Home", { ctrlKey: true }); // back to the view that was in front: a1
    expect(selected()).toBe("a1");
    act(() => { focusedId.value = "b1"; }); // focus went to the other column meanwhile
    key("keyup", "Control");
    expect(overlay()).toBeNull();
    expect(focusedId.value).toBe("a1");
  });

  it("a view that closes mid-glide leaves the canvas, and the choice stays on the same view", () => {
    labGlide.value = true;
    mount({ mode: 1, items: [item("a"), item("b"), item("c"), item("d")] });
    key("keydown", "Tab", { ctrlKey: true });
    key("keydown", "Tab", { ctrlKey: true });
    expect(selected()).toBe("c1");
    act(() => { layout.value = { mode: 1, items: [item("a"), item("c"), item("d")] }; }); // b closed
    expect(cards()).toEqual(["a1", "c1", "d1"]);
    expect(selected()).toBe("c1");
    act(() => { layout.value = { mode: 1, items: [item("a"), item("d")] }; }); // the chosen view closed
    expect(cards()).toEqual(["a1", "d1"]);
    expect(selected()).toBe("d1");
    key("keyup", "Control");
    expect(front()).toBe("d1");
    expect(focusedId.value).toBe("d1");
  });

  it("closes itself when the views it was gliding between are gone", () => {
    labGlide.value = true;
    mount(three());
    key("keydown", "Tab", { ctrlKey: true });
    act(() => { layout.value = { mode: 1, items: [item("a")] }; });
    expect(overlay()).toBeNull();
  });

  it("puts keyboard focus in the chosen app's frame", async () => {
    labGlide.value = true;
    mount(three());
    for (const id of ["a1", "b1", "c1"]) {
      const f = document.createElement("iframe");
      f.setAttribute("data-item", id); f.tabIndex = 0;
      root.appendChild(f);
    }
    key("keydown", "Tab", { ctrlKey: true });
    key("keyup", "Control");
    await tick();
    expect(document.activeElement?.getAttribute("data-item")).toBe("b1");
  });

  it("drops a palette request made while the lab was off, so a later mount cannot replay it", () => {
    glideRequest.value = { seq: 1, held: false, step: 1 };
    mount(three());
    expect(glideRequest.value).toBeNull();
    labGlide.value = true;
    act(() => render(null, root));
    act(() => render(h(Glide, {}), root));
    expect(overlay()).toBeNull();
    act(() => { requestGlide(1, false); });
    expect(overlay()).not.toBeNull();
  });
});

// Keyboard focus inside an app's frame keeps the key from the shell's window: the frame's SDK runtime forwards the chord
// (`shell.glide`), and Frame.tsx hands it to `glideFromFrame`. That is where a person almost always is.
describe("Glide from inside an app frame", () => {
  const three = (): ShellLayout => ({ mode: 1, items: [item("a"), item("b"), item("c")] });
  const fromFrame = (a: Parameters<typeof glideFromFrame>[0]) => act(() => { glideFromFrame(a); });

  it("opens on a forwarded Tab, moves on the next ones, and lands when the frame says Control was let go", () => {
    labGlide.value = true;
    mount(three());
    fromFrame("next");
    expect(overlay()).not.toBeNull();
    expect(selected()).toBe("b1");
    fromFrame("next");
    expect(selected()).toBe("c1");
    fromFrame("back");
    expect(selected()).toBe("b1");
    fromFrame("release");
    expect(overlay()).toBeNull();
    expect(front()).toBe("b1");
    expect(focusedId.value).toBe("b1");
  });

  it("lands when the shell's own window hears the keyup after a forwarded Tab", () => {
    labGlide.value = true;
    mount(three());
    fromFrame("next");
    key("keyup", "Control");
    expect(overlay()).toBeNull();
    expect(front()).toBe("b1");
  });

  it("does nothing with the lab off, whatever a frame sends", () => {
    mount(three());
    fromFrame("next");
    fromFrame("release");
    expect(overlay()).toBeNull();
    expect(glideRequest.value).toBeNull();
    expect(front()).toBe("a1");
    // And nothing was kept for a later switch-on.
    act(() => { labGlide.value = true; });
    expect(overlay()).toBeNull();
  });

  it("a release with nothing open, or after a landing, changes nothing", () => {
    labGlide.value = true;
    mount(three());
    fromFrame("release");
    expect(overlay()).toBeNull();
    expect(front()).toBe("a1");
    fromFrame("next");
    fromFrame("release");
    fromFrame("release");
    expect(front()).toBe("b1");
  });

  it("a release does not land a canvas opened from the palette", () => {
    labGlide.value = true;
    mount(three());
    act(() => { requestGlide(1, false); });
    fromFrame("release");
    expect(overlay()).not.toBeNull();
  });

  it("a forwarded Tab opens nothing behind a dialog", () => {
    labGlide.value = true;
    mount(three());
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    document.body.appendChild(dialog);
    try {
      fromFrame("next");
      expect(overlay()).toBeNull();
    } finally { dialog.remove(); }
  });

  it("a lost keyup never leaves it open: the first pointer move without Control lands", () => {
    labGlide.value = true;
    mount(three());
    fromFrame("next");
    act(() => { window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, ctrlKey: true })); });
    expect(overlay()).not.toBeNull(); // Control is still down
    act(() => { window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true })); });
    expect(overlay()).toBeNull();
    expect(front()).toBe("b1");
  });

  it("tells every frame to forward the chord only while the lab is on", () => {
    const sent = vi.spyOn(bridge, "broadcast").mockImplementation(() => {});
    mount(three());
    expect(sent).not.toHaveBeenCalled(); // off: no frame is told anything, so none listens for the chord
    act(() => { labGlide.value = true; });
    expect(sent.mock.calls).toEqual([[{ type: "shell.chords", glide: true }]]);
    act(() => { labGlide.value = false; });
    expect(sent.mock.calls.at(-1)).toEqual([{ type: "shell.chords", glide: false }]);
  });
});
