// @vitest-environment happy-dom
// The card above the composer that offers to save a repeated task as a skill: its copy, real buttons, a labelled name field,
// and no focus taken from the composer when it appears.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SkillOfferCard } from "../src/ui/Composer";
import type { SkillOfferUi } from "../src/ui/uiState";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const base: SkillOfferUi = { convId: "a", hintId: "h", title: "Give me a before and after of these design changes", count: 3, runIds: ["r1"], phase: "offer" };
const draft = { name: "before-after", description: "Show a before and after of design changes", body: "1. Read the changed files.\n2. Show them side by side." };

function controller() {
  return { dismissSkillOffer: vi.fn(async () => {}), acceptSkillOffer: vi.fn(async () => {}), saveSkillOffer: vi.fn(async (_n: string, _steps?: string) => {}), cancelSkillOffer: vi.fn() };
}
const show = async (c: ReturnType<typeof controller>, skillOffer: SkillOfferUi | undefined, convId = "a") => {
  await act(async () => { render(<SkillOfferCard c={c as never} s={{ conv: { id: convId }, skillOffer } as never} />, root); });
};
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
/** A button that must be there. */
const need = (name: string): HTMLButtonElement => {
  const b = button(name);
  if (!b) throw new Error(`no "${name}" button`);
  return b;
};
const press = (name: string) => act(async () => { need(name).click(); });
const field = (): HTMLInputElement => {
  const i = root.querySelector("input");
  if (!i) throw new Error("no input");
  return i;
};

const steps = (): HTMLTextAreaElement => {
  const t = root.querySelector("textarea");
  if (!t) throw new Error("no steps box");
  return t;
};
const type = (box: HTMLTextAreaElement, text: string) => act(() => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });

describe("skill offer card", () => {
  it("offers with the fixed copy and two real buttons", async () => {
    const c = controller();
    await show(c, base);
    expect(root.textContent).toContain("Turn this into a skill?");
    expect(root.textContent).toContain("You've asked for something like “Give me a before and after of these design changes” 3 times in the last two weeks.");
    expect(root.querySelector("section")?.getAttribute("aria-label")).toBe("Turn this into a skill?");
    expect(button("Not now")?.tagName).toBe("BUTTON");
    expect(button("Make a skill")?.getAttribute("type")).toBe("button");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Turn this into a skill?");
    await press("Not now");
    expect(c.dismissSkillOffer).toHaveBeenCalledTimes(1);
    await press("Make a skill");
    expect(c.acceptSkillOffer).toHaveBeenCalledTimes(1);
  });

  it("shows nothing without an offer or in another chat", async () => {
    const c = controller();
    await show(c, undefined);
    expect(root.textContent).toBe("");
    await show(c, base, "other");
    expect(root.textContent).toBe("");
  });

  it("does not take focus from the composer when it appears", async () => {
    const box = document.createElement("textarea");
    document.body.append(box);
    box.focus();
    const c = controller();
    await show(c, base);
    expect(document.activeElement).toBe(box);
    box.remove();
  });

  it("says it is writing while it drafts, and can be cancelled", async () => {
    const c = controller();
    await show(c, { ...base, phase: "drafting" });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Writing the skill…");
    await press("Cancel");
    expect(c.cancelSkillOffer).toHaveBeenCalledTimes(1);
  });

  it("previews with a labelled name, steps behind a disclosure, and saves the edited name", async () => {
    const c = controller();
    await show(c, { ...base, phase: "preview", draft });
    const input = field();
    const label = root.querySelector(`label[for="${input.id}"]`);
    expect(label?.textContent).toBe("Name");
    expect(input.value).toBe("before-after");
    expect(root.textContent).toContain(draft.description);
    expect(root.textContent).not.toContain("Read the changed files");
    const toggle = need("Show steps");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { toggle.click(); });
    expect(button("Hide steps")?.getAttribute("aria-expanded")).toBe("true");
    expect(steps().value).toBe(draft.body);
    await act(() => { input.value = "design-diff"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Save");
    expect(c.saveSkillOffer).toHaveBeenCalledWith("design-diff", draft.body);
    await press("Cancel");
    expect(c.cancelSkillOffer).toHaveBeenCalledTimes(1);
  });

  describe("the finished preview name", () => {
    it.each(["Save", "Enter"] as const)("uses the latest name when %s follows input before repaint", async (action) => {
      const c = controller();
      await show(c, { ...base, phase: "preview", draft });
      const input = field();
      await act(async () => {
        input.value = "design-diff";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        if (action === "Save") need("Save").click();
        else input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      expect(c.saveSkillOffer).toHaveBeenCalledExactlyOnceWith("design-diff");
    });

    it("waits for composition instead of saving or cancelling from the old preview", async () => {
      const c = controller();
      await show(c, { ...base, phase: "preview", draft });
      const input = field();
      await act(async () => {
        input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input.value = "incomplete";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        // The mouse and keyboard handlers may still be painted with the preceding state.
        need("Save").click();
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(c.saveSkillOffer).not.toHaveBeenCalled();
      expect(c.cancelSkillOffer).not.toHaveBeenCalled();
      expect(need("Save").disabled).toBe(true);
      // Composition can supply the finished DOM value before the ordinary input event arrives.
      await act(async () => {
        input.value = "finished-name";
        input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      expect(field().value).toBe("finished-name");
      expect(need("Save").disabled).toBe(false);
      await press("Save");
      expect(c.saveSkillOffer).toHaveBeenCalledExactlyOnceWith("finished-name");
    });

    it("does not treat an IME Enter reported as key code 229 as a Save", async () => {
      const c = controller();
      await show(c, { ...base, phase: "preview", draft });
      const ime = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      Object.defineProperty(ime, "keyCode", { value: 229 });
      await act(async () => { field().dispatchEvent(ime); });
      expect(c.saveSkillOffer).not.toHaveBeenCalled();
      await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
      expect(c.saveSkillOffer).toHaveBeenCalledExactlyOnceWith("before-after");
    });
  });

  it("cancels the preview on Escape in the name field, but not while it is saving", async () => {
    const c = controller();
    const pressEscape = () => act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await show(c, { ...base, phase: "saving", draft });
    await pressEscape();
    expect(c.cancelSkillOffer).not.toHaveBeenCalled();
    await show(c, { ...base, phase: "preview", draft });
    await pressEscape();
    expect(c.cancelSkillOffer).toHaveBeenCalledTimes(1);
  });

  it("keeps the preview and the edited name open with the reason after a refusal", async () => {
    const c = controller();
    await show(c, { ...base, phase: "preview", draft });
    await act(() => { const i = field(); i.value = "my-name"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    await show(c, { ...base, phase: "saving", draft: { ...draft, name: "my-name" } });
    expect(button("Save")?.disabled).toBe(true);
    await show(c, { ...base, phase: "preview", draft: { ...draft, name: "my-name" }, error: "A skill named my-name already exists. Change the name and try again." });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("A skill named my-name already exists. Change the name and try again.");
    expect(field().value).toBe("my-name");
    expect(button("Save")?.disabled).toBe(false);
  });

  it("confirms the save", async () => {
    const c = controller();
    await show(c, { ...base, phase: "saved", draft });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("/before-after saved. The Agent uses it when a task fits, or type / to pick it.");
  });

  it("moves focus into the card only when the pressed button went away with its phase", async () => {
    const c = controller();
    await show(c, base);
    const yes = need("Make a skill");
    yes.focus();
    await show(c, { ...base, phase: "drafting" });
    await show(c, { ...base, phase: "preview", draft });
    expect(root.contains(document.activeElement)).toBe(true);
    // focus the composer: a later phase must not take it
    const box = document.createElement("textarea");
    document.body.append(box);
    box.focus();
    await show(c, { ...base, phase: "saving", draft });
    await show(c, { ...base, phase: "saved", draft });
    expect(document.activeElement).toBe(box);
    box.remove();
  });

  it("hands focus back to the composer when Not now or Cancel takes the card away", async () => {
    const box = document.createElement("textarea");
    document.body.append(box);
    const focusComposer = vi.fn(() => box.focus());
    const c = controller();
    const open = (skillOffer: SkillOfferUi) => act(async () => { render(<SkillOfferCard c={c as never} s={{ conv: { id: "a" }, skillOffer } as never} focusComposer={focusComposer} />, root); });
    await open(base);
    await press("Not now");
    await press("Make a skill");
    expect(focusComposer).toHaveBeenCalledTimes(1);
    for (const phase of ["drafting", "preview"] as const) {
      await open({ ...base, phase, draft });
      await press("Cancel");
    }
    expect(focusComposer).toHaveBeenCalledTimes(3);
    expect(c.cancelSkillOffer).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(box);
    box.remove();
  });
});

describe("editing the steps before saving", () => {
  it("shows no steps box until Show steps, then a labelled box with the drafted steps", async () => {
    const c = controller();
    await show(c, { ...base, phase: "preview", draft });
    expect(root.querySelector("textarea")).toBeNull();
    await press("Show steps");
    expect(steps().getAttribute("aria-label")).toBe("Steps");
    expect(steps().value).toBe(draft.body);
    expect(steps().hidden).toBe(false);
  });

  it("sends the edited steps with Save", async () => {
    const c = controller();
    await show(c, { ...base, phase: "preview", draft });
    await press("Show steps");
    await type(steps(), "1. Look at the changes.\n2. Tell me what moved.");
    await press("Save");
    expect(c.saveSkillOffer).toHaveBeenCalledWith("before-after", "1. Look at the changes.\n2. Tell me what moved.");
  });

  it("sends only the name when the steps were never opened", async () => {
    const c = controller();
    await show(c, { ...base, phase: "preview", draft });
    await press("Save");
    expect(c.saveSkillOffer).toHaveBeenCalledWith("before-after");
  });

  it("keeps what was typed through Hide steps and shows a refusal under the box", async () => {
    const c = controller();
    await show(c, { ...base, phase: "preview", draft });
    await press("Show steps");
    await type(steps(), "");
    await press("Hide steps");
    expect(steps().hidden).toBe(true);
    await press("Show steps");
    expect(steps().value).toBe("");
    await show(c, { ...base, phase: "preview", draft, error: "Add at least one step." });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Add at least one step.");
    expect(steps().value).toBe("");
  });

  it("adds a line on Enter, and Escape in the box is Cancel", async () => {
    const c = controller();
    await show(c, { ...base, phase: "preview", draft });
    await press("Show steps");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { steps().dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(false);
    expect(c.saveSkillOffer).not.toHaveBeenCalled();
    await act(async () => { steps().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(c.cancelSkillOffer).toHaveBeenCalledTimes(1);
  });

  it("ignores Escape while composing, and disables the box while saving", async () => {
    const c = controller();
    await show(c, { ...base, phase: "preview", draft });
    await press("Show steps");
    await act(async () => { steps().dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    await act(async () => { steps().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(c.cancelSkillOffer).not.toHaveBeenCalled();
    expect(need("Save").disabled).toBe(true);
    await act(async () => { steps().dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await show(c, { ...base, phase: "saving", draft });
    expect(steps().disabled).toBe(true);
  });
});
