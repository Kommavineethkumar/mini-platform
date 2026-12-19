import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { designAsk, designMarkdown, type DesignContext, type DesignPart } from "../core/designPick";

interface Draft { tabId: string; url: string; title: string; parts: DesignPart[] }

const flow = vi.hoisted(() => ({
  pointOutElement: vi.fn(async (): Promise<string> => "cancelled"),
  sendDesignDraft: vi.fn(async (): Promise<string> => "sent"),
  stop: vi.fn(),
}));
const occlusion = vi.hoisted(() => vi.fn());
const toasts = vi.hoisted(() => ({ quiet: vi.fn(), error: vi.fn() }));

const designDraft = signal<Draft | null>(null);
const designPicking = signal(false);

vi.mock("../designPick", () => ({
  designDraft, designPicking,
  discardDesignDraft: () => { designDraft.value = null; },
  noteDesignPart: (id: string, note: string) => {
    const d = designDraft.peek();
    if (d) designDraft.value = { ...d, parts: d.parts.map((p) => (p.id === id ? { ...p, note } : p)) };
  },
  removeDesignPart: (id: string) => {
    const d = designDraft.peek();
    if (!d) return;
    const parts = d.parts.filter((p) => p.id !== id).map((p, i) => ({ ...p, n: i + 1 }));
    designDraft.value = parts.length ? { ...d, parts } : null;
  },
  pointOutElement: flow.pointOutElement,
  sendDesignDraft: flow.sendDesignDraft,
  startDesignPick: () => flow.stop,
}));
vi.mock("../tabActions", () => ({ useOcclusion: occlusion }));
vi.mock("../live", () => ({ quietToast: toasts.quiet }));
vi.mock("../mini", () => ({ mini: { ui: { toastError: toasts.error } } }));

const { DesignPickDialog, tellPointOutcome } = await import("./DesignPickDialog");

const context = (label: string): DesignContext => ({
  selector: `#${label}`, path: `body > #${label}`, tag: "button", label, text: label, nearby: [], attrs: {},
  rect: { x: 1, y: 2, w: 30, h: 40 }, viewport: { w: 1280, h: 800 }, styles: {}, html: `<button>${label}</button>`,
});
const part = (n: number, note = "", picture = false): DesignPart => ({
  id: `p${n}`, n, context: context(`part-${n}`), note, ...(picture ? { picture: { mediaType: "image/png" as const, data: "iVBORw0KGgo=" } } : {}),
});
const draftOf = (...parts: DesignPart[]): Draft => ({ tabId: "t1", url: "https://example.com/pricing", title: "Pricing", parts });

let root: HTMLElement;
const body = () => root.ownerDocument.body;
const button = (name: string) => [...body().querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name) as HTMLButtonElement | undefined;
const notes = () => [...body().querySelectorAll("textarea")] as HTMLTextAreaElement[];
const show = async (draft: Draft | null) => {
  designDraft.value = draft;
  await act(async () => { render(h(DesignPickDialog, {}), root); });
};
const click = async (name: string) => { await act(async () => { button(name)?.click(); }); };
const type = async (el: HTMLTextAreaElement, value: string) => {
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const key = async (el: Element, init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => { el.dispatchEvent(e); });
  return e;
};

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  designPicking.value = false;
  flow.pointOutElement.mockReset().mockResolvedValue("cancelled");
  flow.sendDesignDraft.mockReset().mockResolvedValue("sent");
  flow.stop.mockReset();
  occlusion.mockReset();
  toasts.quiet.mockReset();
  toasts.error.mockReset();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); designDraft.value = null; });

it("shows nothing without a draft, and holds the page back only while it is showing", async () => {
  await show(null);
  expect(body().textContent).not.toContain("Tell the Agent about this page");
  expect(occlusion).not.toHaveBeenCalled();
  await act(async () => { designDraft.value = draftOf(part(1)); });
  expect(body().textContent).toContain("Tell the Agent about this page");
  expect(occlusion).toHaveBeenCalledWith(true, "design-pick");
});

it("renders one labelled note per part, a thumbnail only for parts with a picture, and focuses the newest note", async () => {
  await show(draftOf(part(1, "", true), part(2)));
  expect(notes()).toHaveLength(2);
  expect(notes().map((n) => n.getAttribute("placeholder"))).toEqual(["What should change?", "What should change?"]);
  expect(notes().map((n) => n.maxLength)).toEqual([2000, 2000]);
  const labels = [...body().querySelectorAll("label")].map((l) => l.textContent);
  expect(labels).toEqual(expect.arrayContaining(["Note for part 1", "Note for part 2"]));
  const pictures = [...body().querySelectorAll("img")];
  expect(pictures.map((i) => i.getAttribute("alt"))).toEqual(["Picture of part 1"]);
  expect(pictures[0]?.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
  expect(button("Remove part 1")).toBeDefined();
  expect(button("Remove part 2")).toBeDefined();
  expect(document.activeElement).toBe(notes()[1]);
});

it.each(["surviving note", "preview summary"])("preserves newer %s focus when a different Design Pick part is removed", async (destination) => {
  await show(draftOf(part(1, "Keep this"), part(2), part(3, "Also keep this")));
  const review = destination === "surviving note" ? notes()[0] : body().querySelector<HTMLElement>("details summary")!;
  const remove = button("Remove part 2")!;
  await act(async () => {
    remove.focus();
    remove.click();
    review.focus();
  });
  expect(notes().map(n => n.value)).toEqual(["Keep this", "Also keep this"]);
  expect(document.activeElement).toBe(review);
  expect(flow.sendDesignDraft).not.toHaveBeenCalled();
  expect(flow.pointOutElement).not.toHaveBeenCalled();
});

it("falls back to the remaining note if the removed Design Pick control had focus", async () => {
  await show(draftOf(part(1), part(2, "Keep this")));
  const remove = button("Remove part 1")!;
  await act(async () => {
    remove.focus();
    remove.click();
  });
  expect(notes().map(n => n.value)).toEqual(["Keep this"]);
  expect(document.activeElement).toBe(notes()[0]);
});

it("typing updates the note and the preview of what the Agent will get", async () => {
  await show(draftOf(part(1)));
  await type(notes()[0] as HTMLTextAreaElement, "Make it green.");
  expect(designDraft.value?.parts[0]?.note).toBe("Make it green.");
  const pre = body().querySelector('details [aria-label="Page details"] pre');
  expect(body().querySelector("details summary")?.textContent).toBe("What the Agent will get");
  expect(pre?.textContent).toBe(designMarkdown({ url: "https://example.com/pricing", title: "Pricing" }, designDraft.value?.parts ?? []));
  expect(pre?.textContent).toContain("Make it green.");
  const expected = designAsk({ url: "https://example.com/pricing", title: "Pricing" }, designDraft.value?.parts ?? []);
  expect(body().querySelector('details [aria-label="Draft message"] pre')?.textContent).toBe(expected.prompt);
  expect(flow.sendDesignDraft).not.toHaveBeenCalled();
});

it("shows page text in the preview as text, never as markup", async () => {
  const hostile = part(1);
  hostile.context = { ...hostile.context, html: "<img src=x onerror=1>", text: "<b>bold</b>" };
  await show(draftOf(hostile));
  const pre = body().querySelector('details [aria-label="Page details"] pre') as HTMLElement;
  expect(pre.querySelector("img")).toBeNull();
  expect(pre.querySelector("b")).toBeNull();
  expect(pre.textContent).toContain("<img src=x onerror=1>");
});

it("counts a note only once it nears the limit", async () => {
  await show(draftOf(part(1, "a".repeat(1800))));
  expect(body().textContent).not.toContain("of 2000");
  await type(notes()[0] as HTMLTextAreaElement, "a".repeat(1801));
  expect(body().textContent).toContain("1801 of 2000");
});

it("Enter alone never sends; ⌘Enter and Ctrl+Enter do, but not while an input method is composing", async () => {
  await show(draftOf(part(1, "Bigger.")));
  const note = notes()[0] as HTMLTextAreaElement;
  expect((await key(note, { key: "Enter" })).defaultPrevented).toBe(false);
  await key(note, { key: "Enter", metaKey: true, isComposing: true });
  expect(flow.sendDesignDraft).not.toHaveBeenCalled();
  expect((await key(note, { key: "Enter", metaKey: true })).defaultPrevented).toBe(true);
  expect(flow.sendDesignDraft).toHaveBeenCalledTimes(1);
  await key(note, { key: "Enter", ctrlKey: true });
  expect(flow.sendDesignDraft).toHaveBeenCalledTimes(2);
});

it("keeps a composing design note local until the text is committed and Ask is pressed again", async () => {
  await show(draftOf(part(1, "Bigger.")));
  const note = notes()[0];
  if (!note) throw new Error("Missing note");
  await act(() => { note.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await type(note, "中");
  await click("Open Agent draft");
  expect(flow.sendDesignDraft).not.toHaveBeenCalled();
  expect(toasts.quiet).not.toHaveBeenCalled();

  await act(() => { note.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
  await type(note, "中央に配置");
  flow.sendDesignDraft.mockImplementationOnce(async () => {
    expect(designDraft.peek()?.parts[0]?.note).toBe("中央に配置");
    return "sent";
  });
  await click("Open Agent draft");
  expect(flow.sendDesignDraft).toHaveBeenCalledOnce();
  expect(toasts.quiet).toHaveBeenCalledWith("Sent to the Agent as a draft.");
});

it.each(["same turn", "after repaint"] as const)("keeps the note editor open when Add another part is used during composition (%s)", async (when) => {
  await show(draftOf(part(1)));
  const note = notes()[0];
  const add = button("Add another part");
  if (!note || !add) throw new Error("Missing the design note or Add another part");
  note.focus();
  const start = () => {
    note.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    if (when === "same turn") add.click();
    note.value = "中";
    note.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  };
  await act(start);
  if (when === "after repaint") await act(() => { add.click(); });
  expect(flow.pointOutElement).not.toHaveBeenCalled();
  expect(flow.sendDesignDraft).not.toHaveBeenCalled();
  expect(notes()[0] === note && document.activeElement === note).toBe(true);
  expect(note.value).toBe("中");
  expect(add.disabled).toBe(true);

  await act(() => { note.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
  await type(note, "中央に配置");
  expect(add.disabled).toBe(false);
  flow.pointOutElement.mockImplementationOnce(async () => {
    expect(designDraft.peek()?.parts[0]?.note).toBe("中央に配置");
    return "cancelled";
  });
  await click("Add another part");
  expect(flow.pointOutElement).toHaveBeenCalledExactlyOnceWith("t1");
  expect(flow.sendDesignDraft).not.toHaveBeenCalled();
  expect(notes()[0]?.value).toBe("中央に配置");
});

it("disables just the composing note's Remove part button until composition ends", async () => {
  const original = draftOf(part(1, "Keep this exact note."), part(2, "Keep this other note."));
  await show(original);
  const note = notes()[0];
  const ownRemove = button("Remove part 1");
  const otherRemove = button("Remove part 2");
  if (!note || !ownRemove || !otherRemove) throw new Error("Missing the design note or its local row controls");
  note.focus();
  expect(document.activeElement).toBe(note);
  expect(ownRemove.disabled).toBe(false);
  expect(otherRemove.disabled).toBe(false);

  await act(() => { note.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  const disabledWhileComposing = ownRemove.disabled;
  expect(button("Remove part 1")).toBe(ownRemove);
  expect(otherRemove.disabled).toBe(false);
  expect(document.activeElement).toBe(note);
  expect(note.value).toBe("Keep this exact note.");
  expect(designDraft.peek()).toBe(original);

  await act(() => { note.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
  expect(button("Remove part 1")).toBe(ownRemove);
  expect(ownRemove.disabled).toBe(false);
  expect(otherRemove.disabled).toBe(false);
  expect(document.activeElement).toBe(note);
  expect(notes().map(item => item.value)).toEqual(["Keep this exact note.", "Keep this other note."]);
  expect(designDraft.peek()).toBe(original);
  expect(flow.pointOutElement).not.toHaveBeenCalled();
  expect(flow.sendDesignDraft).not.toHaveBeenCalled();
  expect(toasts.quiet).not.toHaveBeenCalled();
  expect(toasts.error).not.toHaveBeenCalled();
  expect(disabledWhileComposing, "the active note owns its row during composition").toBe(true);
});

it("opens the draft only once while the handoff is in flight", async () => {
  let done: (v: string) => void = () => {};
  flow.sendDesignDraft.mockImplementationOnce(() => new Promise<string>((r) => { done = r; }));
  await show(draftOf(part(1, "Bigger.")));
  await click("Open Agent draft");
  expect(button("Opening draft…")?.disabled).toBe(true);
  expect(button("Cancel")?.disabled).toBe(true);
  await key(notes()[0] as HTMLTextAreaElement, { key: "Enter", metaKey: true });
  expect(flow.sendDesignDraft).toHaveBeenCalledTimes(1);
  await act(async () => { done("sent"); });
  expect(toasts.quiet).toHaveBeenCalledWith("Sent to the Agent as a draft.");
  expect(button("Open Agent draft")?.disabled).toBe(false);
});

it("does not send a different page's replacement draft using the previous preview's button", async () => {
  await show(draftOf(part(1, "Reviewed note")));
  const send = button("Open Agent draft");
  if (!send) throw new Error("Missing design-send button");
  const replacement = { ...draftOf(part(1, "Unreviewed note")), tabId: "t2", url: "https://fixture.example/new" };
  await act(async () => {
    designDraft.value = replacement;
    send.click();
  });
  expect(flow.sendDesignDraft).not.toHaveBeenCalled();
  expect(designDraft.value).toBe(replacement);
  await click("Open Agent draft");
  expect(flow.sendDesignDraft).toHaveBeenCalledTimes(1);
});

it("says the page changed when the draft no longer matches it, and stays quiet for the other outcomes", async () => {
  await show(draftOf(part(1)));
  flow.sendDesignDraft.mockResolvedValueOnce("changed");
  await click("Open Agent draft");
  expect(toasts.quiet).toHaveBeenCalledWith("The page changed. Point at the part again.");
  toasts.quiet.mockReset();
  for (const outcome of ["cancelled", "failed", "busy", "empty"]) {
    flow.sendDesignDraft.mockResolvedValueOnce(outcome);
    await click("Open Agent draft");
  }
  expect(toasts.quiet).not.toHaveBeenCalled();
});

it("keeps the draft and says so when sending throws", async () => {
  flow.sendDesignDraft.mockRejectedValueOnce(new Error("gone"));
  await show(draftOf(part(1)));
  await click("Open Agent draft");
  expect(toasts.error).toHaveBeenCalledWith("The Agent did not get this. Your notes are still here.");
  expect(designDraft.value?.parts).toHaveLength(1);
  expect(button("Open Agent draft")?.disabled).toBe(false);
});

it("Cancel discards a draft with no notes at once", async () => {
  await show(draftOf(part(1), part(2, "   ")));
  await click("Cancel");
  expect(designDraft.value).toBeNull();
  expect(body().textContent).not.toContain("Tell the Agent about this page");
});

it("asks again before discarding a replacement draft", async () => {
  await show(draftOf(part(1, "First notes")));
  await click("Cancel");
  expect(button("Discard notes")).toBeDefined();
  const replacement = { ...draftOf(part(1, "Keep these notes")), tabId: "t2" };
  await show(replacement);
  // The old confirmation must not be usable on another set of notes.
  const visibleChoice = button("Cancel") ?? button("Discard notes");
  if (!visibleChoice) throw new Error("Expected a choice for the replacement draft");
  await act(() => { visibleChoice.click(); });
  expect(designDraft.value).toBe(replacement);
  expect(button("Discard notes")).toBeDefined();
  await click("Discard notes");
  expect(designDraft.value).toBeNull();
});

it("asks once before throwing written notes away, and typing again withdraws the question", async () => {
  await show(draftOf(part(1, "Keep me")));
  await click("Cancel");
  expect(designDraft.value).not.toBeNull();
  expect(body().querySelector('[role="status"]')?.textContent).toContain("Your notes will be discarded");
  await type(notes()[0] as HTMLTextAreaElement, "Keep me too");
  expect(body().querySelector('[role="status"]')).toBeNull();
  expect(button("Cancel")).toBeDefined();
  await click("Cancel");
  await click("Discard notes");
  expect(designDraft.value).toBeNull();
});

it.each(["Escape again", "header Close", "backdrop", "the original Cancel button"] as const)(
  "keeps written Design Pick notes when discard is unconfirmed and the user uses %s", async (gesture) => {
    const original = draftOf(part(1, "Keep the fixture's exact note."));
    await show(original);
    const cancel = button("Cancel");
    const note = notes()[0];
    const scrim = body().querySelector<HTMLDivElement>(".mini-scrim");
    if (!cancel || !note || !scrim) throw new Error("Missing design dialog controls");

    if (gesture === "Escape again") await key(note, { key: "Escape" });
    else await act(() => cancel.click());
    expect(button("Discard notes")).toBeDefined();
    if (gesture === "Escape again") await key(note, { key: "Escape" });
    else if (gesture === "header Close") await click("Close");
    else if (gesture === "backdrop") await act(() => scrim.click());
    else {
      const discard = button("Discard notes");
      await act(() => {
        cancel.click();
        // A previously rendered confirmation cannot win after Keep editing, even before repaint.
        if (discard !== cancel) discard?.click();
      });
    }

    expect(designDraft.peek(), "a close gesture is not confirmation to discard notes").toBe(original);
    expect(notes()[0]).toBe(note);
    expect(note.value).toBe("Keep the fixture's exact note.");
    expect(flow.sendDesignDraft).not.toHaveBeenCalled();
    expect(flow.pointOutElement).not.toHaveBeenCalled();
    if (gesture === "the original Cancel button") {
      // Its second activation means Keep editing, not Discard.
      expect(button("Discard notes")).toBeUndefined();
      await click("Cancel");
    }
    expect(button("Discard notes")).toBeDefined();
    await click("Discard notes");
    expect(designDraft.peek()).toBeNull();
  },
);

it.each(["Cancel", "header Close", "backdrop", "reviewed Discard"] as const)(
  "does not drop an unfinished Design Pick note when %s is used during composition", async gesture => {
    const original = draftOf(part(1, gesture === "reviewed Discard" ? "Earlier note" : ""));
    await show(original);
    if (gesture === "reviewed Discard") await click("Cancel");
    const note = notes()[0];
    const control = gesture === "backdrop" ? body().querySelector<HTMLElement>(".mini-scrim") :
      button(gesture === "header Close" ? "Close" : gesture === "reviewed Discard" ? "Discard notes" : "Cancel");
    if (!note || !control) throw new Error("Missing the dialog control or note");
    await act(() => {
      note.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      // The input method hasn't delivered its first input event yet.
      control.click();
    });
    expect(designDraft.peek()).toBe(original);
    expect(notes()[0]).toBe(note);
    expect(flow.sendDesignDraft).not.toHaveBeenCalled();

    await act(() => { note.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
    await type(note, "中央に配置");
    expect(designDraft.peek()?.parts[0]?.note).toBe("中央に配置");
    await click("Cancel");
    expect(button("Discard notes")).toBeDefined();
    await click("Discard notes");
    expect(designDraft.peek()).toBeNull();
  },
);

it("Escape closes the same way as Cancel", async () => {
  await show(draftOf(part(1)));
  await key(notes()[0] as HTMLTextAreaElement, { key: "Escape" });
  expect(designDraft.value).toBeNull();
});

it("removing a part renumbers the rest, and removing the last one closes the dialog", async () => {
  await show(draftOf(part(1, "one"), part(2, "two")));
  await click("Remove part 1");
  expect(notes().map((n) => n.value)).toEqual(["two"]);
  expect(body().textContent).toContain("Note for part 1");
  expect(button("Remove part 2")).toBeUndefined();
  await click("Remove part 1");
  expect(designDraft.value).toBeNull();
  expect(body().textContent).not.toContain("Tell the Agent about this page");
});

it("Add another part picks again on the draft's tab, steps aside meanwhile, and comes back with the notes", async () => {
  let done: (v: string) => void = () => {};
  flow.pointOutElement.mockImplementationOnce(() => { designPicking.value = true; return new Promise<string>((r) => { done = r; }); });
  await show(draftOf(part(1, "Keep me")));
  await click("Add another part");
  expect(flow.pointOutElement).toHaveBeenCalledWith("t1");
  expect(body().textContent).not.toContain("Tell the Agent about this page");
  await act(async () => { designPicking.value = false; done("cancelled"); });
  expect(notes().map((n) => n.value)).toEqual(["Keep me"]);
  expect(toasts.error).not.toHaveBeenCalled();
  expect(toasts.quiet).not.toHaveBeenCalled();
});

it("cannot start a new pick from a stale Add another part button", async () => {
  await show(draftOf(part(1, "Reviewed note")));
  const stale = button("Add another part");
  if (!stale) throw new Error("Missing Add another part");
  const replacement = { ...draftOf(part(1, "Keep these newer notes")), tabId: "t2", url: "https://fixture.invalid/new" };
  await act(async () => {
    designDraft.value = replacement;
    stale.click();
  });
  expect(flow.pointOutElement).not.toHaveBeenCalled();
  expect(designDraft.value).toBe(replacement);
  await click("Add another part");
  expect(flow.pointOutElement).toHaveBeenCalledExactlyOnceWith("t2");
});

it("a pick that throws reads like a page that cannot be pointed at", async () => {
  flow.pointOutElement.mockRejectedValueOnce(new Error("gone"));
  await show(draftOf(part(1)));
  await click("Add another part");
  expect(toasts.error).toHaveBeenCalledWith("This page can't be pointed at here.");
});

it("Add another part is disabled at five parts", async () => {
  await show(draftOf(part(1), part(2), part(3), part(4)));
  expect(button("Add another part")?.disabled).toBe(false);
  await act(async () => { designDraft.value = draftOf(part(1), part(2), part(3), part(4), part(5)); });
  expect(button("Add another part")?.disabled).toBe(true);
});

it("stops watching the draft's tab when it goes away for good", async () => {
  await show(draftOf(part(1)));
  expect(flow.stop).not.toHaveBeenCalled();
  await act(async () => { render(null, root); });
  expect(flow.stop).toHaveBeenCalledTimes(1);
});

it("says why a pick added nothing, and nothing when it did or was cancelled", () => {
  tellPointOutcome("added");
  tellPointOutcome("cancelled");
  expect(toasts.error).not.toHaveBeenCalled();
  expect(toasts.quiet).not.toHaveBeenCalled();
  tellPointOutcome("unavailable");
  expect(toasts.error).toHaveBeenLastCalledWith("This page can't be pointed at here.");
  tellPointOutcome("unreadable");
  expect(toasts.error).toHaveBeenLastCalledWith("Mini couldn't read that part of the page.");
  tellPointOutcome("full");
  expect(toasts.quiet).toHaveBeenCalledWith("You can point out up to 5 parts at a time.");
});

it("says which parts go without their picture when the pictures are too large to send together, and shows the block as it will go", async () => {
  const big = (n: number): DesignPart => ({ ...part(n), picture: { mediaType: "image/png", data: "A".repeat(1_400_000) } });
  const parts = [big(1), big(2)];
  const page = { url: "https://example.com/pricing", title: "Pricing" };
  expect(designAsk(page, parts).dropped).toEqual([2]);
  await show(draftOf(...parts));
  const said = [...body().querySelectorAll("[role=status]")].map((p) => p.textContent);
  expect(said).toEqual(["No picture for part 2 (too large to send)"]);
  expect(body().querySelector('[data-part="2"] [role=status]')).not.toBeNull();
  const pre = body().querySelector('details [aria-label="Page details"] pre')?.textContent ?? "";
  expect(pre).toBe(designAsk(page, parts).attachments[0]?.kind === "text" ? (designAsk(page, parts).attachments[0] as { text: string }).text : "never");
  expect(pre).toContain('Picture: attached as "Part 1');
  expect(pre).not.toContain('Picture: attached as "Part 2');
});

it("says nothing about pictures when they all fit", async () => {
  await show(draftOf(part(1, "", true), part(2, "", true)));
  expect(body().querySelector("[role=status]")).toBeNull();
});
