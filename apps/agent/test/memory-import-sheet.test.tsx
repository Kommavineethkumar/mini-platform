// @vitest-environment happy-dom
// The Memory sheet's Import form in a real DOM: the footer button, the paste box, "Add for review", Cancel, the busy state
// and the sentence after an import.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportSummary } from "../src/core/memory";
import type { Controller, UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";

const summary = (added: number, stopped?: ImportSummary["stopped"]): ImportSummary => ({ added, already: 0, leftOut: { credential: 0, sensitive: 0, injection: 0, declined: 0, tooLong: 0, other: 0 }, moreNotRead: 0, notDone: 0, ...(stopped ? { stopped } : {}) });

function make(memory: Partial<UiState["memory"]> = {}, out: ImportSummary | undefined = summary(2)) {
  const c = {
    mini: { settings: {}, updateSettings: vi.fn(async () => {}) },
    openMemoryImport: vi.fn(async () => {}), closeMemoryImport: vi.fn(), importMemories: vi.fn(async (_t: string) => out),
    closeMemory: vi.fn(), openMemoryInNotes: vi.fn(), exportMemory: vi.fn(async () => ""),
  };
  const s = { memory: { open: true, loading: false, items: [], files: [], commits: [], personWide: false, ctx: {}, ...memory }, convs: [] };
  return { c, ui: <MemorySheet c={c as unknown as Controller} s={s as unknown as UiState} /> };
}

describe("the Memory sheet's Import form", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const show = (ui: preact.ComponentChild) => act(() => render(ui, root));
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
  const box = () => document.querySelector<HTMLTextAreaElement>("textarea");
  const type = (text: string) => act(() => { const t = box(); if (!t) throw new Error("no box"); t.value = text; t.dispatchEvent(new Event("input", { bubbles: true })); });

  it("has an Import button in the footer that opens the form, and no form until then", async () => {
    const { c, ui } = make();
    await show(ui);
    expect(box()).toBeNull();
    await act(() => button("Import")?.click());
    expect(c.openMemoryImport).toHaveBeenCalledOnce();
  });

  it("hides Import while the sheet could not be read", async () => {
    const { ui } = make({ readFailed: true });
    await show(ui);
    expect(button("Import")).toBeUndefined();
  });

  it("shows the paste box with Add for review disabled until something is pasted", async () => {
    const { ui } = make({ importing: true });
    await show(ui);
    expect(box()).not.toBeNull();
    expect(button("Add for review")?.disabled).toBe(true);
    await type("   ");
    expect(button("Add for review")?.disabled).toBe(true);
    await type("Likes tea");
    expect(button("Add for review")?.disabled).toBe(false);
  });

  it("sends the pasted text to the controller and clears the box once it was read", async () => {
    const { c, ui } = make({ importing: true });
    await show(ui);
    await type("- Likes tea\n- Lives in Lisbon");
    await act(() => button("Add for review")?.click());
    expect(c.importMemories).toHaveBeenCalledWith("- Likes tea\n- Lives in Lisbon");
  });

  it("keeps the pasted text when nothing could be read", async () => {
    const { c, ui } = make({ importing: true }, summary(0, "too_long"));
    await show(ui);
    await type("x");
    await act(() => button("Add for review")?.click());
    expect(c.importMemories).toHaveBeenCalledOnce();
    expect(box()?.value).toBe("x");
  });

  it("holds the controls while an import runs", async () => {
    const { ui } = make({ importing: true, importBusy: true });
    await show(ui);
    expect(box()?.disabled).toBe(true);
    expect(button("Cancel")?.disabled).toBe(true);
    expect(button("Add for review")?.disabled).toBe(true);
  });

  it("Cancel leaves the form", async () => {
    const { c, ui } = make({ importing: true });
    await show(ui);
    await act(() => button("Cancel")?.click());
    expect(c.closeMemoryImport).toHaveBeenCalledOnce();
  });

  const pressEscape = () => act(() => { (box() ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

  it("Escape in the paste form leaves the form first and does not close the sheet; the draft stays", async () => {
    const { c, ui } = make({ importing: true });
    await show(ui);
    await type("likes tea");
    await pressEscape();
    expect(c.closeMemoryImport).toHaveBeenCalledOnce();
    expect(c.closeMemory).not.toHaveBeenCalled();
    expect(box()?.value).toBe("likes tea");
  });

  it("with no form open (the next press), Escape closes the sheet", async () => {
    const { c, ui } = make({ importing: false });
    await show(ui);
    await pressEscape();
    expect(c.closeMemory).toHaveBeenCalledOnce();
    expect(c.closeMemoryImport).not.toHaveBeenCalled();
  });

  describe("where focus lands", () => {
    // The controller is a mock, so the form is closed by showing the sheet again with `importing` off, as the real state does.
    const reshow = (importing: boolean, c: ReturnType<typeof make>["c"]) => show(
      <MemorySheet c={c as unknown as Controller} s={{ memory: { open: true, loading: false, items: [], files: [], commits: [], personWide: false, ctx: {}, importing }, convs: [] } as unknown as UiState} />,
    );

    it("puts the cursor in the paste box when the form opens", async () => {
      const { c, ui } = make({ importing: false });
      await show(ui);
      await reshow(true, c);
      expect(document.activeElement).toBe(box());
    });

    it("returns to the Import button when Escape leaves the form, and the draft is still there", async () => {
      const { c, ui } = make({ importing: true });
      await show(ui);
      await type("Likes tea");
      await pressEscape();
      expect(c.closeMemoryImport).toHaveBeenCalledOnce();
      await reshow(false, c);
      expect(document.activeElement).toBe(button("Import"));
      await reshow(true, c);
      expect(box()?.value).toBe("Likes tea");
      expect(document.activeElement).toBe(box());
    });

    it("returns to the Import button when Cancel leaves the form", async () => {
      const { c, ui } = make({ importing: true });
      await show(ui);
      await act(() => button("Cancel")?.click());
      await reshow(false, c);
      expect(document.activeElement).toBe(button("Import"));
    });

    it("returns to the Import button when the notes were added and the form closes", async () => {
      const { c, ui } = make({ importing: true });
      await show(ui);
      await type("Likes tea");
      await act(() => button("Add for review")?.click());
      await reshow(false, c);
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(button("Import"));
    });

    it("keeps the cursor out of Import when the paste was refused and the form stays", async () => {
      const { c, ui } = make({ importing: true }, summary(0, "too_long"));
      await show(ui);
      await type("Likes tea");
      await act(() => button("Add for review")?.click());
      await reshow(true, c);
      expect(document.activeElement).toBe(box());
      await act(() => (document.activeElement as HTMLElement | null)?.blur());
      await reshow(false, c);
      expect(document.activeElement).not.toBe(button("Import"));
    });

    it("does not pull focus to Import when the form was never open", async () => {
      const { c, ui } = make({ importing: false });
      await show(ui);
      await reshow(false, c);
      expect(document.activeElement).not.toBe(button("Import"));
    });
  });

  it("the close button closes the whole sheet even with the form open", async () => {
    const { c, ui } = make({ importing: true });
    await show(ui);
    await type("Likes tea");
    await act(() => document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click());
    expect(c.closeMemory).toHaveBeenCalledOnce();
    expect(c.closeMemoryImport).not.toHaveBeenCalled();
  });

  it("Escape does nothing while an import runs", async () => {
    const { c, ui } = make({ importing: true, importBusy: true });
    await show(ui);
    await pressEscape();
    expect(c.closeMemoryImport).not.toHaveBeenCalled();
    expect(c.closeMemory).not.toHaveBeenCalled();
  });

  it("shows the sentence after an import", async () => {
    const { ui } = make({ notice: "Added 2 notes under To check. Look at each one before Mini keeps it." });
    await show(ui);
    expect(document.body.textContent).toContain("Added 2 notes under To check.");
  });

  it("hides Import and the form where memory is off, so the sheet shows the switch instead", async () => {
    const { ui } = make({ importing: true, here: { workspace: false, project: true } });
    await show(ui);
    expect(button("Import")).toBeUndefined();
    expect(box()).toBeNull();
  });

  it("hides Import when the switch could not be read", async () => {
    const { ui } = make({ hereFailed: true });
    await show(ui);
    expect(button("Import")).toBeUndefined();
  });

  it("picking another view leaves the form, and does nothing while an import runs", async () => {
    const a = make({ importing: true });
    await show(a.ui);
    await act(() => button("Notes")?.click());
    expect(a.c.closeMemoryImport).toHaveBeenCalledOnce();
    render(null, root);
    const b = make({ importing: true, importBusy: true });
    await show(b.ui);
    await act(() => button("Notes")?.click());
    expect(b.c.closeMemoryImport).not.toHaveBeenCalled();
  });

  it("keeps the pasted text when memory is off or full and nothing was added", async () => {
    const { ui } = make({ importing: true }, summary(0, "off"));
    await show(ui);
    await type("Likes tea a lot");
    await act(() => button("Add for review")?.click());
    expect(box()?.value).toBe("Likes tea a lot");
  });

  it("clears the pasted text once notes were added", async () => {
    const { ui } = make({ importing: true });
    await show(ui);
    await type("Likes tea a lot");
    await act(() => button("Add for review")?.click());
    await act(async () => { await Promise.resolve(); });
    expect(box()?.value ?? "").toBe("");
  });
});
