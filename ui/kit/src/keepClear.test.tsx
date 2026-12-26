// @vitest-environment happy-dom
// The message box is reported to Mini, so a request for approval shows above it, never over what is typed or Send (./keepClear.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { ToastStack } from "./toasts";
import { useFootClear, useKeepAllClear, useKeepClear, type KeepClearUi } from "./keepClear";

let root: HTMLElement, frames: FrameRequestCallback[];
const boxes = new Map<string, { left: number; top: number; width: number; height: number }>();
const flush = () => act(() => { for (const f of frames.splice(0)) f(0); });
const Box = ({ id, ui }: { id: string; ui: KeepClearUi }) => {
  const ref = useRef<HTMLDivElement>(null);
  useKeepClear(ui, () => ref.current);
  return <div id={id} ref={ref} />;
};
const ui = () => { const keepClear = vi.fn(); return { ui: { keepClear } as unknown as KeepClearUi, keepClear }; };

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return (boxes.get(this.id) ?? { left: 0, top: 0, width: 0, height: 0 }) as DOMRect; });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); boxes.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("says where the box is, again when a draft makes it taller, and lets go when it is gone", () => {
  const m = ui();
  boxes.set("a", { left: 122, top: 712, width: 760, height: 90 });
  act(() => render(<Box id="a" ui={m.ui} />, root)); flush();
  expect(m.keepClear.mock.lastCall).toEqual([[{ x: 122, y: 712, w: 760, h: 90 }]]);
  act(() => render(<Box id="a" ui={m.ui} />, root)); flush();
  expect(m.keepClear).toHaveBeenCalledTimes(1); // nothing moved: nothing said
  boxes.set("a", { left: 122, top: 560, width: 760, height: 242 });
  window.dispatchEvent(new Event("resize")); flush();
  expect(m.keepClear.mock.lastCall).toEqual([[{ x: 122, y: 560, w: 760, h: 242 }]]);
  act(() => render(null, root)); flush();
  expect(m.keepClear.mock.lastCall).toEqual([null]);
});
it("a side chat's box counts beside the chat's own, and closing it leaves the other", () => {
  const m = ui();
  boxes.set("a", { left: 0, top: 700, width: 500, height: 90 }); boxes.set("b", { left: 520, top: 650, width: 300, height: 140 });
  act(() => render(<><Box id="a" ui={m.ui} /><Box id="b" ui={m.ui} /></>, root)); flush();
  expect(m.keepClear.mock.lastCall?.[0]).toHaveLength(2);
  act(() => render(<Box id="a" ui={m.ui} />, root)); flush();
  expect(m.keepClear.mock.lastCall).toEqual([[{ x: 0, y: 700, w: 500, h: 90 }]]);
});
it("an older Mini without the call is left alone", () => {
  expect(() => { act(() => render(<Box id="a" ui={{} as KeepClearUi} />, root)); flush(); }).not.toThrow();
});

it("says where a sheet rests once it has slid in", () => {
  const m = ui();
  boxes.set("foot", { left: 1440, top: 800, width: 520, height: 50 });
  act(() => render(<Box id="foot" ui={m.ui} />, root));
  flush();
  boxes.set("foot", { left: 907, top: 800, width: 520, height: 50 });
  window.dispatchEvent(new Event("animationend"));
  flush();
  expect(m.keepClear.mock.lastCall).toEqual([[{ x: 907, y: 800, w: 520, h: 50 }]]);
});

it("asks for the whole view while a show is on, and does without a host that is not there", () => {
  const m = ui();
  const Show = ({ of }: { of: () => KeepClearUi }) => { useKeepAllClear(of); return null; };
  act(() => render(<Show of={() => m.ui} />, root));
  expect(m.keepClear.mock.calls).toEqual([[[{ x: 0, y: 0, w: 32768, h: 32768 }]]]);
  act(() => render(null, root));
  expect(m.keepClear.mock.lastCall).toEqual([null]);
  expect(() => act(() => render(<Show of={() => { throw new Error("not ready"); }} />, root))).not.toThrow();
});

it("a message in an app is said, so Mini's own notice does not lie over its Undo, and is let go with it", () => {
  const say = vi.fn();
  vi.stubGlobal("parent", { postMessage: say });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return (this.matches(".mini-toast") ? { left: 300, top: 740, width: 420, height: 44 } : { left: 0, top: 0, width: 0, height: 0 }) as DOMRect; });
  const items = [{ id: 1, text: "Added 2 people", actions: [{ label: "Undo", run: () => {} }] }];
  act(() => render(<ToastStack items={items} onDismiss={() => {}} center />, root)); flush();
  expect(say.mock.lastCall?.[0]).toEqual({ mini: 1, type: "keepClear", rects: [{ x: 300, y: 740, w: 420, h: 44 }] });
  act(() => render(null, root)); flush();
  expect(say.mock.lastCall?.[0]).toMatchObject({ rects: [] });
});

it("the foot of a kit sheet in an app is said too, beside the app's own box, and is let go when the sheet closes", () => {
  const m = ui(), post = vi.fn();
  vi.stubGlobal("parent", { postMessage: post });
  const Foot = () => { const ref = useRef<HTMLDivElement>(null); useFootClear(() => ref.current); return <div id="df" ref={ref} />; };
  boxes.set("df", { left: 0, top: 580, width: 360, height: 60 }); boxes.set("a", { left: 0, top: 500, width: 360, height: 40 });
  const said = () => post.mock.lastCall?.[0];
  act(() => render(<Foot />, root)); flush();
  expect(said()).toEqual({ mini: 1, type: "keepClear", rects: [{ x: 0, y: 580, w: 360, h: 60 }] });
  act(() => render(null, root)); flush();
  expect(said()).toEqual({ mini: 1, type: "keepClear", rects: [] });
  act(() => render(<><Box id="a" ui={m.ui} /><Foot /></>, root)); flush();
  expect(m.keepClear.mock.lastCall?.[0]).toEqual([{ x: 0, y: 580, w: 360, h: 60 }, { x: 0, y: 500, w: 360, h: 40 }]);
  act(() => render(<Box id="a" ui={m.ui} />, root)); flush();
  expect(m.keepClear.mock.lastCall?.[0]).toEqual([{ x: 0, y: 500, w: 360, h: 40 }]);
});
