// @vitest-environment happy-dom
// Review round's Inspect panel: edit the selected shape (number fields, text, colours), read-only members cannot, and a
// comment written here is a thread in the comments room pinned to the shape and filed under its frame.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ReviewPanel, type ReviewPanelProps } from "../src/ReviewPanel";
import { newThread, type Thread, type ThreadId, type ThreadView } from "../src/feedback";
import { emptyHistory, record, stepHistory, transact, validShape, type Connector, type Doc, type DocOp, type BoxShape as Shape, type ShapeId } from "../src/model";
import type { FeedbackRoom } from "../src/panelHooks";

const F = "c1:1" as ShapeId, R = "c1:2" as ShapeId, T = "c1:3" as ShapeId, LOOSE = "c1:4" as ShapeId;
const shape = (o: Partial<Shape> = {}): Shape => ({
  kind: "rect", parent: { id: F, pos: "a0" }, x: 10, y: 20, w: 100, h: 50, rot: 0, fill: "accent", stroke: "accent", ...o,
});
const doc: Doc = new Map<ShapeId, Shape>([
  [F, shape({ kind: "frame", parent: { id: "root", pos: "a0" }, x: 0, y: 0, w: 400, h: 300, fill: "neutral", stroke: "neutral" })],
  [R, shape()],
  [T, shape({ kind: "text", text: "Good morning", fill: "none", stroke: "none" })],
  [LOOSE, shape({ parent: { id: "root", pos: "a1" }, fill: "ok" })],
]);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const ME = { id: "usr_me", name: "Me" };

let host: HTMLElement | null = null;
afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } });

function mount(o: Partial<ReviewPanelProps> = {}) {
  const writes: DocOp[][] = [];
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const room = {
    capabilities: { canRead: true },
    update: vi.fn(async (id: string, value: unknown) => ({ id, value, seq: 2, by: ME.id, at: 1 })),
    get: vi.fn(),
    subscribe: vi.fn((type: string, fn: (event: unknown) => void) => {
      const set = listeners.get(type) ?? new Set();
      listeners.set(type, set); set.add(fn);
      return () => { set.delete(fn); };
    }),
  } as unknown as FeedbackRoom;
  const props: ReviewPanelProps = {
    doc, selection: [R], readOnly: false, onWrite: (ops) => { writes.push(ops); return ops.length > 0; },
    frame: F, frameName: () => "Frame 1", threads: [], comments: { room, readOnly: false, full: false }, me: ME,
    onOpenComments: vi.fn(), onClose: vi.fn(), ...o,
  };
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  act(() => { render(<ReviewPanel {...props} />, el); });
  const emit = (type: string, event: unknown) => { for (const cb of listeners.get(type) ?? []) cb(event); };
  return { el, writes, room, props, emit };
}

it("does not post an old shape comment after closing Inspect", async () => {
  const onClose = vi.fn();
  const { el, room, props } = mount({ onClose });
  const comment = () => [...el.querySelectorAll("button")].find(b => b.textContent === "Comment");
  await typeIn(input(el, "Comment on this rectangle"), "Unsent review comment");
  const stale = comment();
  const close = el.querySelector<HTMLButtonElement>('button[aria-label="Close inspect"]');
  if (!stale || !close) throw new Error("Missing Inspect controls");
  await act(async () => { close.click(); stale.click(); });
  expect(onClose).toHaveBeenCalledOnce();
  expect(room.update).not.toHaveBeenCalled();
  await act(() => render(null, el));
  await act(() => render(<ReviewPanel {...props} />, el));
  await typeIn(input(el, "Comment on this rectangle"), "Reviewed after reopening");
  await act(async () => { comment()?.click(); });
  expect(room.update).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^t:/),
    expect.objectContaining({ frame: F, shape: R, text: "Reviewed after reopening" }));
});

it("does not call the inspected shape comment list empty while offline", async () => {
  const { el, room, props } = mount();
  const offline = { ...props.comments, room, status: "offline" as const };
  await act(() => render(<ReviewPanel {...props} comments={offline} />, el));
  expect(el.textContent).toContain("Comments may be out of date");
  expect(el.textContent).not.toContain("No comments pinned");
  await act(() => render(<ReviewPanel {...props} comments={{ ...offline, status: "live" }} />, el));
  expect(el.textContent).toContain("No comments pinned");
  expect(el.textContent).not.toContain("Comments may be out of date");
  expect(room.update).not.toHaveBeenCalled();
});

it("does not expose an old Inspect thread or composer while opening comments or after access is removed", async () => {
  const thread: ThreadView = { id: "t:aaaaaaaaaaaa" as ThreadId,
    value: newThread(F, ME, "Cached fixture comment", 1, R), replies: [], orphan: false };
  const { el, room, props } = mount({ threads: [thread] });
  for (const status of ["loading", "access-removed"] as const) {
    await act(() => render(<ReviewPanel {...props} comments={{ ...props.comments, status }} />, el));
    expect(el.textContent).toContain(status === "loading" ? "Loading comments" : "Comments are no longer available");
    expect(el.textContent).not.toContain("Cached fixture comment");
    expect(el.textContent).not.toContain("No comments pinned");
    expect(el.querySelector('[aria-label="Comment on this rectangle"]')).toBeNull();
  }
  await act(() => render(<ReviewPanel {...props} comments={{ ...props.comments, status: "live" }} />, el));
  expect(el.textContent).toContain("Cached fixture comment");
  expect(el.querySelector('[aria-label="Comment on this rectangle"]')).not.toBeNull();
  expect(room.update).not.toHaveBeenCalled();
});

it("distinguishes a queued Inspect comment decision from a settled resolution", async () => {
  const id = "t:aaaaaaaaaaaa" as ThreadId;
  const value = { ...newThread(F, ME, "Queued fixture thread", 1, R), resolved: { by: ME, at: 2 } };
  const thread: ThreadView = { id, value, replies: [], orphan: false, pending: true };
  const { el, room, props } = mount({ threads: [thread] });
  expect(el.textContent).toContain("1 awaiting confirmation");
  expect(el.textContent).not.toContain("Every thread here is resolved");
  expect(el.querySelector(".review-threads li")?.textContent).toContain("Awaiting confirmation");
  expect(el.querySelector(".review-threads li")?.hasAttribute("data-resolved")).toBe(false);
  await act(() => render(<ReviewPanel {...props} threads={[{ id, value, replies: [], orphan: false }]} />, el));
  expect(el.textContent).toContain("Every thread here is resolved");
  expect(el.textContent).not.toContain("awaiting confirmation");
  expect(room.update).not.toHaveBeenCalled();
});

const input = (el: HTMLElement, label: string) => {
  const found = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(`input[aria-label="${label}"], textarea[aria-label="${label}"]`);
  if (!found) throw new Error(`no field ${label}`);
  return found;
};
async function typeIn(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function key(field: HTMLElement, k: string) {
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
}
async function blur(field: HTMLElement) {
  await act(async () => { (field as HTMLElement).focus(); (field as HTMLElement).blur(); });
}

describe("Inspect", () => {
  it("asks for a selection when nothing is selected", () => {
    const { el } = mount({ selection: [] });
    expect(el.textContent).toContain("Select a shape to edit it here");
  });

  it("does not edit a shape or open its comments from stale Inspect controls after Close", async () => {
    const note = newThread(F, ME, "Fixture thread", 1, R);
    const onOpenComments = vi.fn();
    const { el, writes, props } = mount({ onOpenComments,
      threads: [{ id:"t:aaaaaaaaaaaa" as ThreadId, value:note, replies:[], orphan:false }] });
    const width = input(el, "Width in pixels");
    await typeIn(width, "245");
    width.focus();
    const close = el.querySelector<HTMLButtonElement>('button[aria-label="Close inspect"]');
    const reply = [...el.querySelectorAll("button")].find(b => b.textContent === "Reply in Comments");
    if (!close || !reply) throw new Error("Missing Inspect controls");
    await act(async () => { close.click(); width.blur(); reply.click(); });
    expect(writes).toEqual([]);
    expect(onOpenComments).not.toHaveBeenCalled();
    await act(() => render(null, el));
    await act(() => render(<ReviewPanel {...props} />, el));
    const fresh = input(el, "Width in pixels");
    await typeIn(fresh, "255");
    await key(fresh, "Enter");
    expect(writes).toEqual([[{ op:"update", id:R, patch:{ w:255 } }]]);
  });

  it("retires Fill and Clip controls after Inspect closes", async () => {
    const { el, writes, props } = mount({ selection: [F] });
    const fill = () => must(el.querySelector<HTMLButtonElement>('[aria-label="Fill"] [data-fill="danger"]'));
    const clip = () => must([...el.querySelectorAll("button")].find(button => button.textContent?.trim() === "Clip to frame"));
    const close = must(el.querySelector<HTMLButtonElement>('button[aria-label="Close inspect"]'));
    const oldFill = fill(), oldClip = clip();
    await act(() => { close.click(); oldFill.click(); oldClip.click(); });
    expect(writes).toEqual([]);
    await act(() => render(null, el));
    await act(() => render(<ReviewPanel {...props} />, el));
    await act(() => { fill().click(); clip().click(); });
    expect(writes).toEqual([[{ op: "update", id: F, patch: { fill: "danger" } }], [{ op: "update", id: F, patch: { clip: true } }]]);
  });

  it("keeps the position and clip hints quiet: tooltips, and a short line only inside a frame", () => {
    const inFrame = mount();
    expect(inFrame.el.querySelector(".review-grid")?.getAttribute("title")).toBe("X and Y are measured from the top-left corner of Frame 1.");
    expect(inFrame.el.textContent).toContain("X and Y start at Frame 1's top-left corner.");
    render(null, inFrame.el); inFrame.el.remove();
    const loose = mount({ selection: [LOOSE], frame: null });
    expect(loose.el.querySelector(".review-grid")?.getAttribute("title")).toBe("X and Y are measured from the top-left corner of the board.");
    expect(loose.el.querySelector(".review-hint")).toBeNull();
    render(null, loose.el); loose.el.remove();
    const frame = mount({ selection: [F] });
    expect(frame.el.querySelector(".review-clip")?.getAttribute("title")).toContain("When clipped, what reaches past the frame's edge");
    expect(frame.el.textContent).not.toContain("Clipped, what reaches");
  });

  it("writes a typed width once on Enter, not again on the blur that follows", async () => {
    const { el, writes } = mount();
    const w = input(el, "Width in pixels") as HTMLInputElement;
    expect(w.value).toBe("100");
    await typeIn(w, "240");
    await key(w, "Enter");
    await blur(w);
    expect(writes).toEqual([[{ op: "update", id: R, patch: { w: 240 } }]]);
  });

  it("keeps an unsaved width when a teammate changes it and requires an explicit choice", async () => {
    const { el, props, writes } = mount();
    const width = input(el, "Width in pixels");
    width.focus();
    await typeIn(width, "245");
    const shareWidth = async (w: number) => {
      const next = new Map(props.doc);
      next.set(R, shape({ w }));
      await act(() => render(<ReviewPanel {...props} doc={next} />, el));
    };
    const button = (label: string) => must([...el.querySelectorAll("button")].find(b => b.textContent?.trim() === label));
    await shareWidth(160);
    const current = input(el, "Width in pixels");
    expect(current.value, "the teammate's width must not replace the unsaved number").toBe("245");
    expect(current).toBe(width);
    expect(el.textContent).toContain("Width changed on the board to 160px");
    await blur(current);
    await key(current, "Enter");
    expect(writes).toEqual([]);

    await act(() => button("Use board width").click());
    expect(current.value).toBe("160");
    expect(writes).toEqual([]);
    await typeIn(current, "275");
    await shareWidth(180);
    expect(el.textContent).toContain("Width changed on the board to 180px");
    expect(current.value).toBe("275");
    await act(() => button("Apply my width").click());
    expect(writes).toEqual([[{ op: "update", id: R, patch: { w: 275 } }]]);
  });

  it("associates a numeric draft with the waiting and unconfirmed Inspect status", async () => {
    let refuse!: (value: "unconfirmed") => void;
    const receipt = new Promise<"unconfirmed">((resolve) => { refuse = resolve; });
    const onWriteConfirmed = vi.fn(() => receipt);
    const { el, props, room, writes } = mount({ onWriteConfirmed });
    const width = input(el, "Width in pixels");
    const status = (text: string) => must([...el.querySelectorAll<HTMLElement>('[role="status"].review-hint')]
      .find((notice) => notice.textContent === text));
    const described = (notice: HTMLElement) => {
      const link = width.getAttribute("aria-describedby");
      return !!link && width.ownerDocument.getElementById(link) === notice;
    };
    expect(width.value).toBe("100");
    expect(width.hasAttribute("aria-describedby")).toBe(false);
    width.focus();
    await typeIn(width, "245");
    await key(width, "Enter");
    const waiting = status("Waiting to confirm width…");
    const waitingLinked = described(waiting);
    expect(input(el, "Width in pixels")).toBe(width);
    expect(document.activeElement).toBe(width);
    expect(width.value).toBe("245");
    expect(onWriteConfirmed).toHaveBeenCalledExactlyOnceWith([{ op: "update", id: R, patch: { w: 245 } }]);
    expect(writes).toEqual([]);

    await act(async () => { refuse("unconfirmed"); });
    const kept = await vi.waitFor(() => status("Mini could not confirm this edit. Your edit was kept."), { timeout: 750 });
    const unconfirmedLinked = described(kept);
    expect(waiting.isConnected).toBe(false);
    expect(input(el, "Width in pixels")).toBe(width);
    expect(document.activeElement).toBe(width);
    expect(width.value).toBe("245");

    const next = new Map(props.doc);
    next.set(R, shape({ w: 160 }));
    await act(() => { render(<ReviewPanel {...props} doc={next} />, el); });
    const conflict = status("Width changed on the board to 160px. Your edit was kept.");
    expect(described(conflict)).toBe(true);
    expect(input(el, "Width in pixels")).toBe(width);
    expect(width.value).toBe("245");
    expect(onWriteConfirmed).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
    expect(room.update).not.toHaveBeenCalled();
    expect(room.get).not.toHaveBeenCalled();
    expect({ waitingLinked, unconfirmedLinked }).toEqual({ waitingLinked: true, unconfirmedLinked: true });
  });

  it("does not apply a cancelled or composing geometry edit", async () => {
    const { el, writes } = mount();
    const w = input(el, "Width in pixels");
    const press = (key: string, extra: KeyboardEventInit = {}) =>
      w.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
    w.focus();
    await typeIn(w, "240");
    await act(() => { press("Escape"); w.blur(); });
    expect(w.value).toBe("100");
    expect(writes).toEqual([]);
    await typeIn(w, "260");
    await act(() => {
      press("Escape", { isComposing: true });
      press("Enter", { isComposing: true });
      press("Enter", { repeat: true });
    });
    expect(w.value).toBe("260");
    expect(writes).toEqual([]);
    await key(w, "Enter");
    await blur(w);
    expect(writes).toEqual([[{ op: "update", id: R, patch: { w: 260 } }]]);
  });

  it("says why a value cannot be written and writes nothing", async () => {
    const { el, writes } = mount();
    const h = input(el, "Height in pixels") as HTMLInputElement;
    await typeIn(h, "0");
    await key(h, "Enter");
    expect(writes).toEqual([]);
    expect(el.textContent).toContain("Height: A size is at least 1 pixel.");
    expect(h.value).toBe("50");
  });

  it("keeps an escaped shape label edit private and saves a later deliberate edit", async () => {
    const { el, writes } = mount({ selection: [T] });
    const field = input(el, "Text");
    field.focus();
    await typeIn(field, "Local text to discard");
    await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); field.blur(); });
    expect(writes).toEqual([]);
    expect(field.value).toBe("Good morning");
    await typeIn(field, "Keep this label");
    await blur(field);
    expect(writes).toEqual([[{ op: "update", id: T, patch: { text: "Keep this label" } }]]);
  });

  it("keeps Inspect text focus when a same-shape board refresh makes the draft choice unnecessary", async () => {
    const { el, props, room, writes } = mount({ selection: [T] });
    const original = must(props.doc.get(T));
    if (original.kind !== "text") throw new Error("Expected the fixture text shape");
    const field = input(el, "Text");
    const outside = document.createElement("button");
    outside.textContent = "Elsewhere";
    document.body.append(outside);
    const boardText = (text: string) => {
      const next = new Map(props.doc);
      next.set(T, { ...original, text });
      return act(async () => { render(<ReviewPanel {...props} doc={next} />, el); });
    };
    const choice = () => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Use board text");
    const status = () => el.querySelector('[role="status"].review-hint');
    const startConflict = async (draft: string, changed: string) => {
      field.focus();
      expect(document.activeElement).toBe(field);
      await typeIn(field, draft);
      await boardText(changed);
      expect(input(el, "Text")).toBe(field);
      expect(field.value).toBe(draft);
      expect(status()?.textContent).toBe("Board text changed. Your edit was kept.");
      expect(el.textContent).toContain(changed);
      expect(document.activeElement).toBe(field);
      expect(writes).toEqual([]);
      return must(choice());
    };
    const checkConverged = (oldChoice: HTMLButtonElement, accepted: string) => {
      expect(oldChoice.isConnected).toBe(false);
      expect(choice()).toBeUndefined();
      expect(status()).toBeNull();
      expect(field.hasAttribute("aria-describedby")).toBe(false);
      expect(input(el, "Text")).toBe(field);
      expect(field.isConnected && !field.disabled && !field.readOnly).toBe(true);
      expect(field.value).toBe(accepted);
      expect(writes).toEqual([]);
      expect(room.update).not.toHaveBeenCalled();
      expect(room.get).not.toHaveBeenCalled();
      expect(props.onOpenComments).not.toHaveBeenCalled();
      expect(props.onClose).not.toHaveBeenCalled();
    };

    try {
      const first = await startConflict("First private draft", "First different board text");
      outside.focus();
      expect(document.activeElement).toBe(outside);
      expect(writes).toEqual([]); // The conflict already owns the blur; no commit request.
      await boardText("First private draft");
      checkConverged(first, "First private draft");
      expect(document.activeElement).toBe(outside);

      const owned = await startConflict("Second private draft", "Second different board text");
      owned.focus(); // Do not activate the choice.
      expect(document.activeElement).toBe(owned);
      expect(writes).toEqual([]);
      await boardText("Second private draft");
      checkConverged(owned, "Second private draft");
      expect(document.activeElement).toBe(field);
    } finally {
      outside.remove();
    }
  });

  it("edits a text shape's words and every selected shape's colour", async () => {
    const { el, writes } = mount({ selection: [T] });
    const t = input(el, "Text");
    await typeIn(t, "Good morning, Juniper");
    await blur(t);
    expect(writes.at(-1)).toEqual([{ op: "update", id: T, patch: { text: "Good morning, Juniper" } }]);
    render(null, el);
    const two = mount({ selection: [R, LOOSE], frame: null });
    expect(two.el.querySelector('[aria-label="Fill, mixed"]')).not.toBeNull();
    const red = two.el.querySelector<HTMLButtonElement>('[aria-label="Fill"] [data-fill="danger"], [aria-label="Fill, mixed"] [data-fill="danger"]');
    await act(async () => { red?.click(); });
    expect(two.writes.at(-1)).toEqual([{ op: "update", id: R, patch: { fill: "danger" } }, { op: "update", id: LOOSE, patch: { fill: "danger" } }]);
  });

  it("lets a view-only member look but not edit", () => {
    const { el } = mount({ readOnly: true, comments: { room: null, readOnly: true, full: false } });
    expect(el.textContent).toContain("view only");
    expect((input(el, "Width in pixels") as HTMLInputElement).disabled).toBe(true);
    expect(el.querySelector('[aria-label^="Comment on this"]')).toBeNull();
  });
});

describe("Inspect: a shape of a kind this build does not know", () => {
  const U = "c1:9" as ShapeId;
  const withUnknown = new Map<ShapeId, unknown>([...doc, [U, { kind: "sparkle", parent: { id: F, pos: "a9" }, x: 1, y: 2, w: 30, h: 40, rot: 0, fill: "plaid", stroke: "accent", text: 42 }]]) as Doc;

  it("names it, says it cannot be edited, and offers no field", () => {
    const { el } = mount({ doc: withUnknown, selection: [U] });
    expect(el.querySelector(".review-title, header")?.textContent).toContain("sparkle");
    expect(el.querySelector('[data-note="unknown-kind"]')?.textContent).toBe("Mini does not recognise this shape, so it cannot be edited here. It stays on the board unchanged.");
    expect(el.querySelector('[aria-label="Width in pixels"]')).toBeNull();
    expect(el.querySelector('[aria-label="Text"], [aria-label="Label"]')).toBeNull();
    expect(el.querySelector('[aria-label="Fill"], [aria-label="Outline"]')).toBeNull();
  });

  it("a colour picked for a mixed selection is written to the known shapes only", async () => {
    const { el, writes } = mount({ doc: withUnknown, selection: [R, U] });
    expect(el.querySelector('[data-note="unknown-kind"]')?.textContent).toBe("1 selected shape is not recognised by Mini and is left unchanged.");
    const red = el.querySelector<HTMLButtonElement>('[aria-label="Fill"] [data-fill="danger"]');
    await act(async () => { must(red).click(); });
    expect(writes.at(-1)).toEqual([{ op: "update", id: R, patch: { fill: "danger" } }]);
  });
});

describe("comments pinned in Inspect", () => {
  it("pins a new comment to the shape, filed under its frame", async () => {
    const { el, room } = mount();
    const box = input(el, "Comment on this rectangle");
    const send = () => must([...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Comment"));
    expect(send().classList.contains("primary")).toBe(false);   // primary only once there is something to send
    await typeIn(box, "Make this the primary button");
    expect(send().classList.contains("primary")).toBe(true);
    await key(box, "Enter");
    const update = room.update as unknown as ReturnType<typeof vi.fn>;
    expect(update).toHaveBeenCalledTimes(1);
    const [id, value] = update.mock.calls[0] as [string, Thread];
    expect(id).toMatch(/^t:/);
    expect(value).toMatchObject({ kind: "thread", frame: F, shape: R, text: "Make this the primary button", author: ME, resolved: null });
  });

  it("sends the latest finished shape comment at most once while it is pending", async () => {
    const { el, room } = mount();
    const box = input(el, "Comment on this rectangle");
    const comment = [...el.querySelectorAll("button")].find(b => b.textContent === "Comment") as HTMLButtonElement;
    const update = vi.mocked(room.update);
    let fail!: (reason: Error) => void;
    const held = new Promise<never>((_, reject) => { fail = reject; });
    update.mockReturnValueOnce(held);
    await typeIn(box, "Draft");
    const enter = (options: KeyboardEventInit = {}) => box.dispatchEvent(new KeyboardEvent("keydown",
      { key: "Enter", bubbles: true, cancelable: true, ...options }));
    await act(() => {
      box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      enter({ isComposing: true });
      expect(update).not.toHaveBeenCalled();
      box.dispatchEvent(new Event("compositionend", { bubbles: true }));
      enter({ repeat: true });
      expect(update).not.toHaveBeenCalled();
      box.value = "Review the final colour";
      box.dispatchEvent(new Event("input", { bubbles: true }));
      enter();
      comment.click();
    });
    expect(update).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^t:/), expect.objectContaining({
      text: "Review the final colour", frame: F, shape: R,
    }));
    await act(async () => { fail(new Error("The room refused the comment")); await held.catch(() => {}); });
    expect(el.textContent).toContain("The room refused the comment");
    expect(box.value).toBe("Review the final colour");
    await act(async () => { comment.click(); });
    expect(update).toHaveBeenCalledTimes(2);
    expect(box.value).toBe("");
  });

  it.each(["missing sequence", "different id", "different author", "different wording"] as const)("keeps a pinned comment for a contradictory immediate receipt (%s)", async reason => {
    const { el, room, emit } = mount();
    const update = vi.mocked(room.update);
    update.mockImplementationOnce(async (id, value) => ({
      id: reason === "different id" ? "t:bbbbbbbbbbbb" : id,
      value: reason === "different wording" ? { ...(value as Thread), text: "A different comment" } : value,
      by: reason === "different author" ? "usr_asha" : ME.id,
      seq: reason === "missing sequence" ? 0 : 2, at: 1,
    }));
    const box = input(el, "Comment on this rectangle");
    const draft = "Keep this exact frame comment";
    await typeIn(box, draft);
    await key(box, "Enter");
    expect(box.value).toBe(draft);
    expect(box.disabled).toBe(true);
    expect(el.textContent).toContain("Waiting for confirmation");
    const [id, value] = must(update.mock.calls[0]);
    await act(() => emit("change", { entries: [{ id, value, by: "usr_asha", seq: 4, at: 1 }, { id, value, by: ME.id, seq: 4.5, at: 1 }], removed: [] }));
    await key(box, "Enter");
    expect(box.value).toBe(draft);
    expect(box.disabled).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);

    await act(() => emit("change", { entries: [{ id, value, by: ME.id, seq: 5, at: 1 }], removed: [] }));
    expect(box.value).toBe("");
    expect(box.disabled).toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each(["confirmed", "refused"] as const)("keeps queued text until its own comment is %s", async (outcome) => {
    const { el, props, room, emit } = mount();
    const update = vi.mocked(room.update);
    update.mockImplementationOnce(async (id, value) => ({ id, value, seq: 1.5, by: ME.id, at: 1, pending: true }));
    const pick = (shape: ShapeId) => act(() => render(<ReviewPanel {...props} selection={[shape]} />, el));
    const first = input(el, "Comment on this rectangle");
    await typeIn(first, "Keep my review note");
    await key(first, "Enter");
    expect(first.value).toBe("Keep my review note");
    expect(first.disabled).toBe(true);
    expect(el.textContent).toContain("Waiting for confirmation");
    await key(first, "Enter");
    expect(update).toHaveBeenCalledTimes(1);
    const [id, value] = must(update.mock.calls[0]);
    const entry = { id, value, seq: 2, by: ME.id, at: 1 };
    await act(() => emit("change", { entries: [{ ...entry, id: "t:other" }, { ...entry, value: { ...value, text: "Another note" } }], removed: [] }));
    expect(first.value).toBe("Keep my review note");
    await pick(T);
    await act(() => {
      if (outcome === "confirmed") emit("change", { entries: [entry], removed: [] });
      else emit("conflict", { id, mine: value, theirs: { seq: 0 } });
    });
    expect(input(el, "Comment on this text").value).toBe("");
    await pick(R);
    const back = input(el, "Comment on this rectangle");
    expect(back.disabled).toBe(false);
    if (outcome === "confirmed") expect(back.value).toBe("");
    else {
      expect(back.value).toBe("Keep my review note");
      expect(el.textContent).toContain("Your draft was kept");
      expect(update).toHaveBeenCalledTimes(1);
      await key(back, "Enter");
      expect(update).toHaveBeenCalledTimes(2);
      expect(back.value).toBe("");
    }
  });

  it("settles a hidden pending comment without reopening or replaying it, and clears private drafts on scope changes", async () => {
    const board = {};
    const { el, props, room, emit } = mount({ shown: false, draftScope: board });
    const update = vi.mocked(room.update);
    const show = (shown: boolean, changes: Partial<ReviewPanelProps> = {}) =>
      act(() => render(<ReviewPanel {...props} shown={shown} {...changes} />, el));
    const compose = () => input(el, "Comment on this rectangle");
    expect(room.subscribe).not.toHaveBeenCalled();
    await show(true);
    expect(room.subscribe).toHaveBeenCalledTimes(2);
    update.mockImplementationOnce(async (id, value) => ({ id, value, seq: 1.5, by: ME.id, at: 1, pending: true }));
    await typeIn(compose(), "One review comment");
    await key(compose(), "Enter");
    const [id, value] = must(update.mock.calls[0]);
    const reads = vi.mocked(room.get).mock.calls.length;
    await show(false);
    expect(el.querySelector("textarea")).toBeNull();
    expect(room.subscribe).toHaveBeenCalledTimes(2);
    await act(() => emit("change", { entries: [{ id, value, seq: 2, by: ME.id, at: 1 }], removed: [] }));
    await show(true);
    expect(compose().value).toBe("");
    expect(update).toHaveBeenCalledTimes(1);
    expect(room.get).toHaveBeenCalledTimes(reads);
    expect(room.subscribe).toHaveBeenCalledTimes(2);
    await typeIn(compose(), "Draft for earlier board");
    const nextBoard = {};
    await show(false, { draftScope: nextBoard });
    expect(room.subscribe).toHaveBeenCalledTimes(2);
    await show(true, { draftScope: nextBoard });
    expect(compose().value).toBe("");
    await typeIn(compose(), "Draft for earlier author");
    await show(true, { draftScope: nextBoard, me: { id: "usr_other", name: "Other" } });
    expect(compose().value).toBe("");
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("keeps Inspect drafts and pending replies tied to the selected shape", async () => {
    const { el, props, room } = mount();
    const update = vi.mocked(room.update);
    let refuse!: (why: Error) => void;
    const reply = new Promise<never>((_, reject) => { refuse = reject; });
    update.mockReturnValueOnce(reply);
    const pick = (shape: ShapeId) => act(() => render(<ReviewPanel {...props} selection={[shape]} />, el));
    await typeIn(input(el, "Comment on this rectangle"), "Rectangle only");
    await key(input(el, "Comment on this rectangle"), "Enter");
    await pick(T);
    const second = input(el, "Comment on this text");
    expect(second.value).toBe("");
    await typeIn(second, "Text only");
    await pick(R);
    const first = input(el, "Comment on this rectangle");
    expect(first.value).toBe("Rectangle only");
    expect(first.disabled).toBe(true);
    await key(first, "Enter");
    expect(update).toHaveBeenCalledTimes(1);
    await pick(T);
    await act(async () => { refuse(new Error("Rectangle request was refused")); await reply.catch(() => {}); });
    expect(el.textContent).not.toContain("Rectangle request was refused");
    expect(input(el, "Comment on this text").value).toBe("Text only");
    await key(input(el, "Comment on this text"), "Enter");
    expect(update).toHaveBeenLastCalledWith(expect.stringMatching(/^t:/), expect.objectContaining({ shape: T, text: "Text only" }));
    await pick(R);
    expect(input(el, "Comment on this rectangle").value).toBe("Rectangle only");
    expect(el.textContent).toContain("Rectangle request was refused");
  });

  it("lists the threads pinned here, and needs a frame to add one", async () => {
    const thread = newThread(F, { id: "usr_jq", name: "Jason" }, "Try a warmer greeting here", 1, T);
    const views: ThreadView[] = [{ id: "t:aaaaaaaaaaaa" as ThreadId, value: thread, replies: [], orphan: false }];
    const { el, props } = mount({ selection: [T], threads: views });
    expect(el.textContent).toContain("1 open thread");
    expect(el.textContent).toContain("Try a warmer greeting here");
    const reply = [...el.querySelectorAll("button")].find((b) => b.textContent === "Reply in Comments");
    await act(async () => { reply?.click(); });
    expect(props.onOpenComments).toHaveBeenCalledWith(F, reply);
    render(null, el);
    const loose = mount({ selection: [LOOSE], frame: null });
    expect(loose.el.textContent).toContain("Put this shape in a frame to comment on it.");
    expect(loose.el.querySelector('[aria-label^="Comment on this"]')).toBeNull();
  });
});

it.each([
  { selected: T, label: "Text", partial: "途中", final: "完成した文字", patch: { text: "完成した文字" } },
  { selected: R, label: "Width in pixels", partial: "20", final: "240", patch: { w: 240 } },
])("keeps unfinished input private when Inspect's $label loses focus", async ({ selected, label, partial, final, patch }) => {
  const { el, writes } = mount({ selection: [selected] });
  const field = input(el, label);
  await act(() => {
    field.focus();
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  });
  await typeIn(field, partial);
  await act(() => { field.blur(); });
  expect(writes).toEqual([]);
  expect(field.value).toBe(partial);
  await act(() => { field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
  await typeIn(field, final);
  await blur(field);
  expect(writes).toEqual([[{ op: "update", id: selected, patch }]]);
});

describe("Inspect: line style", () => {
  const C1 = "c1:11" as ShapeId, C2 = "c1:12" as ShapeId, C3 = "c1:13" as ShapeId;
  const wire = (o: Partial<Connector> = {}): Connector => ({
    kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 50, y: 50 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent", ...o,
  });
  const wires: Doc = new Map<ShapeId, Shape | Connector>([...(doc as Map<ShapeId, Shape>), [C1, wire()], [C2, wire({ line: "dashed" })], [C3, wire({ line: "thick" })]]);
  const style = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="tablist"][aria-label^="Line style"]');
  const choose = async (el: HTMLElement, label: string) => {
    const b = [...must(style(el)).querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === label);
    await act(async () => { must(b).click(); });
  };
  const keysOf = (d: Doc, id: ShapeId) => Object.keys(must(d.get(id)));

  it("sets Dashed and then Plain on one connector; Plain stores no line key", async () => {
    let cur: Doc = wires;
    const { el, writes } = mount({ doc: cur, selection: [C1] });
    expect([...must(style(el)).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Plain", "Dashed", "Thick"]);
    expect(must(must(style(el)).querySelector('[aria-selected="true"]')).textContent).toBe("Plain");
    await choose(el, "Dashed");
    expect(writes.at(-1)).toEqual([{ op: "update", id: C1, patch: { line: "dashed" } }]);
    cur = transact(cur, must(writes.at(-1))).doc;
    expect((cur.get(C1) as Connector).line).toBe("dashed");
    render(null, el);
    const again = mount({ doc: cur, selection: [C1] });
    expect(must(must(style(again.el)).querySelector('[aria-selected="true"]')).textContent).toBe("Dashed");
    await choose(again.el, "Plain");
    cur = transact(cur, must(again.writes.at(-1))).doc;
    expect(keysOf(cur, C1)).not.toContain("line");
    expect(validShape(C1, cur.get(C1))).toBeNull();
  });

  it("sets Thick on several mixed connectors in one write; one Undo restores every one exactly", async () => {
    const { el, writes } = mount({ doc: wires, selection: [C1, C2, C3], frame: null });
    expect(must(style(el)).getAttribute("aria-label")).toBe("Line style, mixed");
    expect(must(style(el)).querySelector('[aria-selected="true"]')).toBeNull();
    expect(el.textContent).not.toContain("Route"); // Route, Start and End stay a one-connector control
    await choose(el, "Thick");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual([{ op: "update", id: C1, patch: { line: "thick" } }, { op: "update", id: C2, patch: { line: "thick" } }]);
    const t = transact(wires, must(writes[0]));
    for (const id of [C1, C2, C3]) expect((t.doc.get(id) as Connector).line).toBe("thick");
    const undone = must(stepHistory(record(emptyHistory(), t.inverse), t.doc, "undo"));
    expect(undone.doc.get(C1)).toEqual(wires.get(C1));
    expect(undone.doc.get(C2)).toEqual(wires.get(C2));
    expect(keysOf(undone.doc, C1)).toEqual(keysOf(wires, C1)); // absent again, not `line: undefined`
    expect(undone.doc.get(C3)).toBe(wires.get(C3));
  });

  it("shows the shared style when the selected connectors agree", () => {
    const { el } = mount({ doc: wires, selection: [C2, C2], frame: null });
    expect(must(style(el)).getAttribute("aria-label")).toBe("Line style");
  });

  it("does not let a view-only member change it", async () => {
    const { el, writes } = mount({ doc: wires, selection: [C1], readOnly: true, comments: { room: null, readOnly: true, full: false } });
    await choose(el, "Thick");
    expect(writes).toEqual([]);
  });
});

it("keeps a refused width edit for an explicit retry without retrying on blur", async () => {
  const onWrite = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  const { el } = mount({ onWrite });
  const width = input(el, "Width in pixels");
  width.focus();
  await typeIn(width, "275");
  await key(width, "Enter");
  expect(onWrite).toHaveBeenCalledExactlyOnceWith([{ op: "update", id: R, patch: { w: 275 } }]);
  expect(el.textContent).toContain("Width: Could not save.");
  expect(width.value).toBe("275");
  await blur(width);
  expect(onWrite).toHaveBeenCalledTimes(1);
  await key(width, "Enter");
  expect(onWrite).toHaveBeenCalledTimes(2);
  expect(onWrite).toHaveBeenLastCalledWith([{ op: "update", id: R, patch: { w: 275 } }]);
  expect(el.textContent).not.toContain("Width: Could not save.");
  onWrite.mockReturnValueOnce(false);
  await typeIn(width, "300");
  await key(width, "Enter");
  expect(el.textContent).toContain("Width: Could not save.");
  await key(width, "Escape");
  expect(width.value).toBe("100");
  expect(el.textContent).not.toContain("Width: Could not save.");
});

it("keeps a refused shape label until Retry or Escape", async () => {
  const onWrite = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true).mockReturnValueOnce(false);
  const { el } = mount({ selection: [T], onWrite });
  const field = input(el, "Text");
  const retry = () => [...el.querySelectorAll("button")].find(b => b.textContent === "Retry text edit");
  const refusal = () => el.querySelector('[role="status"].review-hint');
  await typeIn(field, "Review label");
  await blur(field);
  expect(field.value).toBe("Review label");
  expect(retry()).toBeDefined();
  expect(refusal()?.textContent).toBe("Could not save this text edit. Your edit was kept.");
  expect(field.getAttribute("aria-describedby")).toBe(refusal()?.id);
  expect(onWrite).toHaveBeenCalledExactlyOnceWith([{ op: "update", id: T, patch: { text: "Review label" } }]);
  await blur(field);
  expect(onWrite).toHaveBeenCalledTimes(1);
  await act(() => retry()?.click());
  expect(onWrite).toHaveBeenCalledTimes(2);
  expect(onWrite).toHaveBeenLastCalledWith([{ op: "update", id: T, patch: { text: "Review label" } }]);
  expect(retry()).toBeUndefined();
  expect(refusal()).toBeNull();
  expect(field.getAttribute("aria-describedby")).toBeNull();
  await typeIn(field, "Discard me");
  await blur(field);
  expect(retry()).toBeDefined();
  expect(refusal()?.textContent).toBe("Could not save this text edit. Your edit was kept.");
  expect(field.getAttribute("aria-describedby")).toBe(refusal()?.id);
  await key(field, "Escape");
  expect(field.value).toBe("Good morning");
  expect(retry()).toBeUndefined();
  expect(refusal()).toBeNull();
  expect(field.getAttribute("aria-describedby")).toBeNull();
  expect(onWrite).toHaveBeenCalledTimes(3);
});
