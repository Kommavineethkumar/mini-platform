// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { River, type RiverProps } from "../src/RiverView";

vi.mock("@mini/sdk", () => ({ MiniApiError: class extends Error {} }));
vi.mock("@mini/kit", () => ({
  Icon: () => null,
  Button: () => { throw new Error("Unexpected Kit Button in wide River fixture"); },
  Segmented: () => { throw new Error("Unexpected layout control in fixture"); },
}));

const at = (hour: number, minute = 0) => new Date(2024, 1, 5, hour, minute).getTime();
let root: HTMLDivElement;
const unexpected = () => { throw new Error("Unexpected Schedule action"); };
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(1024);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});

it.each(["list", "flag", "outside", "viable pool", "unfocused document", "flag removed", "explicit plan"] as const)(
  "recovers owned Plan here focus when the time slot expires (%s)",
  async (owner) => {
    const onPlan = vi.fn(owner === "explicit plan" ? () => {} : unexpected);
    const props: RiverProps = {
      day: at(0), hour12: false, tasksNote: null, cannotPlan: null, onlyMe: true, planned: null, now: at(11, 45),
      entries: [{
        id: "noon", eventId: "noon", day: "2024-02-05", repeating: false, private: false, readOnly: false,
        value: {
          title: "Noon meeting", kind: "meeting", start: at(12), end: at(13),
          host: { id: "test", name: "Fixture" }, attendees: [],
        },
      }],
      tasks: [{
        id: "one", title: "Write notes", due: "2024-02-05", when: "due", at: 14 * 60,
        open: { app: "fixture", view: "fixture" },
      }],
      onPlan, onOpen: unexpected, onOpenTask: unexpected, onUndo: unexpected, onDismissPlanned: unexpected,
    };
    const draw = (now: number, tasks = props.tasks) => act(() => render(<River {...props} now={now} tasks={tasks} />, root));
    const need = <T extends Element>(el: T | null | undefined): T => {
      if (!el) throw new Error("Missing River test control");
      return el;
    };
    await draw(at(11, 45));
    const source = need(root.querySelector<HTMLButtonElement>((owner === "flag" || owner === "flag removed") ? ".river-flag" : ".river-task-pick"));
    source.focus();
    await act(() => source.click());
    const [retiring, viable] = [...root.querySelectorAll<HTMLButtonElement>(".river-plan-here")];
    const old = need(retiring);
    const later = need(viable);
    const pool = need(old.closest(".river-pool"));
    expect(pool.getAttribute("aria-label")).toContain("15 minutes free");
    old.focus();
    expect(document.activeElement).toBe(old);
    const outside = need(root.querySelector<HTMLButtonElement>(".river-stone"));
    const newer = owner === "outside" ? outside : owner === "viable pool" ? later : null;
    newer?.focus();
    if (owner === "unfocused document") vi.mocked(document.hasFocus).mockReturnValue(false);
    expect(document.activeElement).toBe(newer ?? old);

    if (owner === "explicit plan") {
      await act(() => old.click());
      expect(old.isConnected).toBe(false);
      expect(later.isConnected).toBe(false);
      expect(document.activeElement).toBe(source);
      expect(source.getAttribute("aria-pressed")).toBe("false");
      expect(onPlan).toHaveBeenCalledExactlyOnceWith(props.tasks[0], { from: 11 * 60 + 45, to: 12 * 60 });
      return;
    }
    const flagRemoved = owner === "flag removed";
    await draw(at(11, 46), flagRemoved ? props.tasks.map(t => ({ ...t, when: "soon" })) : props.tasks);
    const target = flagRemoved ? need(root.querySelector(".river-task-pick")) : source;
    expect(source.isConnected).toBe(!flagRemoved);

    expect(old.isConnected).toBe(false);
    expect(pool.isConnected).toBe(true);
    expect(pool.getAttribute("aria-label")).toContain("14 minutes free");
    expect(later.isConnected).toBe(true);
    expect(target.isConnected).toBe(true);
    expect(target.getAttribute("aria-pressed")).toBe("true");
    expect(onPlan).not.toHaveBeenCalled();
    if (owner === "unfocused document") expect(document.activeElement).not.toBe(source);
    else expect(document.activeElement === (newer ?? target)).toBe(true);
  },
);
