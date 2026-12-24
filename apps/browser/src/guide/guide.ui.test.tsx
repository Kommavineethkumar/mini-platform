import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openView = vi.fn(), release = vi.fn(), occlude = vi.fn(() => release);
const cap = vi.fn(async (_c: string, _op: string, a: { action: string; input: { name?: string } }): Promise<unknown> => ({ status: "ok", output: a.action === "notes.create.v1" ? { id: "n_7" } : { path: `Pictures/${a.input.name}`, name: a.input.name, bytes: 3 } }));
vi.mock("../mini", () => ({ mini: { cap, intents: { send: vi.fn() }, ui: { toastError: vi.fn(), openView }, kv: { get: vi.fn(), set: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));
vi.mock("../pages", async () => {
  const { signal } = await import("@preact/signals");
  return { capturePageRect: vi.fn(), evalIn: vi.fn(async () => null), pageContainerRect: vi.fn(), pages: signal({}), cover: signal(false), visible: signal(true), onPageClosed: vi.fn() };
});
// There is no canvas here: what is drawn is checked by eye and in the markup's own tests.
vi.mock("../markup/draw", () => ({ flatten: () => null, pngOf: async () => null, fitted: async () => ({ picture: { mediaType: "image/png", data: "UElD" }, shrunk: false }) }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../tabActions", () => ({ activate: vi.fn() }));
vi.mock("../shell", () => ({ occlude, occlusionReady: () => null, occlusionHolders: () => [] }));

const S = await import("../state");
const L = await import("./live");
const { startHistory } = await import("../markup/model");
const { GuideBar } = await import("./GuideBar");
const { GuideEditor } = await import("./GuideEditor");

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };
const area = { x: 0, y: 0, w: 1000, h: 600 }, part = { x: 0, y: 40, w: 600, h: 360 };
const word = (t: string, x: number, y: number) => ({ t, r: { x, y, w: 60, h: 16 }, block: 1, gap: true });
const shot = (id: string) => ({ id, doc: "d", from: 0, to: 1, n: 1, area, src: "data:image/png;base64,UElD", img: { naturalWidth: 1000, naturalHeight: 600 } as HTMLImageElement, words: [word("Rosa", 100, 500), word("Marsh", 165, 500)], fields: [], details: [] });
const step = (id: string, text: string) => ({ id, text, shot: `s-${id}`, part, doc: { cut: part, shown: [], marks: [{ id: `${id}:c`, kind: "cover" as const, rect: { x: 400, y: 60, w: 120, h: 20 }, found: "email:1" }, { id: "ring", kind: "box" as const, rect: { x: 100, y: 200, w: 90, h: 40 }, note: "" }] } });
const did = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `${i}`, kind: i ? "press" as const : "open" as const, text: i ? `Press “${i}”` : "Open hall.example", times: 1, at: 0, last: 0 }));
let root: HTMLDivElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const show = async (by: Record<string, unknown>) => {
  await act(async () => {
    L.guide.value = { id: "g", tabId: "t1", phase: "edit", from: { url: "https://hall.example/", title: "Hall" }, did: [], shots: { "s-a": shot("s-a"), "s-b": shot("s-b") },
      history: startHistory({ title: "How to book a room", steps: [step("a", "Press “Book”"), step("b", "Press “Send”")] }), ...by } as never;
    render(h("div", {}, h(GuideBar, {}), h(GuideEditor, {})), root);
  });
  await settle();
};
const all = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
const named = (text: string) => must(all().find((b) => b.textContent?.startsWith(text) || b.getAttribute("aria-label") === text));
const press = async (text: string) => { await act(async () => { named(text).click(); }); await settle(); };
const key = async (k: string, on: Element, init: KeyboardEventInit = {}) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await settle(); };
const now = () => must(L.editing());
const lines = () => [...root.querySelectorAll<HTMLTextAreaElement>(".gd-text")];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); S.tabs.value = { tabs: [{ id: "t1", url: "https://hall.example/", title: "Hall", private: false, lastActive: 1 } as never, { id: "t2", url: "https://b.example/", title: "B", private: false, lastActive: 1 } as never], groups: [], activeId: "t1", rev: 0 }; cap.mockClear(); openView.mockClear(); });
afterEach(async () => { await act(async () => { L.drop(); render(null, root); }); root.remove(); document.querySelectorAll("[data-mini-overlays],.mini-dialog").forEach((e) => { e.remove(); }); });

describe("the bar", () => {
  it("says how far it is, shows only with its own tab, and Finish waits for a first press", async () => {
    await show({ phase: "recording", did: did(1) });
    expect(root.textContent).toContain("1 step"); expect(root.textContent).toContain("What you type is never kept");
    expect((named("Finish") as HTMLButtonElement).disabled).toBe(true);
    await show({ phase: "recording", did: did(3) });
    expect(root.querySelector(".gd-rec")?.textContent).toMatch(/3 steps.*Press “2”/); expect((named("Finish") as HTMLButtonElement).disabled).toBe(false);
    await press("Pause"); expect(L.guide.peek()?.phase).toBe("paused");
    await act(async () => { S.tabs.value = { ...S.tabs.value, activeId: "t2" }; }); expect(root.querySelector(".gd-rec")).toBeNull();
  });
  it("asks before it drops steps, and not when there are none", async () => {
    await show({ phase: "recording", did: did(3) });
    await press("Stop and drop this guide"); expect(document.body.textContent).toContain("Drop this guide with 3 steps?");
    await press("Keep making it"); expect(L.guide.peek()).not.toBeNull();
    await press("Stop and drop this guide"); await press("Drop the guide"); expect(L.guide.peek()).toBeNull();
    await show({ phase: "recording", did: did(1) }); await press("Stop and drop this guide"); expect(L.guide.peek()).toBeNull();
  });
});

describe("the editor", () => {
  it("starts in the name, and Enter goes down the steps", async () => {
    await show({});
    const title = must(root.querySelector<HTMLTextAreaElement>(".gd-title")); expect(document.activeElement).toBe(title);
    await key("Enter", title); expect(document.activeElement).toBe(lines()[0]);
    await key("Enter", must(lines()[0])); expect(document.activeElement).toBe(lines()[1]);
    await act(async () => { const l = must(lines()[1]); l.value = "Press Send\nnow"; l.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(now().steps[1]?.text).toBe("Press Send now");
    expect(root.textContent).toContain("2 places covered. Mini can’t tell names");
  });
  it("moves, joins and deletes a step, each one press of Undo away", async () => {
    await show({});
    await key("ArrowDown", must(lines()[0]), { altKey: true }); expect(now().steps.map((s) => s.id)).toEqual(["b", "a"]);
    await press("Undo"); expect(now().steps.map((s) => s.id)).toEqual(["a", "b"]);
    await press("More for step 2"); await press("Join with the step above"); expect(now().steps.map((s) => s.text)).toEqual(["Press “Book”, then press “Send”"]);
    await press("Undo"); await press("More for step 1"); expect(all().some((b) => b.textContent?.startsWith("Move up"))).toBe(false);
    await press("Delete this step"); expect(now().steps.map((s) => s.id)).toEqual(["b"]);
    await press("More for step 1"); await press("Leave out the picture"); expect(root.querySelector(".gd-fig")).toBeNull();
    await press("More for step 1"); await press("Delete this step"); expect(root.textContent).toContain("No steps are left"); expect((named("Save to Notes") as HTMLButtonElement).disabled).toBe(true);
    await press("Bring the last one back"); expect(now().steps).toHaveLength(1);
  });
  it("shows the whole view in one press, and the part again", async () => {
    await show({});
    await press("Whole view"); expect(now().steps[0]?.doc.cut).toBeNull();
    await press("Closer"); expect(now().steps[0]?.doc.cut).toEqual(part);
  });
  it("a detail can be uncovered in its picture, and the ring stays one", async () => {
    await show({});
    await press("Covers and crop");
    const large = must(root.querySelector<HTMLElement>(".gd-large")); expect(large.querySelector(".mkp-badge")).toBeNull();
    await act(async () => { must(large.querySelector<SVGElement>("[aria-label='A covered place']")).focus(); }); await press("Uncover this place");
    await key("r", large); await key("Enter", large); await key("Escape", large); await key("Escape", large); await key("Escape", large);
    expect(root.querySelector(".gd-large")).toBeNull();
    expect(now().steps[0]?.doc.marks.map((m) => m.kind)).toEqual(["box"]); expect(now().steps[0]?.doc.shown).toEqual(["email:1"]); expect(now().steps[1]?.doc.marks).toHaveLength(2);
  });
  it("saves, then offers the note and not a second one, until something changes", async () => {
    await show({});
    await press("Save to Notes");
    expect(cap.mock.calls.map((c) => c[2].action)).toEqual(["files.picture.keep.v1", "files.picture.keep.v1", "notes.create.v1"]);
    expect(root.querySelector(".gd-said")?.textContent).toBe("Saved in Notes");
    await press("Open the note"); expect(openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.notes", params: { noteId: "n_7", mode: "preview" } }));
    await press("Whole view"); expect(named("Save to Notes")).toBeTruthy();
  });
  it("Escape leaves the text first, then asks", async () => {
    await show({});
    const title = must(root.querySelector(".gd-title")), at = must(root.querySelector(".gd"));
    await key("Escape", title); expect(document.activeElement).toBe(at); expect(document.body.textContent).not.toContain("Leave without saving");
    await key("Escape", at); expect(document.body.textContent).toContain("Leave without saving the guide?");
    await press("Leave and drop it"); expect(L.guide.peek()).toBeNull(); expect(release).toHaveBeenCalled();
  });
  it("stays when its tab is gone, over the one in front", async () => { await show({ tabId: null, why: L.CLOSED }); await act(async () => { S.tabs.value = { ...S.tabs.value, activeId: "t2" }; }); expect(root.querySelector(".gd")?.textContent).toContain(L.CLOSED); });
});
