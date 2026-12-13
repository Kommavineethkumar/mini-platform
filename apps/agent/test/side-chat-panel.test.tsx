// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SideAnswer } from "../src/core/side-chat";
import { SideChat } from "../src/ui/SideChat";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const type = async (text: string) => {
  const box = (root.querySelector("textarea") as HTMLTextAreaElement);
  await act(() => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { (root.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
};

describe("the side chat panel", () => {
  it("shows the question and its answer as it arrives, and clears the box", async () => {
    const asked: string[] = [];
    let finish!: (a: SideAnswer) => void;
    const c = { askAside: (q: string, o?: { onText?: (t: string) => void }) => { asked.push(q); o?.onText?.("In car"); return new Promise<SideAnswer>((r) => { finish = r; }); } };
    await act(() => { render(<SideChat c={c} onClose={() => {}} />, root); });
    expect([...root.querySelectorAll("button")].find((b) => b.textContent === "Ask")?.disabled).toBe(true);
    await type("Which file?");
    expect(asked).toEqual(["Which file?"]);
    expect((root.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
    expect((root.querySelector(".ag-aside-q") as HTMLElement).textContent).toBe("Which file?");
    expect((root.querySelector(".ag-aside-a") as HTMLElement).textContent).toContain("In car");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Stop")).toBe(true);
    await act(async () => { finish({ ok: true, text: "In cart.ts" }); });
    expect((root.querySelector(".ag-aside-a") as HTMLElement).textContent).toContain("In cart.ts");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Stop")).toBe(false);
  });

  it("claims one exact side question before repaint and keeps a newly typed follow-up unsent", async () => {
    let finish!: (answer: SideAnswer) => void;
    const pending = new Promise<SideAnswer>(resolve => { finish = resolve; });
    const askAside = vi.fn((_q: string) => pending);
    await act(() => { render(<SideChat c={{ askAside }} onClose={() => {}} />, root); });
    const box = root.querySelector("textarea")!;
    const submit = () => box.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const input = (value: string) => {
      box.value = value;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => input("Earlier question"));
    await act(async () => {
      input("Which task needs review?");
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      submit();
      submit();
    });
    expect(askAside.mock.calls.map(([q]) => q)).toEqual(["Which task needs review?"]);
    await act(async () => {
      input("What should I check next?");
      submit();
      finish({ ok: true, text: "Review the plan." });
      await pending;
    });
    expect(askAside).toHaveBeenCalledTimes(1);
    expect(box.value).toBe("What should I check next?");
    await act(async () => { submit(); });
    expect(askAside.mock.calls.map(([q]) => q)).toEqual(["Which task needs review?", "What should I check next?"]);
    expect([...root.querySelectorAll(".ag-aside-q")].map(q => q.textContent)).toEqual(["Which task needs review?", "What should I check next?"]);
  });

  it("does not send partly composed side question text", async () => {
    const askAside = vi.fn(async (_q: string): Promise<SideAnswer> => ({ ok: true, text: "Fixture answer" }));
    await act(() => { render(<SideChat c={{ askAside }} onClose={() => {}} />, root); });
    const box = root.querySelector("textarea")!;
    const input = (value: string) => {
      box.value = value;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => input("Earlier question"));
    await act(async () => {
      const ask = root.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      input("どこ");
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
      ask.click();
    });
    expect(askAside).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    await act(async () => {
      box.value = "どこを確認すればいいですか";
      box.dispatchEvent(new Event("compositionend", { bubbles: true }));
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(askAside.mock.calls.map(([q]) => q)).toEqual(["どこを確認すればいいですか"]);
  });

  it("says why when the model does not answer", async () => {
    const c = { askAside: async (): Promise<SideAnswer> => ({ ok: false, error: "No key" }) };
    await act(() => { render(<SideChat c={c} onClose={() => {}} />, root); });
    await type("q");
    expect((root.querySelector('[role="alert"]') as HTMLElement).textContent).toBe("No key");
  });

  it("stops a question in flight when it closes, and closes on Escape", async () => {
    let signal: AbortSignal | undefined;
    let closed = 0;
    const c = { askAside: (_q: string, o?: { signal?: AbortSignal }) => { signal = o?.signal; return new Promise<SideAnswer>(() => {}); } };
    await act(() => { render(<SideChat c={c} onClose={() => { closed++; }} />, root); });
    await type("q");
    await act(() => { (root.querySelector('[role="dialog"]') as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(closed).toBe(1);
    await act(() => { render(null, root); });
    expect((signal as AbortSignal | undefined)?.aborted).toBe(true);
  });
});
