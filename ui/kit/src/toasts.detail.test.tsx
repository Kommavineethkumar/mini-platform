// @vitest-environment happy-dom
// A toast's `detail` (the shell's request cells under Tide, command.html#tide): drawn in its own `.td` slot under the
// text, after it and before the actions, outside the text's line clamp. A toast without one draws no slot.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ToastStack, type StackToast } from "./toasts";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

let root: HTMLElement;
const realRO = globalThis.ResizeObserver;
beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  globalThis.ResizeObserver = realRO;
});

describe("a toast's detail", () => {
  it("sits in its own slot after the text and before the actions", () => {
    const items: StackToast[] = [
      { id: 1, text: "Copied" },
      { id: "req:1", text: "Edit the note", sub: "Agent · Action", kind: "needs", detail: <span class="cells">Edit 3 lines → Notes</span>,
        actions: [{ label: "Approve", kind: "primary", run: () => {} }] },
    ];
    act(() => { render(<ToastStack items={items} onDismiss={() => {}} />, root); });
    const [first, second] = [...root.querySelectorAll<HTMLElement>(".mini-toast")];
    const req = must(first, "the request toast");
    const plain = must(second, "the plain toast");
    const kids = [...req.children].map((c) => c.className.split(" ")[0]);
    expect(kids.indexOf("td")).toBe(kids.indexOf("tt") + 1);
    expect(kids.indexOf("td")).toBeLessThan(kids.indexOf("ta"));
    expect(req.querySelector(".tt .cells")).toBeNull();
    expect(req.querySelector(".td .cells")?.textContent).toBe("Edit 3 lines → Notes");
    expect(plain.querySelector(".td")).toBeNull();
  });
});

describe("a toast's disabled action", () => {
  it("is drawn disabled and does not run, while the actions beside it still do", () => {
    let approved = 0;
    let denied = 0;
    const draw = (disabled: boolean) => act(() => {
      render(<ToastStack items={[{ id: "req:1", text: "Edit the note", kind: "needs",
        actions: [{ label: "Deny", run: () => { denied++; } }, { label: "Approve", kind: "primary", disabled, run: () => { approved++; } }] }]} onDismiss={() => {}} />, root);
    });
    const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>(".ta button")].find((b) => b.textContent === label), label);
    draw(true);
    expect(button("Approve").disabled).toBe(true);
    expect(button("Deny").disabled).toBe(false);
    act(() => { button("Approve").click(); });
    expect(approved).toBe(0);
    draw(false);
    expect(button("Approve").disabled).toBe(false);
    act(() => { button("Approve").click(); });
    expect(approved).toBe(1);
    expect(denied).toBe(0);
  });
});
