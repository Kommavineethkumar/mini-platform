import { describe, expect, it } from "vitest";
import { SELECTION_MAX, installSelection, makeSelection, readDomSelection, selectionPayload } from "../src/selection";
import type { Bridge } from "../src/bridge";

const fakeBridge = () => { const posts: { type: string; payload: Record<string, unknown> }[] = []; return { posts, bridge: { post: (type: string, payload: Record<string, unknown> = {}) => { posts.push({ type, payload }); } } as unknown as Bridge }; };
const box = { x: 10, y: 20, width: 30, height: 40 };

describe("selectionPayload", () => {
  it("trims and cuts the text", () => {
    expect(selectionPayload({ text: "  hi  " })).toEqual({ text: "hi" });
    expect((selectionPayload({ text: "a".repeat(SELECTION_MAX + 50) }).text as string).length).toBe(SELECTION_MAX);
  });
  it("reads empty, whitespace and null as cleared", () => {
    expect(selectionPayload(null)).toEqual({ text: "" });
    expect(selectionPayload({ text: "   ", rect: { x: 1, y: 1, w: 1, h: 1 }, editable: true })).toEqual({ text: "" });
  });
  it("keeps a sane rect and drops a bad one", () => {
    expect(selectionPayload({ text: "a", rect: { x: 1, y: 2, w: 3, h: 4 }, editable: true })).toEqual({ text: "a", rect: { x: 1, y: 2, w: 3, h: 4 }, editable: true });
    expect(selectionPayload({ text: "a", rect: { x: NaN, y: 2, w: 3, h: 4 } })).toEqual({ text: "a" });
    expect(selectionPayload({ text: "a", rect: { x: 1, y: 2, w: -1, h: 4 } })).toEqual({ text: "a" });
  });
  it("says the app can answer for the words only with words to answer for", () => {
    expect(selectionPayload({ text: "a", whereFrom: true })).toEqual({ text: "a", whereFrom: true });
    expect(selectionPayload({ text: "", whereFrom: true })).toEqual({ text: "" });
    expect(selectionPayload({ text: "a", whereFrom: true, private: true })).toEqual({ text: "", private: true });
    expect(selectionPayload({ text: "a", addTo: { name: " Harbour\nnotes ", shared: true } })).toEqual({ text: "a", addTo: { name: "Harbour notes", shared: true } });
    expect(selectionPayload({ text: "a", addTo: { name: "  " } })).toEqual({ text: "a" });
    expect(selectionPayload({ text: "a", addTo: { name: "Harbour" }, private: true })).toEqual({ text: "", private: true });
  });
  it("never sends the text of a private selection", () => {
    expect(selectionPayload({ text: "secret", rect: { x: 1, y: 2, w: 3, h: 4 }, url: "https://a.example", private: true })).toEqual({ text: "", private: true });
  });
});

describe("reportSelection", () => {
  it("posts once for identical consecutive reports and once for cleared", () => {
    const { posts, bridge } = fakeBridge();
    const ui = makeSelection(bridge);
    ui.reportSelection({ text: "a" });
    ui.reportSelection({ text: "a" });
    ui.reportSelection(null);
    ui.reportSelection({ text: "" });
    ui.reportSelection({ text: "b", url: "https://x.example", title: "X" });
    expect(posts.map((p) => p.payload)).toEqual([{ text: "a" }, { text: "" }, { text: "b", url: "https://x.example", title: "X" }]);
    expect(posts.every((p) => p.type === "selection")).toBe(true);
  });
  it("sends only the fact for private content", () => {
    const { posts, bridge } = fakeBridge();
    makeSelection(bridge).reportSelection({ text: "secret", private: true });
    expect(posts).toEqual([{ type: "selection", payload: { text: "", private: true } }]);
  });
});

describe("readDomSelection", () => {
  const field = (type: string, value: string, a: number, b: number) => ({ tagName: "INPUT", type, value, selectionStart: a, selectionEnd: b, getBoundingClientRect: () => box });
  const docWith = (active: unknown, sel?: unknown) => ({ activeElement: active, getSelection: () => sel ?? null }) as unknown as Document;
  it("reads an input by its selection range, with the element's rect", () => {
    expect(readDomSelection(docWith(field("text", "hello world", 6, 11)))).toEqual({ text: "world", rect: { x: 10, y: 20, w: 30, h: 40 }, editable: true });
  });
  it("never reads a password field", () => {
    expect(readDomSelection(docWith(field("password", "hunter2", 0, 7)))).toEqual({ text: "" });
  });
  it("reads a collapsed input as cleared", () => {
    expect(readDomSelection(docWith(field("text", "abc", 1, 1)))).toEqual({ text: "" });
  });
  it("reads a range selection, and editable from a contenteditable ancestor", () => {
    const el = { nodeType: 1, closest: (s: string) => (s.includes("contenteditable") ? el : null) };
    const sel = { rangeCount: 1, isCollapsed: false, toString: () => " picked ", anchorNode: el, getRangeAt: () => ({ getBoundingClientRect: () => box }) };
    expect(readDomSelection(docWith(null, sel))).toEqual({ text: " picked ", rect: { x: 10, y: 20, w: 30, h: 40 }, editable: true });
  });
});

describe("installSelection", () => {
  it("does nothing without a document", () => {
    const { bridge } = fakeBridge();
    expect(() => installSelection(bridge, undefined)()).not.toThrow();
  });
  it("reports on mouseup, stops after dispose", () => {
    const { posts, bridge } = fakeBridge();
    const handlers = new Map<string, () => void>();
    const doc = {
      activeElement: null,
      defaultView: { addEventListener() {}, removeEventListener() {} },
      addEventListener: (t: string, f: () => void) => { handlers.set(t, f); },
      removeEventListener: (t: string) => { handlers.delete(t); },
      getSelection: () => ({ rangeCount: 1, isCollapsed: false, toString: () => "hey", anchorNode: { nodeType: 1, closest: () => null }, getRangeAt: () => ({ getBoundingClientRect: () => box }) }),
    } as unknown as Document;
    const stop = installSelection(bridge, doc);
    handlers.get("mouseup")?.();
    expect(posts.map((p) => p.payload)).toEqual([{ text: "hey", rect: { x: 10, y: 20, w: 30, h: 40 } }]);
    stop();
    expect(handlers.size).toBe(0);
  });
  it("reports the same text again when it was cleared and re-selected faster than the wait", () => {
    const { posts, bridge } = fakeBridge();
    const handlers = new Map<string, () => void>();
    let collapsed = false;
    const doc = {
      activeElement: null,
      defaultView: { addEventListener() {}, removeEventListener() {} },
      addEventListener: (t: string, f: () => void) => { handlers.set(t, f); },
      removeEventListener: (t: string) => { handlers.delete(t); },
      getSelection: () => ({ rangeCount: 1, isCollapsed: collapsed, toString: () => "hey", anchorNode: { nodeType: 1, closest: () => null }, getRangeAt: () => ({ getBoundingClientRect: () => box }) }),
    } as unknown as Document;
    const stop = installSelection(bridge, doc);
    handlers.get("mouseup")?.();
    // A double-click on the same word: the press collapses the selection, the release selects the word again.
    collapsed = true; handlers.get("selectionchange")?.();
    collapsed = false; handlers.get("selectionchange")?.();
    handlers.get("mouseup")?.();
    expect(posts.map((p) => p.payload.text)).toEqual(["hey", "", "hey"]);
    // An unchanged selection is still reported once only.
    handlers.get("mouseup")?.();
    expect(posts).toHaveLength(3);
    stop();
  });
  it("leaves alone a name an app selected whole to be typed over, until the person selects in it", () => {
    const { posts, bridge } = fakeBridge();
    const handlers = new Map<string, (e?: unknown) => void>();
    const field = { tagName: "INPUT", type: "text", value: "Trip plan", selectionStart: 0, selectionEnd: 9, getBoundingClientRect: () => box };
    const doc = {
      activeElement: field,
      defaultView: { addEventListener() {}, removeEventListener() {} },
      addEventListener: (t: string, f: () => void) => { handlers.set(t, f); },
      removeEventListener: (t: string) => { handlers.delete(t); },
    } as unknown as Document;
    const said = () => posts.map((p) => p.payload.text).filter(Boolean);
    const stop = installSelection(bridge, doc);
    // F2 opened the field: it got the keyboard with its name selected, and the key came up.
    handlers.get("focusin")?.();
    handlers.get("keyup")?.();
    expect(said()).toEqual([]);
    // A file's name is selected without its ending ("Trip" of "Trip plan" here), and that is no more the person's doing.
    field.selectionEnd = 4;
    handlers.get("selectionchange")?.();
    handlers.get("keyup")?.();
    expect(said()).toEqual([]);
    // A word of it is the person's own choice; so is all of it, once they ask for it.
    field.selectionEnd = 4;
    handlers.get("mouseup")?.();
    expect(said()).toEqual(["Trip"]);
    handlers.get("focusin")?.();
    field.selectionEnd = 9;
    handlers.get("keydown")?.({ key: "a", ctrlKey: true });
    handlers.get("keyup")?.();
    expect(said()).toEqual(["Trip", "Trip plan"]);
    stop();
  });
  it("Escape dismisses the selection until it changes or is made again", () => {
    const { posts, bridge } = fakeBridge();
    const handlers = new Map<string, (e?: unknown) => void>();
    let collapsed = false, text = "hey";
    const doc = {
      activeElement: null,
      defaultView: { addEventListener() {}, removeEventListener() {} },
      addEventListener: (t: string, f: () => void) => { handlers.set(t, f); },
      removeEventListener: (t: string) => { handlers.delete(t); },
      getSelection: () => ({ rangeCount: 1, isCollapsed: collapsed, toString: () => text, anchorNode: { nodeType: 1, closest: () => null }, getRangeAt: () => ({ getBoundingClientRect: () => box }) }),
    } as unknown as Document;
    const stop = installSelection(bridge, doc);
    const texts = () => posts.map((p) => p.payload.text);
    handlers.get("mouseup")?.();
    handlers.get("keydown")?.({ key: "a" });
    expect(texts()).toEqual(["hey"]);
    handlers.get("keydown")?.({ key: "Escape" });
    handlers.get("keyup")?.();
    handlers.get("mouseup")?.();
    expect(texts()).toEqual(["hey", ""]);
    // Selected again after going away: offered again.
    collapsed = true; handlers.get("selectionchange")?.();
    collapsed = false; handlers.get("mouseup")?.();
    expect(texts()).toEqual(["hey", "", "hey"]);
    // Dismissed, then extended to different text: offered again.
    handlers.get("keydown")?.({ key: "Escape" });
    text = "hey you"; handlers.get("keyup")?.();
    expect(texts()).toEqual(["hey", "", "hey", "", "hey you"]);
    // Dismissed, then double-clicked so fast that no collapse was seen: offered again. A single click is not.
    handlers.get("keydown")?.({ key: "Escape" });
    handlers.get("mousedown")?.({ detail: 1 }); handlers.get("mouseup")?.();
    expect(texts()).toHaveLength(6);
    handlers.get("mousedown")?.({ detail: 2 }); handlers.get("mouseup")?.();
    expect(texts().slice(5)).toEqual(["", "hey you"]);
    stop();
    expect(handlers.size).toBe(0);
  });
});
