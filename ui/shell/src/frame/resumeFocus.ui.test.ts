// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { RELEASE_MS, ResumeStrip, resumeDismissed, resumeShown } from "./ResumeStrip";
import { FirstRunChoice } from "./FirstRunChoice";
import { RESUME_FOCUS_COMMANDS, RESUME_FOCUS_PALETTE_COMMANDS } from "./resumeFocusCommands";
import { PALETTE_COMMANDS, COMMANDS } from "./commands";
import { SHORTCUTS } from "./Overlays";
import { politeText } from "../state/announce";
import { noteRestore } from "../state/restoreFocus";
import { apps, contexts, firstRunChoice, focusedId, layout, resumeInfo, resumeStripEnabled, sidebarHidden, sidebarSheet } from "../state/store";
import { emptyLayout } from "../state/layout";
import type { ContextsTree } from "@mini/types";

vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  resumeInfo.value = { paneNames: ["Browser", "Editor", "Agent"], pendingRequests: 0 };
  resumeStripEnabled.value = true; resumeDismissed.value = false; politeText.value = "";
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); resumeInfo.value = null; sidebarHidden.value = false; sidebarSheet.value = false; });

it("shows what came back without taking focus, with a labelled close button", () => {
  const before = document.activeElement;
  act(() => render(h(ResumeStrip, {}), root));
  expect(root.textContent).toContain("Restored 3 panes: Browser, Editor, Agent");
  expect(root.querySelector("[aria-label='Dismiss restored session summary']")).toBeTruthy();
  expect(document.activeElement).toBe(before);
});

it("never hides on a timer", () => {
  act(() => render(h(ResumeStrip, {}), root));
  act(() => { vi.advanceTimersByTime(10 * 60 * 1000); });
  expect(root.querySelector(".resume-strip")).toBeTruthy();
});

// Closing the strip moves the panes up, so a press that is still held must not close it: the click would land elsewhere.
it("stays while a press in a pane is held and goes once the click is delivered", () => {
  act(() => render(h(ResumeStrip, {}), root));
  const pane = document.createElement("div"); pane.className = "pane";
  const btn = document.createElement("button"); pane.appendChild(btn); document.body.appendChild(pane);
  let clicked = 0; let shownAtClick = false;
  btn.addEventListener("click", () => { clicked++; shownAtClick = !!root.querySelector(".resume-strip"); });
  act(() => { btn.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
  act(() => { vi.advanceTimersByTime(60 * 1000); });
  expect(root.querySelector(".resume-strip")).toBeTruthy();
  act(() => { btn.dispatchEvent(new Event("pointerup", { bubbles: true })); btn.click(); });
  expect(clicked).toBe(1);
  expect(shownAtClick).toBe(true);
  act(() => { vi.advanceTimersByTime(0); });
  expect(root.querySelector(".resume-strip")).toBeNull();
  pane.remove();
});

it("goes shortly after a release that brings no click, and ignores presses outside the panes", () => {
  act(() => render(h(ResumeStrip, {}), root));
  const outside = document.createElement("button"); document.body.appendChild(outside);
  act(() => { outside.dispatchEvent(new Event("pointerdown", { bubbles: true })); outside.dispatchEvent(new Event("pointerup", { bubbles: true })); outside.click(); });
  act(() => { vi.advanceTimersByTime(60 * 1000); });
  expect(root.querySelector(".resume-strip")).toBeTruthy();
  const pane = document.createElement("div"); pane.className = "pane"; document.body.appendChild(pane);
  act(() => { pane.dispatchEvent(new Event("pointerdown", { bubbles: true })); pane.dispatchEvent(new Event("pointerup", { bubbles: true })); });
  act(() => { vi.advanceTimersByTime(RELEASE_MS - 1); });
  expect(root.querySelector(".resume-strip")).toBeTruthy();
  act(() => { vi.advanceTimersByTime(1); });
  expect(root.querySelector(".resume-strip")).toBeNull();
  outside.remove(); pane.remove();
});

it("closes on the button and on Escape while it has focus", () => {
  act(() => render(h(ResumeStrip, {}), root));
  act(() => { (root.querySelector("[aria-label='Dismiss restored session summary']") as HTMLElement).click(); });
  expect(root.querySelector(".resume-strip")).toBeNull();
  act(() => { resumeDismissed.value = false; });
  act(() => { root.querySelector(".resume-strip")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(resumeShown.value).toBe(false);
});

it("is off when the setting is off", () => {
  resumeStripEnabled.value = false;
  act(() => render(h(ResumeStrip, {}), root));
  expect(root.querySelector(".resume-strip")).toBeNull();
});

it("announces a restore once and not again on re-render", async () => {
  act(() => render(h(ResumeStrip, {}), root));
  act(() => { noteRestore("Restored 3 panes: Browser, Editor, Agent."); });
  act(() => { vi.advanceTimersByTime(400); });
  await Promise.resolve();
  expect(politeText.value).toContain("Restored 3 panes");
  politeText.value = "";
  act(() => render(h(ResumeStrip, {}), root));
  act(() => { vi.advanceTimersByTime(400); });
  await Promise.resolve();
  expect(politeText.value).toBe("");
});

it.each(["before announcement", "while waiting for the pane", "after focus left a field"])("preserves a user-focused field after a restore (%s)", async (when) => {
  const view = { id: "restored-view", appId: "dev.mini.browser", viewId: "main", slot: "pane" as const };
  layout.value = { ...emptyLayout(), items: [view] };
  focusedId.value = view.id;
  const pane = document.createElement("iframe");
  pane.srcdoc = "";
  pane.dataset.item = view.id;
  const field = document.createElement("input");
  root.after(field);
  try {
    act(() => render(h(ResumeStrip, {}), root));
    act(() => { noteRestore("Restored 1 pane: Browser."); });
    if (when === "while waiting for the pane") act(() => { vi.advanceTimersByTime(350); });
    field.focus();
    field.value = "keep typing here";
    if (when === "after focus left a field") field.blur();
    root.after(pane);
    act(() => { vi.advanceTimersByTime(350); });
    await Promise.resolve();
    expect(politeText.value).toContain("Restored 1 pane");
    expect(document.activeElement).toBe(when === "after focus left a field" ? document.body : field);
    expect(field.value).toBe("keep typing here");
  } finally { pane.remove(); field.remove(); layout.value = emptyLayout(); focusedId.value = null; }
});

it("still focuses an untouched restored pane when its frame appears", () => {
  const view = { id: "restored-view", appId: "dev.mini.browser", viewId: "main", slot: "pane" as const };
  layout.value = { ...emptyLayout(), items: [view] };
  focusedId.value = view.id;
  const pane = document.createElement("iframe");
  pane.srcdoc = "";
  pane.dataset.item = view.id;
  try {
    act(() => render(h(ResumeStrip, {}), root));
    act(() => { noteRestore("Restored 1 pane: Browser."); });
    act(() => { vi.advanceTimersByTime(350); });
    root.after(pane);
    act(() => { vi.advanceTimersByTime(150); });
    expect(document.activeElement).toBe(pane);
  } finally { pane.remove(); layout.value = emptyLayout(); focusedId.value = null; }
});

it("first run offers three buttons with the first focused", () => {
  layout.value = emptyLayout();
  const mk = (id: string, name: string) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "index.html" }, views: [{ id: "main", slots: ["pane"] }], category: "x" } }) as never;
  apps.value = [mk("dev.mini.agent", "Agent"), mk("dev.mini.browser", "Browser"), mk("dev.mini.editor", "Editor")];
  firstRunChoice.value = true;
  act(() => render(h(FirstRunChoice, {}), root));
  const buttons = [...root.querySelectorAll("button")];
  expect(buttons.map((b) => b.textContent)).toEqual(["1Browser", "2Editor", "3Agent"]);
  expect(buttons.map((b) => b.getAttribute("aria-keyshortcuts"))).toEqual(["1", "2", "3"]);
  expect(document.activeElement).toBe(buttons[0]);
  expect(root.querySelector(".first-run-hint")?.textContent).toMatch(/Press 1 to 3 to choose, or .+ to search everything\./);
  firstRunChoice.value = false;
});

it("names the exact first-run project without guessing network or moving focus again", () => {
  const original = contexts.value;
  const tree: ContextsTree = { local: [{ id: "local:home", name: "Private Desk" }], accounts: [{
    id: "a", portalUrl: "http://fixture.invalid", status: "offline", user: { id: "me", email: "member@fixture.invalid", name: "Member" },
    orgs: [{ id: "o", name: "Fieldwork Studio", role: "member", workspaces: [
      { id: "w-first", name: "Other Workspace", role: "member", projects: [{ id: "same-project-name", name: "Design", role: "member" }] },
      { id: "w-exact", name: "Client Work", role: "member", projects: [{ id: "p-exact", name: "Design", role: "viewer" }] },
    ] }],
  }], active: { account: "a", org: "o", workspace: "w-exact", project: "p-exact" } };
  const outside = document.createElement("button");
  root.after(outside);
  layout.value = emptyLayout();
  apps.value = [{ id: "dev.mini.browser", enabled: true, manifest: { id: "dev.mini.browser", name: "Browser", entry: { ui: "index.html" }, views: [{ id: "main", slots: ["pane"] }], category: "x" } } as never];
  firstRunChoice.value = true;
  const heading = () => root.querySelector("h2")?.textContent;
  try {
    contexts.value = tree;
    act(() => render(h(FirstRunChoice, {}), root));
    const start = root.querySelector<HTMLButtonElement>('[aria-label="Start with Browser"]');
    expect(heading()).toBe("Start in Design");
    expect(root.textContent).toContain("Client Work · Fieldwork Studio");
    expect(root.textContent).toContain("Portal offline");
    expect(root.textContent).not.toContain("Other Workspace");
    expect(document.activeElement).toBe(start);
    outside.focus();

    act(() => { contexts.value = { ...tree, accounts: [{ ...tree.accounts[0]!, status: "checking" }] }; });
    expect(root.textContent).not.toContain("Portal offline");
    expect(heading()).toBe("Start in Design");
    expect(document.activeElement).toBe(outside);

    act(() => { contexts.value = { ...tree, active: { ...tree.active, project: "same-project-name" } }; });
    expect(heading()).toBe("What would you like to start with?");
    expect(root.textContent).not.toContain("Portal offline");
    expect(root.textContent).not.toContain("Fieldwork Studio");

    act(() => { contexts.value = { ...tree, active: { workspace: "local:home" } }; });
    expect(heading()).toBe("Start in Private Desk");
    expect(root.textContent).toContain("Personal workspace");
    expect(root.querySelector('[aria-label="Start with Browser"]')).toBe(start);
    expect(document.activeElement).toBe(outside);
  } finally {
    contexts.value = original;
    firstRunChoice.value = false;
    outside.remove();
  }
});

describe("first-run number keys", () => {
  const mk = (id: string, name: string) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "index.html" }, views: [{ id: "main", slots: ["pane"] }], category: "x" } }) as never;
  const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });
  beforeEach(() => {
    layout.value = emptyLayout();
    apps.value = [mk("dev.mini.agent", "Agent"), mk("dev.mini.browser", "Browser"), mk("dev.mini.editor", "Editor")];
    firstRunChoice.value = true;
    act(() => render(h(FirstRunChoice, {}), root));
  });
  afterEach(() => { firstRunChoice.value = false; layout.value = emptyLayout(); });

  it("opens the numbered row and ends the choice", () => {
    press("2");
    expect(layout.value.items.map((i) => ("appId" in i ? i.appId : null))).toContain("dev.mini.editor");
    expect(firstRunChoice.value).toBe(false);
  });

  it("ignores a number past the last row, a modified number, and a number typed in a field", () => {
    press("4");
    press("1", { metaKey: true });
    const input = document.createElement("input"); document.body.appendChild(input);
    press("1", {}, input);
    input.remove();
    // ...and neither is one pressed inside a dialog or a result list.
    const dlg = document.createElement("div"); dlg.setAttribute("role", "dialog");
    const inner = document.createElement("button"); dlg.appendChild(inner); document.body.appendChild(dlg);
    press("1", {}, inner);
    dlg.remove();
    expect(layout.value.items.length).toBe(0);
    expect(firstRunChoice.value).toBe(true);
  });
});

it("focus mode and peek are palette commands with shortcuts, and do not collide", () => {
  for (const c of RESUME_FOCUS_PALETTE_COMMANDS) { expect(COMMANDS[c.name]).toBeTypeOf("function"); expect(PALETTE_COMMANDS).toContain(c); }
  const chords = SHORTCUTS.flatMap(([, rows]) => rows.map(([, k]) => (typeof k === "object" && "sc" in k ? k.sc : null))).filter((k) => k && k !== "Esc");
  expect(new Set(chords).size).toBe(chords.length);
  expect(chords).toContain("Mod+Shift+\\");
  expect(Object.keys(RESUME_FOCUS_COMMANDS)).toEqual(["focusMode", "peekSidebar", "toggleResumeStrip"]);
});

it("focus mode toggles the hidden sidebar, and peeking returns focus to where it was", async () => {
  const { toggleFocusMode, peekSidebar } = await import("./focusMode");
  const { layoutMode } = await import("../state/layoutMode");
  expect(layoutMode.value).toBe("shell");
  const btn = document.createElement("button"); document.body.appendChild(btn); btn.focus();
  toggleFocusMode();
  expect(sidebarHidden.value).toBe(true);
  peekSidebar();
  expect(sidebarSheet.value).toBe(true);
  btn.blur();
  sidebarSheet.value = false;
  await Promise.resolve();
  expect(document.activeElement).toBe(btn);
  toggleFocusMode();
  expect(sidebarHidden.value).toBe(false);
  btn.remove();
});
