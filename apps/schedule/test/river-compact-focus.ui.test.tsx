// @vitest-environment happy-dom
import type { ComponentChildren } from "preact";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { River, type RiverProps } from "../src/RiverView";

vi.mock("@mini/sdk", () => ({ MiniApiError: class extends Error {} }));
vi.mock("@mini/kit", () => ({
  Icon: () => null,
  Button: ({ children, onClick, expanded }: { children: ComponentChildren; onClick: () => void; expanded?: boolean }) =>
    <button type="button" aria-expanded={expanded} onClick={onClick}>{children}</button>,
  Segmented: () => { throw new Error("This fixture does not register a direction chooser"); },
}));

const at = (hour: number, minute = 0) => new Date(2024, 1, 5, hour, minute).getTime();
const unexpected = () => { throw new Error("Unexpected Schedule action"); };
let root: HTMLDivElement;
let outside: HTMLButtonElement;
let width: number;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Outside River";
  width = 1024;
  vi.spyOn(window, "innerWidth", "get").mockImplementation(() => width);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  outside.remove();
  vi.restoreAllMocks();
});
const resize = (w: number) => act(() => { width = w; window.dispatchEvent(new Event("resize")); });
const need = <T extends Element>(el: T | null): T => {
  if (el === null) throw new Error("Missing River fixture control");
  return el;
};
const find = (selector: string) => root.querySelector<HTMLButtonElement>(selector);
const expand = () => find(".river-compact > button");
const plan = () => find(".river-plan-here");
const task = () => find(".river-task-pick");
const noPlan = vi.fn(unexpected);

const props: RiverProps = {
  day: at(0), hour12: false, tasksNote: null, cannotPlan: null, onlyMe: true, planned: null, now: at(11, 45),
  entries: [{
    id: "noon", eventId: "noon", day: "2024-02-05", repeating: false, private: false, readOnly: false,
    value: {
      title: "Noon meeting", kind: "meeting", start: at(12), end: at(13),
      host: { id: "fixture", name: "Fixture" }, attendees: [],
    },
  }],
  tasks: [{
    id: "one", title: "Write fixture notes", due: "2024-02-05", when: "due", at: 14 * 60,
    open: { app: "fixture", view: "fixture" },
  }],
  onPlan: noPlan, onOpen: unexpected, onOpenTask: unexpected, onUndo: unexpected, onDismissPlanned: unexpected,
};

it.each(["Plan here", "task list", "meeting", "outside", "background", "expanded"] as const)(
  "keeps owned keyboard focus as River narrows: %s",
  async (owner) => {
    noPlan.mockClear();
    if (owner === "expanded") width = 400;
    await act(() => render(<River {...props} />, root));
    if (owner === "expanded") {
      const show = need(expand());
      await act(() => show.click());
      await resize(1024);
    }
    const pick = need(task());
    await act(() => pick.click());
    const here = need(plan());
    const old = owner === "task list" ? pick : owner === "meeting" ? need(find(".river-stone")) : here;
    old.focus();
    expect(document.activeElement).toBe(old);
    if (owner === "outside") outside.focus();
    if (owner === "background") vi.mocked(document.hasFocus).mockReturnValue(false);

    await resize(400);

    if (owner === "expanded") {
      expect(here.isConnected).toBe(true);
      expect(document.activeElement).toBe(here);
      expect(pick.getAttribute("aria-pressed")).toBe("true");
    } else {
      expect(old.isConnected).toBe(false);
      expect(task()).toBeNull();
      expect(plan()).toBeNull();
      const show = need(expand());
      expect(show.textContent).toBe("Show the whole day");
      if (owner === "outside") expect(document.activeElement).toBe(outside);
      else if (owner === "background") expect(document.activeElement).not.toBe(show);
      else expect(document.activeElement === show).toBe(true);
      await act(() => show.click());
      expect(need(task()).getAttribute("aria-pressed")).toBe("true");
      expect(need(plan()).textContent).toContain("Write fixture notes");
    }
    expect(noPlan).not.toHaveBeenCalled();
  },
);
