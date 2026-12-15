// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { MoldTalk } from "../src/ui/MoldTalk";
import type { Session, Tool } from "../src/core/session";
import { list, table, type ViewSpec } from "../src/core/views";

it("does not keep an unaccepted Moldable table hunk after its preview changes to a list", async () => {
  const original: Tool = { id: "test-planner", title: "Fictional planner", source: "", enabled: true };
  let current = original;
  const saveTool = vi.fn(async (next: Tool) => { current = next; return next; });
  const fakeSession: Pick<Session, "listTools" | "saveTool"> = { listTools: () => [current], saveTool };
  const session = fakeSession as Session;
  const spy = vi.spyOn(globalThis, "fetch");
  const root = document.createElement("div");
  document.body.append(root);
  const fakeTable = table([
    { title: "Braid", status: "open", due: "2032-01-01" },
    { title: "Dune", status: "done", due: "2032-01-02" },
  ]);
  const fakeList = list(["Braid", "Dune"]);
  const show = (spec: ViewSpec) => act(() => render(h(MoldTalk, { tool: current, session, spec }), root));
  const need = <T,>(value: T | null, label: string): T => { if (!value) throw new Error(`missing ${label}`); return value; };
  const query = (selector: string) => root.querySelector<HTMLButtonElement>(selector);
  const status = () => root.querySelector("output.sf-talk-status")?.textContent;
  const propose = (request: string) => {
    const input = need(root.querySelector<HTMLInputElement>("input"), "proposal input");
    act(() => { input.value = request; input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => need(query('button[type="submit"]'), "Propose").click());
  };
  try {
    show(fakeTable);
    propose("put the due date first");
    expect([...root.querySelectorAll(".sf-hunk-diff caption")].map((e) => e.textContent)).toEqual(["Before", "After"]);
    expect(saveTool).not.toHaveBeenCalled();
    await act(async () => { need(query('button[aria-label^="Accept: Put"]'), "compatible Accept").click(); });
    expect(saveTool).toHaveBeenCalledTimes(1);
    expect(current.changes).toMatchObject([{ mold: { op: "move", column: "due", to: "first" } }]);
    expect(status()).toContain("Accepted:");
    const alreadyKept = current.changes;

    const hide = () => need(query('button[aria-label^="Accept: Hide"]'), "Hide Accept");
    const limit = () => need(query('button[aria-label^="Accept: Show"]'), "Limit Accept");
    const hunk = (button: HTMLButtonElement) => need(button.closest(".sf-hunk"), "proposal");
    const visibleDiff = (button: HTMLButtonElement) => hunk(button).querySelector(".sf-hunk-diff");

    propose("hide the status column and show only the first 1");
    expect(hide().disabled).toBe(false);
    expect(visibleDiff(hide())).not.toBeNull();
    show(fakeList);
    expect(visibleDiff(hide())).toBeNull();
    expect(hunk(hide()).textContent).toContain("This change does not fit the current preview.");
    expect(hide().disabled).toBe(true);
    // Even an event delivered directly to the disabled button cannot run the writer.
    await act(async () => { hide().dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(saveTool).toHaveBeenCalledTimes(1);
    expect(current.changes).toBe(alreadyKept);
    expect(status()).not.toContain("Accepted:");

    expect(limit().disabled).toBe(false);
    expect(visibleDiff(limit())).not.toBeNull();
    await act(async () => { limit().click(); });
    expect(saveTool).toHaveBeenCalledTimes(2);
    expect(current.changes?.map((c) => c.mold.op)).toEqual(["move", "limit"]);

    show(fakeTable);
    expect(hide().disabled).toBe(false);
    expect(visibleDiff(hide())).not.toBeNull();
    await act(async () => { hide().click(); });
    expect(saveTool).toHaveBeenCalledTimes(3);
    expect(current.changes?.map((c) => c.mold.op)).toEqual(["move", "limit", "hide"]);
    expect(status()).toContain('Accepted: Hide the "status" column');

    propose("rename title to heading");
    show(fakeList);
    const reject = need(query('button[aria-label^="Reject: Rename"]'), "Rename Reject");
    expect(reject.disabled).toBe(false);
    act(() => reject.click());
    expect(root.querySelector(".sf-hunk")).toBeNull();
    expect(status()).toContain("Nothing changed.");
    expect(saveTool).toHaveBeenCalledTimes(3);
    expect(spy).not.toHaveBeenCalled();
  } finally {
    act(() => render(null, root));
    root.remove();
    spy.mockRestore();
  }
});
