// @vitest-environment happy-dom
// Review round's Inspect panel: edit the selected shape (number fields, text, colours), read-only members cannot, and a
// comment written here is a thread in the comments room pinned to the shape and filed under its frame.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ReviewPanel, type ReviewPanelProps } from "../src/ReviewPanel";
import { newThread, type Thread, type ThreadId, type ThreadView } from "../src/feedback";
import type { Doc, DocOp, BoxShape as Shape, ShapeId } from "../src/model";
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
const ME = { id: "usr_me", name: "Me" };

let host: HTMLElement | null = null;
afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } });

function mount(o: Partial<ReviewPanelProps> = {}) {
  const writes: DocOp[][] = [];
  const room = { update: vi.fn(async () => ({ pending: false })) } as unknown as FeedbackRoom;
  const props: ReviewPanelProps = {
    doc, selection: [R], readOnly: false, onWrite: (ops) => { writes.push(ops); return ops.length > 0; },
    frame: F, frameName: () => "Frame 1", threads: [], comments: { room, readOnly: false, full: false }, me: ME,
    onOpenComments: vi.fn(), onClose: vi.fn(), ...o,
  };
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  act(() => { render(<ReviewPanel {...props} />, el); });
  return { el, writes, room, props };
}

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

  it("writes a typed width once on Enter, not again on the blur that follows", async () => {
    const { el, writes } = mount();
    const w = input(el, "Width in pixels") as HTMLInputElement;
    expect(w.value).toBe("100");
    await typeIn(w, "240");
    await key(w, "Enter");
    await blur(w);
    expect(writes).toEqual([[{ op: "update", id: R, patch: { w: 240 } }]]);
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
    await act(async () => { red!.click(); });
    expect(two.writes.at(-1)).toEqual([{ op: "update", id: R, patch: { fill: "danger" } }, { op: "update", id: LOOSE, patch: { fill: "danger" } }]);
  });

  it("lets a view-only member look but not edit", () => {
    const { el } = mount({ readOnly: true, comments: { room: null, readOnly: true, full: false } });
    expect(el.textContent).toContain("view only");
    expect((input(el, "Width in pixels") as HTMLInputElement).disabled).toBe(true);
    expect(el.querySelector('[aria-label^="Comment on this"]')).toBeNull();
  });
});

describe("comments pinned in Inspect", () => {
  it("pins a new comment to the shape, filed under its frame", async () => {
    const { el, room } = mount();
    const box = input(el, "Comment on this rectangle");
    await typeIn(box, "Make this the primary button");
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
    await act(async () => { reply!.click(); });
    expect(props.onOpenComments).toHaveBeenCalledWith(F);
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
