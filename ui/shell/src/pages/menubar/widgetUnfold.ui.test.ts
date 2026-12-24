// @vitest-environment happy-dom
// A widget's row that opens in place, in the menu bar window: what is drawn under it, what each press says, and how it folds.
// What may be published and what a press runs is pages/tests/glanceUnfold.ui.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { GlanceModel } from "../../state/glanceModel";
import type { GlanceUnfolded } from "../../state/glanceUnfold";
import * as presenter from "../../state/glancePresenter";
import * as bridge from "../../state/desktopBridge";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import { MenuBarPopover } from "./MenuBarPopover";
import { forgetTyped, restLine, TYPED_KEPT_MS } from "./WidgetUnfold";

const W = { appId: "dev.mini.teamboard", widget: "my-open" }, VAULT = { appId: "dev.mini.vault", widget: "status" };
const tick = { id: "t.done.v1", label: "Done", icon: "check" };
const UNDER: GlanceUnfolded = {
  ...W, appName: "Team board", rows: [{ key: "a", title: "Send the invoice", sub: "Due today", button: tick }, { key: "b", title: "Book the room", button: { id: "t.join.v1", label: "Join" } }],
  more: 3, hidden: 1, actions: [{ id: "t.plan.v1", label: "Plan my day" }, { id: "t.sort.v1", label: "Sort" }], add: { id: "t.add.v1", label: "Add a task" },
};
const model = (over: Partial<GlanceModel> = {}): GlanceModel => ({
  v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], actions: [], counts: { requests: 0, urgent: 0, activities: 0 }, ask: ["agent"],
  widgets: [{ ...W, title: "My open tasks", text: "5 open", button: { id: "t.plan.v1", label: "Plan my day" } }, { ...VAULT, title: "Vault", text: "Locked" }], unfolds: [`${W.appId}/${W.widget}`], ...over,
});
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("not found"); return x; };

let root: HTMLElement;
let send: ReturnType<typeof vi.fn>;
let close: ReturnType<typeof vi.fn>;
const show = (m: GlanceModel) => act(() => { presenter.glance.value = m; bridge.menubarSession.value = { ...bridge.menubarSession.peek(), shown: true, snapshot: { locked: false, services: 0, routines: 0, pendingApprovals: 0, pausedUntil: null, keepRunning: true } as never }; });
const row = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>(".mb-wg .mini-lr-main, button.mb-wg")].find((b) => b.textContent?.includes(title)));
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(".mb-unf button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const tap = (el: HTMLElement | undefined) => act(async () => { must(el).click(); });
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const under = () => root.querySelector(".mb-unf");

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  send = vi.fn(async () => ({ ok: true })); close = vi.fn();
  vi.spyOn(presenter, "sendGlanceAct").mockImplementation(send as never);
  vi.spyOn(bridge, "requestMenubarReady").mockImplementation(() => {});
  vi.spyOn(bridge, "closeMenubarPopover").mockImplementation(close as never);
  await show(model());
  await act(() => { render(h(MenuBarPopover, {}), root); });
});
afterEach(() => { act(() => render(null, root)); forgetTyped(); root.remove(); presenter.glance.value = null; vi.restoreAllMocks(); });

it("asks for what is under a row on a press, folds on the next, and still opens the app of a row with nothing under it", async () => {
  expect(row("My open tasks").getAttribute("aria-expanded")).toBe("false");
  await tap(row("My open tasks"));
  expect(send).toHaveBeenLastCalledWith({ kind: "unfold", ...W, on: true });
  expect(under()).toBeNull();
  await show(model({ unfolded: UNDER }));
  expect(row("My open tasks").getAttribute("aria-expanded")).toBe("true");
  expect(under()?.id).toBe(row("My open tasks").getAttribute("aria-controls"));
  await tap(row("My open tasks"));
  expect(send).toHaveBeenLastCalledWith({ kind: "unfold", ...W, on: false });
  expect(row("Vault").hasAttribute("aria-expanded")).toBe(false);
  await tap(row("Vault"));
  expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { appId: VAULT.appId } });
});

it("draws the rows with tick boxes and buttons, the buttons the row does not have, and says each press by name", async () => {
  await show(model({ unfolded: UNDER }));
  expect(under()?.textContent).toContain("Due today");
  expect(root.querySelector(".mb-unf-rest")?.textContent).toBe("+3 more, 1 with a private name");
  // Plan my day is on the row itself.
  expect(button("Plan my day")).toBeUndefined();
  await tap(button("Done: Send the invoice"));
  expect(send).toHaveBeenLastCalledWith({ kind: "widget", ...W, id: "t.done.v1", label: "Done", row: "a" });
  await tap(button("Join"));
  expect(send).toHaveBeenLastCalledWith({ kind: "widget", ...W, id: "t.join.v1", label: "Join", row: "b" });
  await tap(button("Sort"));
  expect(send).toHaveBeenLastCalledWith({ kind: "widget", ...W, id: "t.sort.v1", label: "Sort" });
  await tap(button("Open Team board"));
  expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { appId: W.appId } });
  // While the row offers Undo, its own button is here.
  await show(model({ widgets: [{ ...W, title: "My open tasks", text: "Marked done", button: { id: "t.open.v1", label: "Undo" } }], unfolded: UNDER }));
  expect(button("Plan my day")).toBeDefined();
});

it("lets go of the second click of a double click once the rows have moved, and says why a press did not work", async () => {
  await show(model({ unfolded: UNDER }));
  await show(model({ unfolded: { ...UNDER, rows: UNDER.rows.slice(1).map((r) => ({ ...r, button: tick })) } }));
  await tap(button("Done: Book the room"));
  expect(send).not.toHaveBeenCalled();
  await act(() => new Promise<void>((r) => setTimeout(r, CLICK_GUARD_MS + 20)));
  send.mockResolvedValueOnce({ ok: false, message: "Team board is read only." });
  await tap(button("Done: Book the room"));
  expect(under()?.querySelector("[role=alert]")?.textContent).toBe("Team board is read only.");
});

it("shows a day in the words and sends it beside the line", async () => {
  await show(model({ unfolded: { ...UNDER, add: { ...must(UNDER.add), day: true } } }));
  const box = must(root.querySelector<HTMLInputElement>(".mb-unf input"));
  await act(() => { box.value = "Pay rent tomorrow"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.querySelector(".wv-day")?.textContent).toMatch(/^Tomorrow, /);
  await act(async () => { must(box.form).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r)); });
  expect(send).toHaveBeenLastCalledWith({ kind: "widgetAdd", ...W, id: "t.add.v1", text: "Pay rent", day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }, presenter.GLANCE_ADD_TIMEOUT_MS);
});

it("takes one line for the widget's box and keeps the words when they did not arrive", async () => {
  await show(model({ unfolded: UNDER }));
  const box = must(root.querySelector<HTMLInputElement>(".mb-unf input"));
  const write = (t: string) => act(() => { box.value = t; box.dispatchEvent(new Event("input", { bubbles: true })); });
  const enter = () => act(async () => { must(box.form).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r)); });
  await write("Call Ana");
  await enter();
  expect(send).toHaveBeenLastCalledWith({ kind: "widgetAdd", ...W, id: "t.add.v1", text: "Call Ana" }, presenter.GLANCE_ADD_TIMEOUT_MS);
  expect(box.value).toBe("");
  send.mockResolvedValueOnce({ ok: false, message: "No longer available" });
  await write("Call Bo");
  await enter();
  expect(box.value).toBe("Call Bo");
});

it("folds on Escape before the window closes, from the box too, and the keyboard goes back to the row", async () => {
  await show(model({ unfolded: UNDER }));
  const box = must(root.querySelector<HTMLInputElement>(".mb-unf input"));
  box.focus();
  await key(box, "Escape");
  expect(send).toHaveBeenLastCalledWith({ kind: "unfold", ...W, on: false });
  expect(document.activeElement).toBe(row("My open tasks"));
  send.mockClear();
  await key(must(root.querySelector("textarea")), "Escape");
  expect(send).toHaveBeenCalledExactlyOnceWith({ kind: "unfold", ...W, on: false });
  expect(close).not.toHaveBeenCalled();
  await show(model());
  await key(must(root.querySelector("textarea")), "Escape");
  expect(close).toHaveBeenCalledTimes(1);
});

it("opens the thing a row names from its title, by the row's name alone", async () => {
  await show(model({ unfolded: { ...UNDER, rows: [{ ...must(UNDER.rows[0]), opens: true }, must(UNDER.rows[1])] } }));
  const title = (t: string) => must([...root.querySelectorAll(".mb-unf .wv-title")].find((x) => x.textContent === t)).closest<HTMLElement>("button.wv-row");
  await tap(must(title("Send the invoice")));
  expect(send).toHaveBeenCalledExactlyOnceWith({ kind: "open", target: { ...W, row: "a" } });
  expect(title("Book the room")).toBeNull();
});

it("walks into the box and out of it with Up and Down, and not out of one with words in it", async () => {
  await show(model({ unfolded: UNDER }));
  const box = must(root.querySelector<HTMLInputElement>(".mb-unf input")), down = () => key(must(document.activeElement), "ArrowDown");
  must(button("Sort")).focus();
  await down();
  expect(document.activeElement).toBe(box);
  await down();
  expect(document.activeElement).toBe(button("Open Team board"));
  await key(must(document.activeElement), "ArrowUp");
  expect(document.activeElement).toBe(box);
  await key(box, "ArrowUp");
  expect(document.activeElement).toBe(button("Sort"));
  box.focus();
  await act(() => { box.value = "Call Ana"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await down();
  expect(document.activeElement).toBe(box);
});

it("keeps what was typed in the box while the window is closed, for ten minutes, and not past a lock", async () => {
  const box = () => must(root.querySelector<HTMLInputElement>(".mb-unf input"));
  const write = (t: string) => act(() => { box().value = t; box().dispatchEvent(new Event("input", { bubbles: true })); });
  const reopen = async () => { await show(model()); expect(under()).toBeNull(); await show(model({ unfolded: UNDER })); };
  await show(model({ unfolded: UNDER }));
  await write("Call Ana");
  await reopen();
  expect(box().value).toBe("Call Ana");
  // Only for the widget it was typed in.
  await show(model({ widgets: [{ ...VAULT, title: "Vault", text: "Locked" }], unfolds: [`${VAULT.appId}/${VAULT.widget}`], unfolded: { ...UNDER, ...VAULT } }));
  expect(box().value).toBe("");
  await show(model({ audience: "locked", widgets: [], unfolds: undefined }));
  await reopen();
  expect(box().value).toBe("");
  // Cleared by hand is gone too.
  await write("Call Bo"); await write("");
  await reopen();
  expect(box().value).toBe("");
  vi.useFakeTimers();
  try {
    await write("Call Cy");
    await show(model());
    vi.advanceTimersByTime(TYPED_KEPT_MS + 1);
    await show(model({ unfolded: UNDER }));
    expect(box().value).toBe("");
  } finally { vi.useRealTimers(); }
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/Call/);
});

it("says how many are not in the rows, and how many of them it does not name", () => {
  const rows = UNDER.rows;
  expect(restLine({ rows })).toBe("");
  expect(restLine({ rows, more: 2 })).toBe("+2 more");
  expect(restLine({ rows, more: 2, hidden: 2 })).toBe("+2 more, with private names");
  expect(restLine({ rows: [], more: 3, hidden: 3 })).toBe("3 here, with private names");
});
