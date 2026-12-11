// @vitest-environment happy-dom
// ConfirmDialog's confirm button on the feedback ladder (developer/ui-guidelines.md, "Loading"): a busy dialog blocks a
// second confirm from the first frame without dimming, dims at 100 ms, and names the step at 3 s. Cancel dims at once,
// as before. The ladder itself is covered in ui/kit/src/pending.test.tsx; this is the dialog's wiring.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ConfirmDialog } from "../common/ui";

let root: HTMLElement;
let confirms = 0;
beforeEach(() => {
  vi.useFakeTimers();
  confirms = 0;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.useRealTimers();
});

type Extra = { busy?: boolean; disabled?: boolean; danger?: boolean; busyLabel?: string };
const show = (extra: Extra = {}) => act(() => {
  render(h(ConfirmDialog, { title: "Delete the list?", confirm: "Delete list", onConfirm: () => { confirms++; }, onClose: () => {}, ...extra }), root);
});
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>(".mini-dialog button.btn")];
const pick = (test: (b: HTMLButtonElement) => boolean) => {
  const found = buttons().find(test);
  if (!found) throw new Error("missing button");
  return found;
};
const cancel = () => pick((b) => b.textContent === "Cancel");
const confirm = () => pick((b) => b.textContent !== "Cancel");
const press = (b: HTMLButtonElement) => act(() => { b.click(); });

describe("ConfirmDialog while its action runs", () => {
  it("confirms once when idle, with the caller's kind", () => {
    show({ danger: true });
    expect(confirm().textContent).toBe("Delete list");
    expect(confirm().className).toBe("btn danger");
    expect(confirm().disabled).toBe(false);
    expect(confirm().hasAttribute("aria-busy")).toBe(false);
    expect(cancel().disabled).toBe(false);
    press(confirm());
    expect(confirms).toBe(1);
  });

  it("blocks a second confirm from the first frame, without dimming the button", () => {
    show();
    press(confirm());
    show({ busy: true });
    expect(confirm().disabled).toBe(false);
    expect(confirm().getAttribute("aria-busy")).toBe("true");
    expect(confirm().textContent).toBe("Delete list");
    press(confirm());
    expect(confirms).toBe(1);
    expect(cancel().disabled).toBe(true);
  });

  it("dims at 100 ms and says Working… at 3 s, then returns to the label", () => {
    show({ busy: true });
    wait(100);
    expect(confirm().disabled).toBe(true);
    expect(confirm().textContent).toBe("Delete list");
    wait(2899);
    expect(confirm().textContent).toBe("Delete list");
    wait(1);
    const visible = [...confirm().querySelectorAll<HTMLElement>("span")].filter((s) => s.style.gridArea && s.getAttribute("aria-hidden") !== "true");
    expect(visible.map((s) => s.textContent)).toEqual(["Working…"]);
    show({ busy: false });
    expect(confirm().textContent).toBe("Delete list");
    expect(confirm().disabled).toBe(false);
    press(confirm());
    expect(confirms).toBe(1);
  });

  it("names the step with busyLabel when the caller gives one", () => {
    show({ busy: true, busyLabel: "Deleting…" });
    wait(3000);
    expect(confirm().textContent).toContain("Deleting…");
    expect(confirm().textContent).not.toContain("Working…");
  });

  it("stays disabled when the caller disables it, busy or not", () => {
    show({ disabled: true });
    expect(confirm().disabled).toBe(true);
    press(confirm());
    show({ disabled: true, busy: true });
    expect(confirm().disabled).toBe(true);
    wait(5000);
    expect(confirm().disabled).toBe(true);
    expect(confirms).toBe(0);
  });
});
