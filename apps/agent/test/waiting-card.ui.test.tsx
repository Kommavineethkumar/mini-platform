// @vitest-environment happy-dom
// From hearing that the Agent waits to the card that answers it: one key, named in what is said and in the shortcuts list,
// in the full chat and in the side panel. It lands on the card, never on a button; nothing moves without it; and after the
// decision, which the shell takes in its own dialog, the keyboard is in the message box.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Run, Step } from "../src/core/types";
import { SHORTCUTS } from "../src/ui/CommandPalette";
import type { Controller, UiState } from "../src/ui/controller";
import { HandoffCard } from "../src/ui/panel/Thread";
import { RequestCard, RunBody } from "../src/ui/parts";
import { keepFocus, messageBox } from "../src/ui/keyFocus";
import { RunAnnouncer } from "../src/ui/RunAnnouncer";
import { shortcutFor } from "../src/ui/shortcuts";
import { WAITING_KEYS } from "../src/ui/waitingCard";
import { LAB_KEYS, SHELL_KEYS } from "../../../sdk/types/shellKeys";
import { canonical, checkChord } from "../../../ui/shell/src/state/shortcutsModel";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
let root: HTMLElement;
let focused: { mockReturnValue: (v: boolean) => unknown };
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); focused = vi.spyOn(document, "hasFocus").mockReturnValue(true); });
afterEach(() => { void act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const NOTE: Step = { id: "s1", kind: "tool", title: "Create a note · Notes", action: "notes.create.v1", status: "waiting", startedAt: 0, request: "req_1", risk: "write_local" };
const ASK = { id: "s2", kind: "tool", title: "Asked you", virtual: "ask", status: "waiting", startedAt: 0, request: "req_2", ask: { prompt: "Which folder?", allowText: true } } as unknown as Step;
const run = (p: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "c1", title: "T", prompt: "Go", startedAt: 1, mode: "ask", research: false, maxSteps: 25, status: "waiting",
  segments: (p.steps ?? []).map((s) => ({ type: "step", stepId: s.id })), steps: [], grantsUsed: [], sources: [], origin: "ui", ...p,
} as unknown as Run);
const conv = { id: "c1", title: "Chat", items: [] } as unknown as Conversation;
const controller = (r: Run) => ({ state: { runs: { [r.id]: r }, sessions: {}, session: {}, conv, actions: [{ id: "notes.create.v1", appName: "Notes" }] }, subscribe: () => () => {}, subscribeRun: () => () => {}, mini: { ui: {} } }) as unknown as Controller;

const show = (r: Run, where: "full" | "panel" = "full") => act(() => {
  const c = controller(r);
  const waits = r.steps.find((s) => s.status === "waiting");
  render(<>
    <RunAnnouncer s={c.state as UiState} conv={conv} run={r} />
    {where === "full" ? <RunBody run={r} c={c} /> : waits && <HandoffCard c={c} conv={conv} step={waits} />}
    <textarea id="ag-input" />
  </>, root);
});
const said = () => root.querySelector("[data-run-said]")?.textContent;
const box = () => must(document.querySelector<HTMLElement>("#ag-input"));
const press = (key: string, o: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
  void act(() => { (document.activeElement ?? document.body).dispatchEvent(e); });
  return e;
};
const go = () => press("F8", { ctrlKey: true, shiftKey: true });

describe.each(["full", "panel"] as const)("the way to the card that waits (%s)", (where) => {
  it.each([["request", NOTE, "Agent asks to: Create a note, in Notes"], ["question", ASK, "The agent asks: Which folder?"]] as const)("goes to a %s by the key that is said", async (_kind, step, name) => {
    await show(run({ status: "running" }), where);
    box().focus();
    await show(run({ steps: [step] }), where);
    expect(said()).toMatch(/ Press (Control|Command) Shift F8 to go to it\.$/);
    // It is only said: the person's place is theirs until they press it.
    expect(document.activeElement).toBe(box());
    expect(go().defaultPrevented).toBe(true);
    const at = must(document.activeElement);
    expect(at.getAttribute("role")).toBe("group");
    expect(at.getAttribute("aria-label")).toBe(name);
    // Not a button, so Enter or Space pressed there answers nothing.
    expect(at.matches("button, a, input, textarea, select")).toBe(false);
    const clicked = vi.fn();
    root.addEventListener("click", clicked);
    press("Enter"); press(" ");
    expect(clicked).not.toHaveBeenCalled();
  });

  it("goes back to the message box once it is decided, also when the shell's dialog had the keyboard then", async () => {
    await show(run({ steps: [NOTE] }), where);
    go();
    await show(run({ status: "running", steps: [{ ...NOTE, status: "running" }] }), where);
    await act(async () => {});
    expect(document.activeElement).toBe(box());

    await show(run({ steps: [NOTE] }), where);
    go();
    focused.mockReturnValue(false);
    await show(run({ status: "running", steps: [{ ...NOTE, status: "running" }] }), where);
    await act(async () => {});
    // Not taken from the dialog; placed when the keyboard is back in this view.
    expect(document.activeElement).not.toBe(box());
    focused.mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    expect(document.activeElement).toBe(box());
  });
});

it("goes back to the message box from an answer box that turned itself off as it was sent (WebKit then says that focus left it)", async () => {
  root.innerHTML = '<div><input /></div><textarea id="ag-input"></textarea>';
  const card = must(root.querySelector<HTMLElement>("div"));
  const field = must(card.querySelector("input"));
  const stop = keepFocus(card, messageBox);
  field.focus();
  field.disabled = true;
  vi.spyOn(document, "activeElement", "get").mockReturnValueOnce(document.body);
  field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await Promise.resolve();
  field.remove();
  await vi.waitFor(() => expect(document.activeElement).toBe(box()));
  stop();
  root.innerHTML = "";
});

it("does nothing and promises nothing with no card, no focus here, or a dialog in front", async () => {
  await show(run({ status: "running" }));
  box().focus();
  expect(go().defaultPrevented).toBe(false);
  focused.mockReturnValue(false);
  await show(run({ steps: [NOTE] }));
  expect(said()).toBe("The agent needs your approval: Create a note.");
  focused.mockReturnValue(true);
  const dialog = document.createElement("div");
  dialog.setAttribute("aria-modal", "true");
  dialog.append(document.createElement("button"));
  root.append(dialog);
  must(dialog.querySelector("button")).focus();
  expect(go().defaultPrevented).toBe(false);
  expect(dialog.contains(document.activeElement)).toBe(true);
  dialog.remove();
});

it("is a key nothing else uses, and is in the shortcuts list", () => {
  for (const os of ["mac", "windows", "linux"] as const) {
    const chord = canonical("Mod+Shift+F8", os);
    expect(checkChord("Mod+Shift+F8", "someCommand", "key", {}, { os, hyper: false }), os).toEqual({ kind: "ok", chord });
    expect([...SHELL_KEYS, ...LAB_KEYS].map((k) => canonical(k, os)), os).not.toContain(chord);
  }
  expect(shortcutFor({ key: "F8", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false, isComposing: false })).toBeUndefined();
  for (const os of ["mac", "windows", "linux"] as const) expect(SHORTCUTS.filter((s) => canonical(s.keys, os) === canonical(WAITING_KEYS, os)), os).toHaveLength(1);
  expect(SHORTCUTS.filter((s) => s.keys === WAITING_KEYS).map((s) => s.label)).toEqual(["Go to the request or question the run is waiting on"]);
});

it("says once that a request was blocked from its card, in a line that was there before", async () => {
  const snapshot = { running: true, runId: "r1" };
  const c = { ...controller(run({ steps: [NOTE] })), session: { snapshot, stop: () => { snapshot.running = false; }, idle: async () => {} }, send: async () => true, addPermissionRule: async () => {} } as unknown as Controller;
  await act(() => render(<RequestCard step={NOTE} c={c} runId="r1" />, root));
  const card = must(root.querySelector(".req-card"));
  const line = must(card.querySelector(':scope > [role="status"]'));
  expect(line.textContent).toBe("");
  const block = must([...card.querySelectorAll("button")].find((b) => b.textContent === "Always say no in this chat"));
  expect(block.getAttribute("aria-label")).toBe("Always say no in this chat: create a note");
  await act(async () => { block.click(); });
  await vi.waitFor(() => expect(line.textContent).toMatch(/^Blocked: the agent will not create a note in this chat\./));
});
