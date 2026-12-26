// @vitest-environment happy-dom
// Settings › Appearance › Accessibility (labs.a11ypreview): a choice previews on the real shell with a bar that says what
// changed and when it puts itself back; Apply keeps it and offers one step back; Put back, Escape and leaving the page keep
// nothing; a colour-vision check alone cannot be applied.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { getTextSize, setTextSize } from "@mini/kit";
import { AccessibilityGroup } from "./AccessibilityPreview";
import { colorFilterPref, contrastPref, setAppearanceDepsForTests, targetsPref, transparencyPref } from "../../state/appearance";
import { a11yApplied, a11yPreview, resetA11yPreviewForTest } from "../../state/a11yPreviewStore";
import { toasts } from "../../state/store";

let host: HTMLElement;
const html = () => document.documentElement;
const tab = (group: string, label: string) => {
  const list = host.querySelector<HTMLElement>(`[role="radiogroup"][aria-label="${group}"]`);
  return [...(list?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find((b) => b.textContent === label)!;
};
const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label);
const bar = () => host.querySelector<HTMLElement>('[aria-label="Accessibility preview"]');
const click = (el: HTMLElement | undefined) => act(() => { el!.click(); });

beforeEach(() => {
  localStorage.clear();
  for (const a of ["data-contrast", "data-transparency", "data-targets", "data-filter", "data-vision", "data-motion"]) html().removeAttribute(a);
  html().style.removeProperty("--text-scale");
  transparencyPref.value = "system"; contrastPref.value = "system"; targetsPref.value = "default"; colorFilterPref.value = "none";
  toasts.value = [];
  setAppearanceDepsForTests({ save: vi.fn(async () => ({})), now: () => Date.now() });
  resetA11yPreviewForTest();
  host = document.createElement("div");
  document.body.appendChild(host);
  act(() => { render(h(AccessibilityGroup, {}), host); });
});
afterEach(() => {
  act(() => { render(null, host); });
  host.remove();
  resetA11yPreviewForTest();
});

it("shows every option that the shell can apply, plus the colour-vision check, and the sample", () => {
  for (const g of ["Text size", "Motion", "Reduce transparency", "Increase contrast", "Bigger targets", "Colour filter", "Check colour vision"]) {
    expect(host.querySelector(`[role="radiogroup"][aria-label="${g}"]`), g).not.toBeNull();
  }
  expect(host.querySelector(".a11y-sample [data-m=\"text\"]")).not.toBeNull();
  expect(bar()).toBeNull();
});

it("a choice previews on the real shell first, with a bar that says so", async () => {
  await click(tab("Text size", "Larger"));
  await click(tab("Increase contrast", "On"));
  expect(html().style.getPropertyValue("--text-scale")).toBe("1.3");
  expect(html().getAttribute("data-contrast")).toBe("more");
  expect(getTextSize()).toBe("default");
  expect(contrastPref.value).toBe("system");
  expect(bar()?.textContent).toMatch(/Previewing: Larger text and Increase contrast\./);
  expect(bar()?.textContent).toMatch(/Puts itself back in [01]:\d\d/);
  expect(tab("Text size", "Larger").getAttribute("aria-checked")).toBe("true");
  expect(host.textContent).toContain("Previewing on Mini, not kept yet.");
});

it("Apply keeps it, and Put back how it was undoes it in one step", async () => {
  await click(tab("Bigger targets", "On"));
  await click(button("Apply"));
  expect(targetsPref.value).toBe("large");
  expect(html().getAttribute("data-targets")).toBe("large");
  expect(bar()).toBeNull();
  expect(host.querySelector('[aria-label="Accessibility kept"]')?.textContent).toMatch(/Kept: Bigger targets\./);
  expect(tab("Bigger targets", "On").getAttribute("aria-checked")).toBe("true");
  await click(button("Put back how it was"));
  expect(targetsPref.value).toBe("default");
  expect(html().hasAttribute("data-targets")).toBe(false);
  expect(a11yApplied.value).toBeNull();
  expect(host.querySelector('[aria-label="Accessibility kept"]')).toBeNull();
});

it("an older Apply toast cannot put back the newer choice, whose own action works once", async () => {
  await click(tab("Text size", "Larger"));
  await click(button("Apply"));
  const older = toasts.value.at(-1);
  const undoOlder = older?.onAction;
  if (!undoOlder) throw new Error("Missing the text size toast's Put back action");
  expect(older?.text).toBe("Kept: Larger text.");
  expect(getTextSize()).toBe("larger");

  await click(tab("Bigger targets", "On"));
  await click(button("Apply"));
  const newer = toasts.value.at(-1);
  const undoNewer = newer?.onAction;
  if (!undoNewer) throw new Error("Missing the bigger targets toast's Put back action");
  expect(newer?.text).toBe("Kept: Bigger targets.");
  expect(toasts.value).toEqual(expect.arrayContaining([older, newer]));
  const latest = a11yApplied.value;
  expect(latest).not.toBeNull();

  await act(undoOlder);
  expect(getTextSize()).toBe("larger");
  expect(targetsPref.value).toBe("large");
  expect(a11yApplied.value).toBe(latest);
  expect(button("Put back how it was")).toBeDefined();

  await act(undoNewer);
  expect(getTextSize()).toBe("larger");
  expect(targetsPref.value).toBe("default");
  expect(html().hasAttribute("data-targets")).toBe(false);
  expect(a11yApplied.value).toBeNull();
  expect(button("Put back how it was")).toBeUndefined();

  const afterUndo = toasts.value;
  await act(undoNewer);
  expect(getTextSize()).toBe("larger");
  expect(targetsPref.value).toBe("default");
  expect(toasts.value).toBe(afterUndo);
});

it("Put back preserves a newer Look text size and says only that contrast was put back", async () => {
  await click(tab("Text size", "Larger"));
  await click(tab("Increase contrast", "On"));
  await click(button("Apply"));
  expect(getTextSize()).toBe("larger");
  expect(contrastPref.value).toBe("more");

  await act(() => { setTextSize("small"); }); // the Look panel's Text setter
  expect(html().style.getPropertyValue("--text-scale")).toBe("0.9");
  await click(button("Put back how it was"));

  expect(getTextSize()).toBe("small");
  expect(html().style.getPropertyValue("--text-scale")).toBe("0.9");
  expect(contrastPref.value).toBe("system");
  expect(html().hasAttribute("data-contrast")).toBe(false);
  expect(toasts.value.at(-1)?.text).toBe("Put back how it was: Contrast as your system.");
  expect(a11yApplied.value).toBeNull();
});

it("Put back keeps nothing", async () => {
  await click(tab("Colour filter", "Greyscale"));
  expect(html().getAttribute("data-filter")).toBe("greyscale");
  await click(button("Put back"));
  expect(html().hasAttribute("data-filter")).toBe(false);
  expect(colorFilterPref.value).toBe("none");
  expect(bar()).toBeNull();
});

it("Escape puts the preview back", async () => {
  await click(tab("Reduce transparency", "On"));
  const ev = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
  await act(() => { tab("Reduce transparency", "On").dispatchEvent(ev); });
  expect(a11yPreview.value).toBeNull();
  expect(html().hasAttribute("data-transparency")).toBe(false);
});

it("a colour-vision check alone cannot be applied", async () => {
  await click(tab("Check colour vision", "Red-blind"));
  expect(html().getAttribute("data-vision")).toBe("protanopia");
  expect(button("Apply")?.disabled).toBe(true);
  expect(bar()?.textContent).toContain("nothing to keep");
});

it("leaving the page puts a preview back", async () => {
  await click(tab("Increase contrast", "On"));
  expect(html().getAttribute("data-contrast")).toBe("more");
  act(() => { render(null, host); });
  expect(html().hasAttribute("data-contrast")).toBe(false);
  expect(a11yPreview.value).toBeNull();
  expect(contrastPref.value).toBe("system");
});
