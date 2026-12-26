// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { PrintDialog, type PrintDialogProps } from "../src/view/PrintDialog";
import { PRINT_WARN_PAGES } from "../src/view/print";

const onPrint = vi.fn(), onCancel = vi.fn(), onClose = vi.fn(), onSaveCopy = vi.fn(), onRetry = vi.fn();
const host = document.createElement("div");
document.body.append(host);
let props: PrintDialogProps;
const base: PrintDialogProps = { page: 4, pages: 10, state: { phase: "idle" }, onPrint, onCancel, onClose, onSaveCopy, onRetry };
async function show(p: Partial<PrintDialogProps> = {}) {
  props = { ...props, ...p };
  await act(async () => { render(<PrintDialog {...props} />, host); });
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const radios = () => [...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')];
const field = () => dialog().querySelector<HTMLInputElement>('input[aria-label="Page range"]')!;
const buttons = () => [...dialog().querySelectorAll<HTMLButtonElement>(".df button")];
const button = (name: string) => buttons().find((b) => b.textContent?.trim() === name);
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const printBtn = () => button("Print")!;
const type = (text: string) => act(async () => {
  const el = field();
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (k: string, el: Element = document.activeElement ?? dialog()) =>
  act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const click = (el: Element | undefined) => act(async () => { (el as HTMLElement).click(); });
const text = () => dialog().textContent ?? "";

beforeEach(async () => {
  for (const f of [onPrint, onCancel, onClose, onSaveCopy, onRetry]) f.mockClear();
  props = base;
  await show();
});
afterEach(() => { render(null, host); });

describe("PrintDialog: choosing", () => {
  it("is a dialog named Print with a radiogroup labelled Pages", () => {
    expect(dialog().getAttribute("aria-label")).toBe("Print");
    const group = dialog().querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute("aria-label")).toBe("Pages");
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(3);
  });

  it("has three radios sharing one name, All pages checked first", () => {
    const r = radios();
    expect(new Set(r.map((x) => x.name)).size).toBe(1);
    expect(r[0].name).not.toBe("");
    expect(r.map((x) => x.checked)).toEqual([true, false, false]);
    const labels = [...dialog().querySelectorAll("label.mini-radio")].map((l) => l.textContent);
    expect(labels[0]).toContain("All pages");
    expect(labels[1]).toContain("Current page");
    expect(labels[2]).toContain("Pages");
  });

  it("shows the subs: N pages, 1 page, Page n", async () => {
    expect(text()).toContain("10 pages");
    expect(text()).toContain("Page 4");
    await show({ pages: 1, page: 1 });
    expect(text()).toContain("1 page");
    expect(text()).not.toContain("1 pages");
  });

  it("has a range field with a label and a placeholder", () => {
    expect(field().placeholder).toBe("e.g. 1, 3-7");
  });

  it("uses the latest page range rather than all or stale pages before repaint", async () => {
    const change = (value: string) => {
      const input = field();
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => { change("3-5"); printBtn().click(); });
    expect(onPrint).toHaveBeenCalledExactlyOnceWith([3, 4, 5]);
    onPrint.mockClear();
    await act(() => { change("3-11"); printBtn().click(); });
    expect(onPrint).not.toHaveBeenCalled();
  });

  it("prints the choice the keyboard is on with Enter, once, and not a range without pages", async () => {
    await click(radios()[1]);
    await key("Enter", must(radios()[1]));
    expect(onPrint).toHaveBeenCalledExactlyOnceWith([4]);
    await click(radios()[2]);
    await key("Enter", must(radios()[2]));
    expect(onPrint).toHaveBeenCalledTimes(1);
  });
  it("ignores a retained field Enter when the page choice has already changed", async () => {
    await type("2-3");
    const current = radios()[1];
    if (!current) throw new Error("Current page control missing");
    await act(() => {
      current.click();
      field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(onPrint).not.toHaveBeenCalled();
    await click(printBtn());
    expect(onPrint).toHaveBeenCalledExactlyOnceWith([4]);
  });

  it("typing in the field selects Pages", async () => {
    await type("3");
    expect(radios().map((x) => x.checked)).toEqual([false, false, true]);
  });

  it("prints all pages from the start", async () => {
    await click(printBtn());
    expect(onPrint).toHaveBeenCalledWith([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("Current page gives [page]", async () => {
    await click(radios()[1]);
    expect(radios().map((x) => x.checked)).toEqual([false, true, false]);
    await click(printBtn());
    expect(onPrint).toHaveBeenCalledWith([4]);
  });

  it.each([["3-7", [3, 4, 5, 6, 7]], ["5", [5]], [" 2 – 4 ", [2, 3, 4]], ["9, 1, 3-5, 4", [1, 3, 4, 5, 9]]])("a valid range %j prints its pages", async (t, want) => {
    await type(t);
    expect(printBtn().disabled).toBe(false);
    expect(dialog().querySelector('[role="alert"]')).toBeNull();
    await click(printBtn());
    expect(onPrint).toHaveBeenCalledWith(want);
  });

  it.each(["7-3", "0-2", "3-11", "abc", "1, 12", "1,,3"])("an invalid range %j shows the error and disables Print", async (t) => {
    await type(t);
    expect(text()).toContain("Enter pages like 1, 3-7, from 1 to 10.");
    expect(printBtn().disabled).toBe(true);
    await click(printBtn());
    expect(onPrint).not.toHaveBeenCalled();
  });

  it("a blank range shows no error and disables Print", async () => {
    await type("3");
    await type("   ");
    expect(text()).not.toContain("Enter pages like");
    expect(printBtn().disabled).toBe(true);
  });

  it("an invalid range shows no error while another choice is picked", async () => {
    await type("abc");
    await click(radios()[0]);
    expect(text()).not.toContain("Enter pages like");
    expect(printBtn().disabled).toBe(false);
  });

  it("leaves composition Enter alone and prints only on a separate deliberate keypress", async () => {
    await type("2-3");
    const input = field();
    input.focus();
    const enter = async (init: KeyboardEventInit, fallback = false) => {
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
      if (fallback) Object.defineProperty(event, "keyCode", { value: 229 });
      await act(async () => { input.dispatchEvent(event); });
      return event;
    };
    expect((await enter({ isComposing: true })).defaultPrevented).toBe(false);
    expect(onPrint).not.toHaveBeenCalled();
    expect((await enter({}, true)).defaultPrevented).toBe(false);
    expect(onPrint).not.toHaveBeenCalled();
    expect((await enter({ repeat: true })).defaultPrevented).toBe(true);
    expect(onPrint).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("2-3");
    await enter({});
    expect(onPrint).toHaveBeenCalledExactlyOnceWith([2, 3]);
  });

  it.each(["fresh Escape", "Cancel button"] as const)("leaves unflagged Escape to the composing Print page range: %s", async exit => {
    await type("2-3");
    const input = field(), original = dialog();
    input.focus();
    await act(() => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    const escapeEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { input.dispatchEvent(escapeEvent); });
    expect(onClose).not.toHaveBeenCalled();
    expect(escapeEvent.defaultPrevented).toBe(false);
    expect(dialog()).toBe(original);
    expect(document.activeElement).toBe(input);
    expect(onPrint).not.toHaveBeenCalled();

    if (exit === "fresh Escape") {
      await act(() => {
        input.value = "4-5";
        input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      expect(input.value).toBe("4-5");
      await key("Escape", input);
    } else await click(button("Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(onPrint).not.toHaveBeenCalled();
  });

  it("does not print an interim numeric IME candidate on a footer click", async () => {
    await type("2");
    const input = field();
    const print = printBtn();
    input.focus();
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "5";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      print.click(); // the visible button may still have been enabled before repaint
    });
    expect(onPrint).not.toHaveBeenCalled();
    expect(printBtn().disabled).toBe(true);
    await act(() => {
      input.value = "8";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    expect(printBtn().disabled).toBe(false);
    await click(printBtn());
    expect(onPrint).toHaveBeenCalledExactlyOnceWith([8]);
  });

  it("does not use an inactive page range field to print another selection", async () => {
    field().focus();
    await key("Enter", field());
    expect(onPrint).not.toHaveBeenCalled();
    await type("2-3");
    await click(radios()[1]);
    field().focus();
    await key("Enter", field());
    expect(onPrint).not.toHaveBeenCalled();
    expect(field().value).toBe("2-3");
    await click(printBtn());
    expect(onPrint).toHaveBeenCalledExactlyOnceWith([4]);
    onPrint.mockClear();
    await click(radios()[2]);
    await key("Enter", field());
    expect(onPrint).toHaveBeenCalledExactlyOnceWith([2, 3]);
  });

  it("Enter in the field prints when valid and not when invalid", async () => {
    await type("2-3");
    await key("Enter", field());
    expect(onPrint).toHaveBeenCalledTimes(1);
    expect(onPrint).toHaveBeenCalledWith([2, 3]);
    onPrint.mockClear();
    await type("9-1");
    await key("Enter", field());
    expect(onPrint).not.toHaveBeenCalled();
  });

  it("Cancel and Escape and the close button call onClose, not onCancel", async () => {
    await click(button("Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    await key("Escape");
    expect(onClose).toHaveBeenCalledTimes(2);
    await click(dialog().querySelector('button[aria-label="Close"]')!);
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("does not print from a canceled dialog when its old controls fire before repaint", async () => {
    await type("2-3");
    const stalePrint = printBtn();
    const staleRange = field();
    const cancel = button("Cancel");
    if (!cancel) throw new Error("Missing Print cancel button");
    await act(() => {
      cancel.click();
      stalePrint.click();
      staleRange.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPrint).not.toHaveBeenCalled();
    await act(() => render(null, host));
    await show();
    await type("5-6");
    await click(printBtn());
    expect(onPrint).toHaveBeenCalledExactlyOnceWith([5, 6]);
  });

  it("warns above PRINT_WARN_PAGES pages, not at it, for all pages and for a long range", async () => {
    const warn = "Printing 101 pages can take a while and use a lot of memory.";
    await show({ pages: PRINT_WARN_PAGES });
    expect(text()).not.toContain("can take a while");
    await show({ pages: PRINT_WARN_PAGES + 1 });
    expect(text()).toContain(warn);
    expect(dialog().querySelector(".print-warn svg, .print-warn .icon, .print-warn [data-icon]")).not.toBeNull();
    await click(printBtn());
    expect(onPrint).toHaveBeenCalledTimes(1);
    await show({ pages: 200 });
    await type("1-100");
    expect(text()).not.toContain("can take a while");
    const said = dialog().querySelector('[role="status"]'); // there already, so what comes into it is said
    await type("1-101");
    expect(text()).toContain("Printing 101 pages can take a while");
    expect(said?.textContent).toBe(warn);
    await click(radios()[1]);
    expect(text()).not.toContain("can take a while");
  });
});

describe("PrintDialog: preparing", () => {
  const preparing = (done: number, total = 10): Partial<PrintDialogProps> => ({ state: { phase: "preparing", done, total } });

  it("shows one status line: hidden constant text and a visible aria-hidden count", async () => {
    await show(preparing(2));
    const status = dialog().querySelector('[role="status"]')!;
    expect(status.querySelector(".sr")!.textContent).toBe("Preparing pages to print");
    const visible = status.querySelector('[aria-hidden="true"]')!;
    expect(visible.textContent).toBe("Preparing page 3 of 10");
    expect(dialog().querySelector('[role="radiogroup"]')).toBeNull();
  });

  it("caps the page number at the total", async () => {
    await show(preparing(10));
    expect(dialog().querySelector('[role="status"] [aria-hidden="true"]')!.textContent).toBe("Preparing page 10 of 10");
  });

  it("the hidden text does not change as pages go by", async () => {
    await show(preparing(0));
    const before = dialog().querySelector('[role="status"] .sr')!.textContent;
    await show(preparing(7));
    expect(dialog().querySelector('[role="status"] .sr')!.textContent).toBe(before);
  });

  it("keeps focus inside the dialog when Print is pressed and the body is replaced", async () => {
    await act(async () => { printBtn().focus(); });
    expect(document.activeElement).toBe(printBtn());
    await show(preparing(0));
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(dialog());
  });

  it.each(["unavailable", "failed"] as const)("keeps focus inside the dialog when preparing ends as %s", async (phase) => {
    await show(preparing(0));
    await act(async () => { button("Cancel")!.focus(); });
    expect(document.activeElement).toBe(button("Cancel"));
    await show({ state: { phase } });
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(dialog());
  });

  it.each(["unavailable", "failed"] as const)("keeps a newer outside control focused when preparing ends as %s", async phase => {
    await show(preparing(0));
    const newer = document.body.appendChild(document.createElement("input"));
    try {
      newer.focus();
      expect(document.activeElement).toBe(newer);
      await show({ state: { phase } });
      expect(document.activeElement).toBe(newer);
      expect(onPrint).not.toHaveBeenCalled();
      expect(onCancel).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    } finally { newer.remove(); }
  });

  it.each(["unavailable", "failed"] as const)("does not recover focus from BODY when the retiring control had lost focus before %s", async phase => {
    await show(preparing(0));
    const cancel = must(button("Cancel"));
    cancel.focus();
    expect(document.activeElement).toBe(cancel);
    cancel.blur();
    expect(document.activeElement).toBe(document.body);
    await show({ state: { phase } });
    expect(cancel.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.body);
    expect(onPrint).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("has only Cancel in the footer", async () => {
    await show(preparing(0));
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(["Cancel"]);
  });

  it("Cancel, Escape, the close button and the scrim all call onCancel", async () => {
    await show(preparing(0));
    await click(button("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await key("Escape");
    expect(onCancel).toHaveBeenCalledTimes(2);
    await click(dialog().querySelector('button[aria-label="Close"]')!);
    expect(onCancel).toHaveBeenCalledTimes(3);
    await click(document.querySelector(".mini-scrim, .scrim")!);
    expect(onCancel).toHaveBeenCalledTimes(4);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("PrintDialog: not available and failed", () => {
  it("unavailable shows the message as an alert; Save a copy calls onSaveCopy; Close calls onClose", async () => {
    await show({ state: { phase: "unavailable" } });
    const alert = dialog().querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe("Printing isn't available here. Save a copy and print it from another app.");
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(["Close", "Save a copy"]);
    await click(button("Save a copy"));
    expect(onSaveCopy).toHaveBeenCalledTimes(1);
    await click(button("Close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("cannot save a copy from the old print fallback after Close", async () => {
    await show({ state: { phase: "unavailable" } });
    const staleSave = must(button("Save a copy"), "the Save a copy button");
    await act(() => {
      must(button("Close"), "the Close button").click();
      staleSave.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSaveCopy).not.toHaveBeenCalled();
    await act(() => render(null, host));
    await show({ state: { phase: "unavailable" } });
    await act(() => {
      const save = must(button("Save a copy"), "the Save a copy button");
      save.click();
      save.click();
    });
    expect(onSaveCopy).toHaveBeenCalledTimes(1);
  });

  it("ignores Try again after closing the failed print dialog and accepts only one retry from a fresh dialog", async () => {
    await show({ state: { phase: "failed" } });
    const staleRetry = must(button("Try again"), "retry");
    await act(() => {
      must(button("Close"), "close").click();
      staleRetry.click();
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(onRetry).not.toHaveBeenCalled();

    await act(() => render(null, host));
    await show({ state: { phase: "failed" } });
    await act(() => {
      const retry = must(button("Try again"), "fresh retry");
      retry.click();
      retry.click();
    });
    expect(onRetry).toHaveBeenCalledOnce();

    await show({ state: { phase: "idle" } });
    await show({ state: { phase: "failed" } });
    await click(button("Try again"));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("failed shows its message as an alert and Try again returns to choosing with the choice kept", async () => {
    await type("2-5");
    await show({ state: { phase: "failed" } });
    expect(dialog().querySelector('[role="alert"]')!.textContent).toBe("Could not prepare the pages for printing.");
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(["Close", "Try again"]);
    expect(dialog().querySelector('[role="radiogroup"]')).toBeNull();
    await click(button("Try again"));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await show({ state: { phase: "idle" } });
    expect(radios().map((x) => x.checked)).toEqual([false, false, true]);
    expect(field().value).toBe("2-5");
  });
});
