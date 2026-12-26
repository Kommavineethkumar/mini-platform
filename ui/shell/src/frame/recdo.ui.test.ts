// @vitest-environment happy-dom
// Recipes by doing (Labs), in the shell: with the switch off there is no Record and nothing is watched. On, Record shows the pill;
// only what happens after Record counts (an app action run from the command bar, a page opened in Browser, an app opened), never a
// private tab or a password field; Stop shows the cards, a tap switches a value between fixed and input, a card can be taken out,
// and Save hands an ordinary recipe to Recipes' own save action, the one call this feature makes. Locking Mini stops a recording;
// turning the lab off throws it away; so does hiding the top bar that carries the pill, which stops it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { validateRecipe } from "../../../../apps/recipes/src/core";
import { api } from "../api/client";
import { labRecdo } from "../state/labs";
import type { ShellLayout, ViewItem } from "../state/layout";
import { protection } from "../state/lock";
import {
  type ActionTap, noteRecdoAction, noteTopbarAction, recdoDraft, recdoError, recdoRecording, recdoShown, recdoTitle, resetRecdoForTests, saveDraft, setRecdoDeps, startRecording, stopRecording, tapActionsSeen, wireRecdo,
} from "../state/recdoStore";
import { sidebarEntries } from "../state/sidebar";
import { stageRequested } from "../state/stageMode";
import type { SbEntry } from "../state/sidebarModel";
import { apps, confirmDlg, layout, shortcutsOpen } from "../state/store";
import { ShortcutsSheet } from "./Overlays";
import { pressTopbarAction } from "../state/topbarActions";
import { PALETTE_COMMANDS, handlePaletteDispatch, runCommand } from "./commands";
import { runAction } from "./paneRun";
import { RecdoMount, RecdoPill } from "./Recdo";
import { RECDO_START, RECDO_STOP } from "./recdoCommands";

const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const RECIPES = "dev.mini.recipes";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const v = (id: string, appId: string, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
const row = (id: string, url: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, url, state: { active: true }, ...extra });
const desk = (...items: ViewItem[]): ShellLayout => ({ mode: Math.min(3, Math.max(1, items.length)) as 1 | 2 | 3, items });
const NOTE_ACTION = { appId: NOTES, appName: "Notes", id: "notes.create.v1", title: "Create a note", sideEffect: "local", schema: { type: "object", properties: { title: { type: "string" }, text: { type: "string" } } } };
const recCmds = () => PALETTE_COMMANDS.filter((c) => c.name.startsWith("recdo.") && c.available()).map((c) => c.title);

let invoked: InvokeRequest[] = [];
let said: string[] = [];
let toasts: string[] = [];
let clock = Date.UTC(2026, 11, 9, 9, 0);
let root: HTMLElement;
const byText = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const values = () => [...root.querySelectorAll<HTMLButtonElement>(".rd-v")];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetRecdoForTests();
  invoked = []; said = []; toasts = [];
  clock = Date.UTC(2026, 11, 9, 9, 0);
  setRecdoDeps({
    invoke: async (r) => { invoked.push(r); return { status: "ok", output: { recipe: { id: (r.input as { recipe: { id: string } }).recipe.id } }, invocation: "i1" } as InvokeResponse; },
    actions: async () => [{ ...NOTE_ACTION, input: NOTE_ACTION.schema, handler: "worker" }] as never,
    announce: (t) => { said.push(t); },
    toast: (t) => { toasts.push(t); return 1; },
    openRecipe: () => {},
    now: () => clock,
  });
  apps.value = [app(BROWSER, "Browser"), app(NOTES, "Notes"), app(RECIPES, "Recipes")];
  sidebarEntries.value = [row("t1", "https://start.example/")];
  layout.value = desk(v("b1", BROWSER));
  protection.value = null;
  labRecdo.value = false;
  wireRecdo();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  resetRecdoForTests();
  labRecdo.value = false;
  protection.value = null;
  apps.value = [];
  sidebarEntries.value = [];
  layout.value = { mode: 1, items: [] };
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("with the lab off", () => {
  it("offers no Record, does not start, and records nothing", async () => {
    expect(recCmds()).toEqual([]);
    runCommand(RECDO_START);
    expect(recdoRecording.value).toBeNull();
    await noteRecdoAction(NOTE_ACTION, { title: "x" }, "ok");
    sidebarEntries.value = [row("t1", "https://other.example/")];
    expect(recdoRecording.value).toBeNull();
    act(() => { render(h(RecdoPill, null), root); });
    expect(root.textContent).toBe("");
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labRecdo.value = true; });

  it.each([
    { from: "topbar", observe: noteTopbarAction, end: "Stop" },
    { from: "bar", observe: noteRecdoAction, end: "Stop" },
    { from: "bar", observe: noteRecdoAction, end: "Lock" },
    { from: "topbar", observe: noteTopbarAction, end: "Lab off" },
  ] as const)("keeps late $from metadata in its own recording after $end", async ({ from, observe, end }) => {
    const appId = "dev.fixture.scratchpad";
    const meta = (id: string, title: string): ActionInfo => ({
      appId, appName: "Fictional scratchpad", id, title, sideEffect: "local", handler: "worker",
      input: { type: "object", properties: { label: { type: "string" } } },
    });
    const first = meta("scratchpad.first.v1", "First task");
    const ready = meta("scratchpad.ready.v1", "Ready task");
    const delayed = meta("scratchpad.delayed.v1", "Earlier task");
    const omitted = meta("scratchpad.omitted.v1", "Earlier declined task");
    const current = meta("scratchpad.current.v1", "Current task");
    let finishLookup: (items: ActionInfo[]) => void = () => { throw new Error("fixture has no pending catalog"); };
    const pending = new Promise<ActionInfo[]>((resolve) => { finishLookup = resolve; });
    const actions = vi.fn<() => Promise<ActionInfo[]>>()
      .mockResolvedValueOnce([first])
      .mockReturnValue(pending);
    const blocked = () => { throw new Error("a recording observer must not invoke, open, write or fetch"); };
    const invoke = vi.fn(blocked);
    const openRecipe = vi.fn(blocked);
    const fetch = vi.mocked(globalThis.fetch).mockImplementation(blocked);
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
    const clear = vi.spyOn(Storage.prototype, "clear").mockImplementation(blocked);
    // The observing shell has no panes, no app frames, and no action dispatch.
    apps.value = [app(RECIPES, "Recipes")];
    sidebarEntries.value = [];
    layout.value = desk();
    setRecdoDeps({ actions, invoke, openRecipe, announce: () => {}, toast: () => 1, now: () => clock });
    const heard = vi.fn<ActionTap>();
    const unlisten = tapActionsSeen(heard);

    try {
      expect(startRecording()).toBe(true);
      const startedAt = recdoRecording.value?.startedAt;
      // A different observation updates the recording while the promised metadata is pending.
      const firstLookup = observe({ appId, id: first.id }, { label: "first label" }, "ok", false);
      await observe({ ...ready, schema: ready.input }, { label: "ready label" }, "ok", false);
      await firstLookup;
      expect(recdoRecording.value?.events).toMatchObject([
        { kind: "action", action: ready.id }, { kind: "action", action: first.id, title: first.title },
      ]);
      const old = observe({ appId, id: delayed.id }, { label: "earlier label" }, "ok", true);
      const oldDenied = observe({ appId, id: omitted.id }, {}, "denied", false);
      expect(actions).toHaveBeenCalledTimes(3);
      if (end === "Lock") protection.value = { state: "locked" } as never;
      else if (end === "Lab off") labRecdo.value = false;
      else stopRecording();
      expect(recdoRecording.value).toBeNull();
      const stopped = recdoDraft.value;
      const firstSteps = end === "Lab off" ? undefined : [ready.id, first.id];
      expect(stopped?.steps.map((s) => s.action)).toEqual(firstSteps);
      if (end === "Lock") protection.value = null;
      if (end === "Lab off") labRecdo.value = true;

      expect(startRecording()).toBe(true);
      expect(recdoRecording.value?.startedAt).toBe(startedAt); // Same fake clock, different recording.
      await observe({ ...current, schema: current.input }, { label: "current label" }, "ok", false);
      expect(recdoRecording.value?.events).toMatchObject([{ kind: "action", action: current.id }]);
      finishLookup([delayed, omitted]);
      await Promise.all([old, oldDenied]);
      expect.soft(recdoRecording.value?.events).toMatchObject([{ kind: "action", action: current.id }]);
      expect.soft(recdoRecording.value?.left).toEqual([]);
      expect(stopped?.steps.map((s) => s.action)).toEqual(firstSteps);
      expect(stopped?.left ?? []).toEqual([]);
      stopRecording();
      expect.soft(recdoDraft.value?.steps.map((s) => s.action)).toEqual([current.id]);
      expect.soft(recdoDraft.value?.left).toEqual([]);
      expect(heard.mock.calls.slice(-2)).toMatchObject([
        [{ id: delayed.id }, { label: "earlier label" }, "ok", clock, { from, asked: true }],
        [{ id: omitted.id }, {}, "denied", clock, { from }],
      ]);
      for (const attempted of [invoke, openRecipe, write, remove, clear, fetch]) expect(attempted).not.toHaveBeenCalled();
    } finally {
      unlisten();
    }
  });

  it("needs the Recipes app to save to", () => {
    apps.value = [app(BROWSER, "Browser")];
    expect(recCmds()).toEqual([]);
    expect(startRecording()).toBe(false);
  });

  it("shows the pill from Record to Stop, and records only what happens in between", async () => {
    await noteRecdoAction(NOTE_ACTION, { title: "before" }, "ok"); // before Record: not kept
    expect(recCmds()).toEqual(["Record a recipe"]);
    runCommand(RECDO_START);
    expect(said.at(-1)).toMatch(/^Recording a recipe/);
    expect(recCmds()).toEqual(["Stop recording the recipe", "Cancel recording"]);
    act(() => { render(h(RecdoPill, null), root); });
    expect(root.querySelector("[data-testid=recdo-pill]")?.textContent).toContain("Recording a recipe · nothing yet");

    // The page that was already open is not a step; the one opened now is.
    clock += 10_000;
    act(() => { sidebarEntries.value = [row("t1", "https://shop.example/orders?q=Northwind&token=s3cret")]; });
    // An app opened, an app action run from the command bar, one with a password, and one that was denied.
    clock += 10_000;
    act(() => { layout.value = desk(v("b1", BROWSER), v("n1", NOTES)); });
    clock += 10_000;
    await act(async () => { await noteRecdoAction(NOTE_ACTION, { title: "Orders · Northwind", text: "checked" }, "ok"); });
    await act(async () => { await noteRecdoAction({ appId: "dev.mini.vault", appName: "Vault", id: "vault.unlock.v1", title: "Unlock" }, { password: "hunter2" }, "ok"); });
    await act(async () => { await noteRecdoAction({ ...NOTE_ACTION, id: "notes.delete.v1", title: "Delete a note" }, { id: "n9" }, "denied"); });
    // A private tab, opened and browsed: nothing of it is kept.
    act(() => { layout.value = desk(v("b1", BROWSER), v("n1", NOTES), v("b2", BROWSER, { params: { private: true, url: "https://bank.example/" } })); });
    act(() => { sidebarEntries.value = [row("t1", "https://shop.example/orders?q=Northwind&token=s3cret"), row("t2", "https://bank.example/acct", { private: true, ownerInstance: "b2" })]; });

    const rec = recdoRecording.value;
    expect(rec?.events.map((e) => e.kind)).toEqual(["navigate", "open", "action"]);
    expect(rec?.events[0]).toMatchObject({ url: "https://shop.example/orders?q=Northwind" });
    expect(rec?.left).toEqual([
      "“Unlock” was left out: it has a password, card or code field, which is never recorded.",
      "“Delete a note” did not run, so it was left out.",
      "A private tab or view was not recorded.",
    ]);
    expect(JSON.stringify(rec)).not.toMatch(/hunter2|s3cret|bank\.example|before/);
    expect(root.querySelector("[data-testid=recdo-pill]")?.textContent).toContain("3 so far");

    act(() => { byText("Stop")?.click(); });
    expect(recdoRecording.value).toBeNull();
    expect(recdoDraft.value?.steps.map((s) => [s.title, s.runnable])).toEqual([["Open shop.example", true], ["Opened Notes", false], ["Create a note", true]]);
    expect(invoked).toEqual([]); // nothing ran, nothing was saved
  });

  it("shows the cards; a tap switches a value, a card can be taken out, and Save hands Recipes an ordinary recipe", async () => {
    runCommand(RECDO_START);
    clock += 10_000;
    act(() => { sidebarEntries.value = [row("t1", "https://shop.example/vendors/Northwind")]; });
    clock += 10_000;
    await act(async () => { await noteRecdoAction(NOTE_ACTION, { title: "Vendor check · Northwind", text: "Looks fine" }, "ok"); });
    act(() => { layout.value = desk(v("b1", BROWSER), v("n1", NOTES)); });
    runCommand(RECDO_STOP);
    expect(recdoShown.value).toBe(true);
    act(() => { render(h(RecdoMount, {}), root); });

    expect(root.querySelector("[role=dialog]")?.getAttribute("aria-label")).toBe("Recorded recipe");
    expect([...root.querySelectorAll(".rd-card small")].map((e) => e.textContent)).toEqual(["Step 1 · Browser", "Step 2 · Notes", "Not a step · Notes"]);
    // "Northwind" stands in both steps: one input, shown as {repeated} in both places, pressed.
    const vendor = values().filter((b) => b.textContent === "{repeated}");
    expect(vendor).toHaveLength(2);
    expect(vendor.every((b) => b.getAttribute("aria-pressed") === "true")).toBe(true);
    expect(vendor[0]?.getAttribute("aria-label")).toMatch(/^Repeated value: Northwind, an input, asked each time it runs \(used in 2 places\)\. Press to make it fixed\.$/);
    expect(root.querySelector(".rd-ins")?.textContent).toContain("Repeated value");

    // Tap the note's text: it becomes an input too; tap again: fixed.
    const text = () => values().find((b) => b.getAttribute("aria-label")?.startsWith("Text:"));
    expect(text()?.getAttribute("aria-pressed")).toBe("false");
    act(() => { text()?.click(); });
    expect(text()?.getAttribute("aria-pressed")).toBe("true");
    act(() => { text()?.click(); });
    expect(text()?.getAttribute("aria-pressed")).toBe("false");

    // Take out the card that is only shown.
    act(() => { (root.querySelector("[aria-label='Take out “Opened Notes”']") as HTMLButtonElement | null)?.click(); });
    expect(root.querySelectorAll(".rd-card")).toHaveLength(2);

    // Rename and save: one call, to Recipes' own save action, with a recipe Recipes accepts.
    const name = root.querySelector<HTMLInputElement>("input");
    act(() => { if (name) { name.value = "Vendor check"; name.dispatchEvent(new Event("input", { bubbles: true })); } });
    await act(async () => { byText("Save as recipe")?.click(); await Promise.resolve(); });
    expect(invoked.map((r) => r.action)).toEqual(["recipes.save.v1"]);
    const sent = invoked[0]?.input as { recipe?: unknown } | undefined;
    const saved = validateRecipe(sent?.recipe);
    expect(saved).toMatchObject({ title: "Vendor check", mode: "ask", prompt: "" });
    expect(saved.steps).toEqual([
      { label: "Open shop.example", action: "browser.navigate.v1", input: { url: "https://shop.example/vendors/{{repeated}}" } },
      { label: "Create a note", action: "notes.create.v1", input: { title: "Vendor check · {{repeated}}", text: "Looks fine" } },
    ]);
    expect(toasts.at(-1)).toBe("Saved “Vendor check” in Recipes. Nothing has run; run it from Recipes when you want.");
    expect(recdoDraft.value).toBeNull();
    expect(root.textContent).toBe("");
  });

  it.each(["ok", "pending", "denied", "error"] as const)("a late save leaves the next recording alone (%s)", async status => {
    let finish = () => {};
    const reply = new Promise<InvokeResponse>((resolve, reject) => {
      finish = () => {
        if (status === "error") reject(new Error("Earlier save failed"));
        else if (status === "ok") resolve({ status, invocation: "i", output: {} });
        else if (status === "pending") resolve({ status, invocation: "i", request: "r", expiresAt: clock + 1000 });
        else resolve({ status, invocation: "i", error: { code: "denied_by_rule", message: "Earlier save denied" } });
      };
    });
    const invoke = vi.fn(() => reply);
    setRecdoDeps({ invoke, announce: vi.fn(), toast: () => 1, now: () => clock });
    expect(startRecording()).toBe(true);
    await noteRecdoAction(NOTE_ACTION, { title: "First" }, "ok");
    stopRecording();
    const saving = saveDraft();
    expect(invoke).toHaveBeenCalledTimes(1);
    recdoShown.value = false;
    expect(startRecording()).toBe(true);
    await noteRecdoAction(NOTE_ACTION, { title: "Second" }, "ok");
    stopRecording();
    const next = recdoDraft.peek();
    expect(next).not.toBeNull();
    finish();
    expect(await saving).toBe(status === "ok" || status === "pending");
    expect(recdoDraft.peek()).toBe(next);
    expect(recdoShown.peek()).toBe(true);
    expect(recdoError.peek()).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each(["closed before replying", "escaped before replying", "still open", "same review"])("does not let a delayed save take focus from Keyboard shortcuts (%s)", async (visit) => {
    let release!: (result: InvokeResponse) => void;
    const reply = new Promise<InvokeResponse>((resolve) => { release = resolve; });
    const invoke = vi.fn((_request: InvokeRequest) => reply);
    const openRecipe = vi.fn();
    setRecdoDeps({ invoke, announce: vi.fn(), toast: (t) => { toasts.push(t); return 1; }, openRecipe, now: () => clock });
    const opener = document.body.appendChild(document.createElement("textarea"));
    opener.setAttribute("aria-label", "Original editor");
    let newer: HTMLInputElement | null = null;
    const overlays = () => h("div", {}, h(RecdoMount, {}), shortcutsOpen.value ? h(ShortcutsSheet, {}) : null);
    try {
      act(() => { shortcutsOpen.value = false; render(h(overlays, {}), root); });
      expect(startRecording()).toBe(true);
      await noteRecdoAction(NOTE_ACTION, { title: "Fixture note" }, "ok");
      opener.focus();
      await act(async () => { runCommand(RECDO_STOP); });
      const field = root.querySelector<HTMLInputElement>("input");
      if (!field) throw new Error("Missing recipe name");
      await vi.waitFor(() => expect(document.activeElement).toBe(field));
      const prepared = recdoDraft.peek();
      expect(prepared?.steps).toHaveLength(1);
      const save = byText("Save as recipe");
      if (!save) throw new Error("Missing Save as recipe");
      await act(() => { save.focus(); save.click(); save.click(); });
      expect(invoke).toHaveBeenCalledTimes(1);
      const request = invoke.mock.calls[0]?.[0];
      expect(request?.action).toBe("recipes.save.v1");
      const submitted = validateRecipe((request?.input as { recipe?: unknown } | undefined)?.recipe);

      if (visit === "closed before replying" || visit === "escaped before replying") {
        if (visit === "escaped before replying") {
          await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
        } else {
          const close = root.querySelector<HTMLButtonElement>("[aria-label='Close']");
          if (!close) throw new Error("Missing Close");
          await act(() => { close.click(); });
        }
        expect(recdoShown.peek()).toBe(false);
        expect(recdoDraft.peek()).toBe(prepared);
        await vi.waitFor(() => expect(document.activeElement).toBe(opener));
      }
      if (visit === "same review") {
        field.focus();
      } else {
        // The actual shell command for Mod+/ opens its own sheet without waiting for the Recipes review.
        await act(() => { expect(runCommand("openShortcuts")).toBe(true); });
        newer = root.querySelector<HTMLInputElement>("input[aria-label='Find a binding']");
        if (!newer) throw new Error("Missing shortcut editor search");
        await vi.waitFor(() => expect(document.activeElement).toBe(newer));
        const search = newer;
        await act(() => { search.value = "pane"; search.dispatchEvent(new Event("input", { bubbles: true })); });
      }
      await act(async () => { release({ status: "ok", invocation: "fixture-save", output: { recipe: { id: submitted.id } } }); await reply; });

      expect(recdoDraft.peek()).toBeNull();
      expect(root.querySelector("[aria-label='Recorded recipe']")).toBeNull();
      expect(toasts.at(-1)).toContain("Nothing has run");
      expect(openRecipe).not.toHaveBeenCalled();
      expect(invoke).toHaveBeenCalledTimes(1);
      if (newer) {
        expect(newer.value).toBe("pane");
        expect(newer.isConnected).toBe(true);
      }
      expect(document.activeElement).toBe(newer ?? opener);
    } finally {
      release({ status: "denied", invocation: "fixture-save-finished", error: { code: "denied_by_rule", message: "Fixture finished" } });
      await reply;
      await act(() => { shortcutsOpen.value = false; });
      opener.remove();
    }
  });

  it.each(["refused", "saved"] as const)("lets a new recording save while an earlier save is still pending (%s)", async (earlier) => {
    type Release = (response: InvokeResponse) => void;
    const releases: Release[] = [];
    const openRecipe = vi.fn();
    const invoke = vi.fn((_request: InvokeRequest) => new Promise<InvokeResponse>((resolve) => { releases.push(resolve); }));
    setRecdoDeps({ invoke, openRecipe, announce: vi.fn(), toast: (t) => { toasts.push(t); return 1; }, now: () => clock });
    const button = (label: string) => {
      const found = byText(label);
      if (!(found instanceof HTMLButtonElement)) throw new Error(`Missing button: ${label}`);
      return found;
    };
    const field = () => {
      const input = root.querySelector<HTMLInputElement>("input");
      if (!input) throw new Error("Missing recipe name");
      return input;
    };
    const fill = (input: HTMLInputElement, title: string) => {
      input.focus();
      input.value = title;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const refused: InvokeResponse = { status: "denied", invocation: "earlier", error: { code: "denied_by_rule", message: "Only the earlier save was refused." } };
    const saved = (id: string): InvokeResponse => ({ status: "ok", invocation: id, output: { recipe: { id } } });
    const overlays = () => h("div", {}, h(RecdoPill, {}), h(RecdoMount, {}));
    try {
      await act(() => { render(h(overlays, {}), root); expect(runCommand(RECDO_START)).toBe(true); });
      await act(async () => { await noteRecdoAction(NOTE_ACTION, { title: "First note" }, "ok"); });
      await act(() => { button("Stop").click(); });
      await act(() => { fill(field(), "Earlier recipe"); button("Save as recipe").click(); });
      expect(button("Saving…").disabled).toBe(true);
      expect(invoke).toHaveBeenCalledTimes(1);

      await act(() => { button("Record again").click(); });
      expect(root.querySelector("[aria-label='Recorded recipe']")).toBeNull();
      clock += 1000;
      await act(async () => { await noteRecdoAction(NOTE_ACTION, { title: "Second note" }, "ok"); });
      await act(() => { button("Stop").click(); });
      const newer = field();
      await act(() => { fill(newer, "Newer recipe"); });
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(byText("Saving…")).toBeUndefined();
      expect(button("Save as recipe").disabled).toBe(false);
      await act(() => { button("Save as recipe").click(); });
      expect(invoke).toHaveBeenCalledTimes(2);
      const submitted = invoke.mock.calls.map(([r]) => validateRecipe((r.input as { recipe?: unknown }).recipe));
      expect(invoke.mock.calls.map(([r]) => r.action)).toEqual(["recipes.save.v1", "recipes.save.v1"]);
      expect(submitted.map((r) => [r.title, r.inputs[0]?.default])).toEqual([["Earlier recipe", "First note"], ["Newer recipe", "Second note"]]);
      expect(submitted[0]?.id).not.toBe(submitted[1]?.id);
      expect(button("Saving…").disabled).toBe(true);
      await act(() => { button("Saving…").click(); });
      expect(invoke).toHaveBeenCalledTimes(2);

      await act(async () => { releases[0]?.(earlier === "refused" ? refused : saved(submitted[0]?.id ?? "earlier")); });
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(newer.value).toBe("Newer recipe");
      expect(document.activeElement).toBe(newer);
      expect(button("Saving…").disabled).toBe(true);
      expect(toasts).toHaveLength(earlier === "refused" ? 0 : 1);
      expect(openRecipe).not.toHaveBeenCalled();

      await act(async () => { releases[1]?.(saved(submitted[1]?.id ?? "newer")); });
      expect(root.querySelector("[aria-label='Recorded recipe']")).toBeNull();
      expect(toasts.at(-1)).toContain("Saved “Newer recipe”");
      expect(openRecipe).not.toHaveBeenCalled();
      expect(invoke).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => { for (const release of releases) release(refused); });
    }
  });

  it("a late save keeps a renamed draft open", async () => {
    const invoke = vi.fn(async () => ({ status: "ok", output: {}, invocation: "i" }) as InvokeResponse);
    setRecdoDeps({ invoke, announce: vi.fn(), toast: () => 1, now: () => clock });
    expect(startRecording()).toBe(true);
    await noteRecdoAction(NOTE_ACTION, { title: "First" }, "ok");
    stopRecording();
    const before = recdoDraft.peek();
    const saving = saveDraft();
    recdoTitle.value = "Renamed while saving";
    expect(await saving).toBe(true);
    expect(recdoDraft.peek()).toBe(before);
    expect(recdoShown.peek()).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("keeps the draft when Recipes does not save it, and says why", async () => {
    setRecdoDeps({ invoke: async () => ({ status: "denied", error: { code: "denied_by_rule", message: "A rule stopped it." }, invocation: "i" }) as InvokeResponse, now: () => clock });
    runCommand(RECDO_START);
    await noteRecdoAction(NOTE_ACTION, { title: "Daily" }, "ok");
    runCommand(RECDO_STOP);
    expect(await saveDraft()).toBe(false);
    expect(recdoError.value).toBe("A rule stopped it.");
    expect(recdoDraft.value).not.toBeNull();
  });

  it("closing the review keeps the draft for Review the recorded recipe; Discard throws it away", () => {
    runCommand(RECDO_START);
    runCommand(RECDO_STOP);
    act(() => { render(h(RecdoMount, {}), root); });
    expect(root.textContent).toContain("Nothing was recorded.");
    act(() => { (root.querySelector("[aria-label=Close]") as HTMLButtonElement | null)?.click(); });
    expect(recdoShown.value).toBe(false);
    expect(recCmds()).toEqual(["Record a recipe", "Review the recorded recipe"]);
    act(() => { runCommand("recdo.review"); });
    expect(recdoShown.value).toBe(true);
    act(() => { byText("Discard")?.click(); });
    expect(recdoDraft.value).toBeNull();
  });

  it("records an action the standalone command bar ran, looking up its app and fields", async () => {
    vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {}, invocation: "i" } as InvokeResponse);
    runCommand(RECDO_START);
    handlePaletteDispatch({ kind: "action", actionId: "notes.create.v1", title: "Create a note", input: { title: "From the bar" } });
    await vi.waitFor(() => expect(recdoRecording.value?.events).toHaveLength(1));
    expect(recdoRecording.value?.events[0]).toMatchObject({ kind: "action", appId: NOTES, appName: "Notes", action: "notes.create.v1", input: { title: "From the bar" } });
    expect(recdoRecording.value?.events[0]).not.toHaveProperty("ask");
  });

  it("a command-bar step that went through the bar's own confirm is saved as one that asks again; any other is not", async () => {
    vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {}, invocation: "i" } as InvokeResponse);
    runCommand(RECDO_START);
    // The window's bar: its second press (paneRun.ts runAction with `asked`), then a plain run.
    await act(async () => { await runAction({ ...NOTE_ACTION, input: NOTE_ACTION.schema, handler: "worker" } as never, { title: "Confirmed" }, { asked: true }); });
    await act(async () => { await runAction({ ...NOTE_ACTION, input: NOTE_ACTION.schema, handler: "worker" } as never, { title: "Plain" }); });
    // The standalone bar's second press comes over as `asked: true`; anything else there is a plain run.
    handlePaletteDispatch({ kind: "action", actionId: "notes.create.v1", title: "Create a note", input: { title: "Standalone" }, asked: true });
    await vi.waitFor(() => expect(recdoRecording.value?.events).toHaveLength(3));
    handlePaletteDispatch({ kind: "action", actionId: "notes.create.v1", title: "Create a note", input: { title: "Not asked" }, asked: "yes" });
    await vi.waitFor(() => expect(recdoRecording.value?.events).toHaveLength(4));
    expect(recdoRecording.value?.events.map((e) => ("ask" in e ? e.ask : false))).toEqual([true, false, true, false]);
    runCommand(RECDO_STOP);
    expect(recdoDraft.value?.steps.map((s) => !!s.ask)).toEqual([true, false, true, false]);
    act(() => { render(h(RecdoMount, {}), root); });
    expect(root.textContent).toMatch(/asks you again before this step every time it runs/);
    invoked = [];
    expect(await saveDraft()).toBe(true);
    const saved = validateRecipe((invoked[0]?.input as { recipe: unknown } | undefined)?.recipe);
    expect(saved.steps.map((s) => !!s.ask)).toEqual([true, false, true, false]);
  });

  it("Tab for the desk hears a confirmed bar run as one that asked first", async () => {
    const heard: unknown[] = [];
    const off = tapActionsSeen((_a, _i, _s, _at, how) => { heard.push(how); });
    await noteRecdoAction(NOTE_ACTION, { title: "x" }, "ok", true);
    await noteRecdoAction(NOTE_ACTION, { title: "y" }, "ok");
    off();
    expect(heard).toEqual([{ from: "bar", asked: true }, { from: "bar" }]);
  });

  it("stops when Mini locks, and throws the recording away when the lab goes off", async () => {
    runCommand(RECDO_START);
    await noteRecdoAction(NOTE_ACTION, { title: "Daily" }, "ok");
    act(() => { protection.value = { state: "locked" } as never; });
    expect(recdoRecording.value).toBeNull();
    expect(recdoDraft.value?.steps).toHaveLength(1);
    expect(said.at(-1)).toMatch(/^Mini locked\. Recording stopped\./);
    act(() => { protection.value = null; });
    expect(startRecording()).toBe(true);
    act(() => { labRecdo.value = false; });
    expect(recdoRecording.value).toBeNull();
    expect(recdoDraft.value).toBeNull();
    expect(said.at(-1)).toBe("Recording cancelled. Nothing was kept.");
  });

  it("keeps the review when Record again cannot start, then restarts once the top bar returns", async () => {
    expect(startRecording()).toBe(true);
    await noteRecdoAction(NOTE_ACTION, { title: "Daily" }, "ok");
    act(() => { stageRequested.value = "full-skin"; });
    try {
      const draft = recdoDraft.value;
      expect(draft?.steps).toHaveLength(1);
      recdoTitle.value = "Morning notes";
      act(() => { render(h(RecdoMount, {}), root); });
      const again = byText("Record again");
      if (!again) throw new Error("Missing Record again button");
      act(() => { again.click(); });
      expect(recdoRecording.value).toBeNull();
      expect(recdoDraft.value).toBe(draft);
      expect(recdoShown.value).toBe(true);
      expect(recdoTitle.value).toBe("Morning notes");
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("top bar");
    } finally {
      act(() => { stageRequested.value = "full-shell"; });
    }
    act(() => { byText("Record again")?.click(); });
    expect(recdoRecording.value?.events).toEqual([]);
    expect(recdoDraft.value).toBeNull();
    expect(recdoShown.value).toBe(false);
    expect(recdoError.value).toBeNull();
    expect(invoked).toEqual([]);
  });

  it("is offered only while the top bar that carries the pill shows, and stops when the bar goes", async () => {
    runCommand(RECDO_START);
    await noteRecdoAction(NOTE_ACTION, { title: "Daily" }, "ok");
    act(() => { stageRequested.value = "full-skin"; });
    try {
      expect(recdoRecording.value).toBeNull();
      expect(recdoDraft.value?.steps).toHaveLength(1);
      expect(said.at(-1)).toMatch(/^The top bar, which shows that Mini is recording, was hidden\. Recording stopped\./);
      expect(recCmds()).not.toContain("Record a recipe");
      expect(startRecording()).toBe(false);
    } finally {
      act(() => { stageRequested.value = "full-shell"; });
    }
    expect(recCmds()).toContain("Record a recipe");
  });

  it("records the Chromium engine pack, and an old install of the retired spike, as an app opened, never as a page", () => {
    apps.value = [...apps.value, app("dev.mini.engine.chromium", "Chromium engine"), app("dev.mini.browser-chromium", "Chromium preview")];
    runCommand(RECDO_START);
    clock += 10_000;
    const url = { params: { url: "https://pack.example/" } };
    act(() => { layout.value = desk(v("b1", BROWSER), v("e1", "dev.mini.engine.chromium", url), v("s1", "dev.mini.browser-chromium", url)); });
    expect(recdoRecording.value?.events.map((e) => [e.kind, e.appId])).toEqual([["open", "dev.mini.engine.chromium"], ["open", "dev.mini.browser-chromium"]]);
    expect(JSON.stringify(recdoRecording.value)).not.toMatch(/pack\.example/);
  });
});

describe("a top-bar action button's press, while recording", () => {
  const TIDY_DEF = { id: "notes.tidy.v1", title: "Tidy the list", sideEffect: "local", handler: "worker", input: { type: "object", properties: { list: { type: "string" } } } };
  const SIGN_DEF = { id: "notes.lock.v1", title: "Lock the note", sideEffect: "local", handler: "worker", input: { type: "object", properties: { passcode: { type: "string" } } } };
  const TIDY = { id: "tidy", title: "Tidy", action: "notes.tidy.v1", icon: "wand", input: { list: "Groceries" } };
  const notesApp = () => ({ ...(app(NOTES, "Notes") as object), manifest: { ...(app(NOTES, "Notes") as { manifest: object }).manifest, actions: [TIDY_DEF, SIGN_DEF] } }) as never;
  let status: InvokeResponse["status"] = "ok";
  beforeEach(() => {
    labRecdo.value = true;
    status = "ok";
    apps.value = [app(BROWSER, "Browser"), notesApp(), app(RECIPES, "Recipes")];
    confirmDlg.value = null;
    vi.spyOn(api, "invoke").mockImplementation(async () => (status === "ok" ? { status: "ok", output: {}, invocation: "t" } : status === "pending" ? { status: "pending", request: "r", expiresAt: 0, invocation: "t" } : { status: "denied", error: { code: "denied", message: "No" }, invocation: "t" }) as InvokeResponse);
  });
  afterEach(() => { confirmDlg.value = null; });
  const press = async (a: typeof TIDY) => { await act(async () => { await pressTopbarAction(NOTES, a); await Promise.resolve(); await Promise.resolve(); }); };

  it("is recorded as a step, with the same rules as one from the command bar; nothing before Record", async () => {
    await press(TIDY);
    expect(recdoRecording.value).toBeNull();
    runCommand(RECDO_START);
    await press(TIDY);
    await vi.waitFor(() => expect(recdoRecording.value?.events).toHaveLength(1));
    expect(recdoRecording.value?.events[0]).toEqual({ kind: "action", at: clock, appId: NOTES, appName: "Notes", action: "notes.tidy.v1", title: "Tidy the list", sideEffect: "local", input: { list: "Groceries" } });
    // One that did not run is left out and said so; one with a code field is never kept.
    status = "denied";
    await press(TIDY);
    status = "ok";
    await press({ ...TIDY, id: "lock", action: "notes.lock.v1", input: { passcode: "1234" } } as never);
    await vi.waitFor(() => expect(recdoRecording.value?.left).toHaveLength(2));
    expect(recdoRecording.value?.events).toHaveLength(1);
    expect(JSON.stringify(recdoRecording.value)).not.toMatch(/1234/);
  });

  it("one that went through its confirm is saved as a step that asks again, never as one that skips it", async () => {
    runCommand(RECDO_START);
    await act(async () => { await pressTopbarAction(NOTES, { ...TIDY, confirm: "Tidy the whole list?" }); });
    expect(confirmDlg.value?.title).toBe("Tidy");
    // Cancelled at the confirm: nothing ran, nothing is recorded.
    confirmDlg.value = null;
    expect(recdoRecording.value?.events).toEqual([]);
    await act(async () => { await pressTopbarAction(NOTES, { ...TIDY, confirm: "Tidy the whole list?" }); });
    await act(async () => { await confirmDlg.value?.run(); await Promise.resolve(); await Promise.resolve(); });
    await vi.waitFor(() => expect(recdoRecording.value?.events).toHaveLength(1));
    expect(recdoRecording.value?.events[0]).toMatchObject({ action: "notes.tidy.v1", ask: true });
    runCommand(RECDO_STOP);
    expect(recdoDraft.value?.steps[0]).toMatchObject({ ask: true });
    act(() => { render(h(RecdoMount, {}), root); });
    expect(root.textContent).toMatch(/asks you again before this step every time it runs/);
    invoked = [];
    expect(await saveDraft()).toBe(true);
    const saved = validateRecipe((invoked[0]?.input as { recipe: unknown } | undefined)?.recipe);
    expect(saved.steps).toEqual([{ label: "Tidy the list", action: "notes.tidy.v1", input: { list: "Groceries" }, ask: true }]);
  });
});
