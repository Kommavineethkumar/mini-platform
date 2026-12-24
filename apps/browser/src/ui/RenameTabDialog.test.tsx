import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));

const { RenameTabDialog } = await import("./RenameTabDialog");

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const input = () => must(root.ownerDocument.querySelector("input"), "input");
const button = (label: string) => [...root.ownerDocument.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const type = async (value: string) => { await act(async () => { const el = input(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = (name: string) => input().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));

type Props = Partial<Parameters<typeof RenameTabDialog>[0]>;
const open = async (props: Props = {}) => {
  const onSave = props.onSave ?? vi.fn(async () => null);
  const onReset = props.onReset ?? vi.fn(async () => null);
  const onClose = props.onClose ?? vi.fn();
  await act(async () => { render(h(RenameTabDialog, { current: "Quarterly report", hasName: false, ...props, onSave, onReset, onClose }), root); });
  return { onSave, onReset, onClose };
};

it("opens with the current title filled in and selected", async () => {
  await open({ current: "Quarterly report" });
  expect(root.ownerDocument.body.textContent).toContain("Rename tab");
  expect(root.ownerDocument.body.textContent).toContain("Only you see this name.");
  expect(input().value).toBe("Quarterly report");
  expect(input().selectionStart).toBe(0);
  expect(input().selectionEnd).toBe("Quarterly report".length);
});

it("sends the cleaned name and closes", async () => {
  const { onSave, onClose } = await open();
  await type("  Trip   plans\u200b ");
  await act(async () => { button("Save")?.click(); });
  expect(onSave).toHaveBeenCalledExactlyOnceWith("Trip plans");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("sends a name cut to the longest the Browser keeps", async () => {
  const { onSave } = await open();
  await type("x".repeat(90));
  await act(async () => { button("Save")?.click(); });
  expect(onSave).toHaveBeenCalledExactlyOnceWith("x".repeat(60));
});

it.each([
  [false, "Give the tab a name."],
  [true, "Give the tab a name, or use Reset name."],
])("refuses a blank name in plain words and sends nothing (hasName %s)", async (hasName, sentence) => {
  const { onSave, onReset, onClose } = await open({ hasName });
  await type("   \u200b ");
  await act(async () => { button("Save")?.click(); });
  expect(root.ownerDocument.body.textContent).toContain(sentence);
  expect(onSave).not.toHaveBeenCalled();
  expect(onReset).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("closes without sending when nothing changed", async () => {
  const { onSave, onClose } = await open({ current: "Quarterly report" });
  await act(async () => { button("Save")?.click(); });
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("offers Reset name only for a tab that has a name, and sends the reset", async () => {
  await open({ hasName: false });
  expect(button("Reset name")).toBeUndefined();
  render(null, root);
  const { onReset, onSave, onClose } = await open({ hasName: true });
  await act(async () => { must(button("Reset name"), "Reset name").click(); });
  expect(onReset).toHaveBeenCalledTimes(1);
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("keeps the dialog open and shows the sentence a failed save gives back", async () => {
  const onSave = vi.fn(async () => "Private tabs can't be renamed.");
  const { onClose } = await open({ onSave });
  await type("Trip plans");
  await act(async () => { button("Save")?.click(); });
  expect(root.ownerDocument.body.textContent).toContain("Private tabs can't be renamed.");
  expect(onClose).not.toHaveBeenCalled();
  expect(button("Save")?.disabled).toBe(false);
  // The sentence goes away once the person edits the name again.
  await type("Trip plans 2");
  expect(root.ownerDocument.body.textContent).not.toContain("Private tabs can't be renamed.");
});

it.each(["input", "save", "focus left and returned to body"] as const)(
  "only restores the control still responsible for the failed rename (%s)",
  async (surface) => {
    const doc = root.ownerDocument;
    const focused = vi.spyOn(doc, "hasFocus").mockReturnValue(true);
    const tabindex = doc.body.getAttribute("tabindex");
    doc.body.tabIndex = -1;
    let answer = (_value: string | null) => {};
    const onSave = vi.fn(() => new Promise<string | null>((resolve) => { answer = resolve; }));
    const outside = doc.body.appendChild(doc.createElement("button"));
    try {
      await open({ onSave });
      await type("Trip plans");
      const control = surface === "save" ? must(button("Save")) : input();
      control.focus();
      await act(() => { if (surface === "save") control.click(); else key("Enter"); });
      expect(onSave).toHaveBeenCalledExactlyOnceWith("Trip plans");
      expect(input().disabled).toBe(true);
      // Happy DOM does not move focus off a disabled control automatically as Chromium does.
      doc.body.focus();
      if (surface === "focus left and returned to body") { outside.focus(); doc.body.focus(); }
      expect(doc.activeElement).toBe(doc.body);
      await act(async () => { answer("Could not save the name."); });
      expect(doc.body.textContent).toContain("Could not save the name.");
      expect(input().value).toBe("Trip plans");
      expect(doc.activeElement).toBe(surface === "focus left and returned to body" ? doc.body : control);
    } finally {
      outside.remove();
      if (tabindex === null) doc.body.removeAttribute("tabindex");
      else doc.body.setAttribute("tabindex", tabindex);
      focused.mockRestore();
    }
  },
);

it("keeps the dialog open and shows the sentence a failed reset gives back", async () => {
  const onReset = vi.fn(async () => "That tab is gone.");
  const { onClose } = await open({ hasName: true, onReset });
  await act(async () => { button("Reset name")?.click(); });
  expect(root.ownerDocument.body.textContent).toContain("That tab is gone.");
  expect(onClose).not.toHaveBeenCalled();
});

it("does not submit during an IME composition", async () => {
  const { onSave, onClose } = await open();
  await act(async () => {
    input().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input().value = "り";
    input().dispatchEvent(new Event("input", { bubbles: true }));
    key("Enter");
    button("Save")?.click();
    key("Escape");
  });
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => {
    input().value = "旅行";
    input().dispatchEvent(new Event("input", { bubbles: true }));
    input().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    key("Enter");
  });
  expect(onSave).toHaveBeenCalledExactlyOnceWith("旅行");
});

it("cannot send twice while a save is pending, and a late answer after closing does nothing", async () => {
  let answer!: (v: string | null) => void;
  const onSave = vi.fn(() => new Promise<string | null>((ok) => { answer = ok; }));
  const { onClose } = await open({ onSave });
  await type("Trip plans");
  await act(async () => { button("Save")?.click(); key("Enter"); button("Save")?.click(); });
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(button("Save")?.disabled).toBe(true);
  expect(button("Cancel")?.disabled).toBe(true);
  await act(async () => { answer(null); });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("closes on Escape and on Cancel without sending anything", async () => {
  const { onSave, onReset, onClose } = await open({ hasName: true });
  await act(async () => { button("Cancel")?.click(); });
  expect(onClose).toHaveBeenCalledTimes(1);
  render(null, root);
  const second = await open({ hasName: true });
  await act(async () => { key("Escape"); });
  expect(second.onClose).toHaveBeenCalledTimes(1);
  expect(onSave).not.toHaveBeenCalled();
  expect(onReset).not.toHaveBeenCalled();
  expect(second.onSave).not.toHaveBeenCalled();
  expect(second.onReset).not.toHaveBeenCalled();
});

it("offers short names from the title as chips; one tap fills the field and Save sends it", async () => {
  const { onSave } = await open({ current: "Quarterly report – Google Docs" });
  const chip = must(button("Google Docs"), "chip");
  expect(chip.getAttribute("type")).toBe("button");
  expect(chip.getAttribute("aria-pressed")).toBe("false");
  await act(async () => { chip.click(); });
  expect(input().value).toBe("Google Docs");
  expect(must(button("Google Docs")).getAttribute("aria-pressed")).toBe("true");
  await act(async () => { button("Save")?.click(); });
  expect(onSave).toHaveBeenCalledExactlyOnceWith("Google Docs");
});

it("shows no suggestions for a short title", async () => {
  await open({ current: "Weather" });
  expect(root.ownerDocument.body.textContent).not.toContain("Suggestions from the title");
});

it("counts the characters of the name and says plainly when a long one will be cut", async () => {
  await open({ current: "Trip" });
  // A short name shows no count: it is a number nobody asked for yet.
  expect(root.ownerDocument.body.textContent).not.toContain("/ 60");
  await type("x".repeat(50));
  expect(root.ownerDocument.body.textContent).toContain("50 / 60");
  expect(root.ownerDocument.body.textContent).not.toContain("Only the first 60 characters are kept.");
  await type("x".repeat(70));
  expect(root.ownerDocument.body.textContent).toContain("60 / 60");
  expect(root.ownerDocument.body.textContent).toContain("Only the first 60 characters are kept.");
});
