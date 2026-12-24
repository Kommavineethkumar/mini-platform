// @vitest-environment happy-dom
// "See what changed" under a map of code (src/codemap/MapSince.tsx): asked on the press only, said where it was pressed, and offered before it is done.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMapSince, type MapSinceHost } from "../src/codemap/MapSince";
import { hintOf } from "../src/codemap/looked";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { sourceOf } from "../src/shapeSource";
import { Layout } from "../src/spatial";

const MAP = "m:1" as ShapeId, A = "m:2" as ShapeId, B = "m:3" as ShapeId;
const box = (over: Partial<BoxShape>): Shape => ({ kind: "rect", parent: { id: MAP, pos: "a0" }, x: 32, y: 52, w: 160, h: 54, rot: 0, fill: "ok", stroke: "ok", code: { as: "file" }, ...over }) as Shape;
const doc: Doc = new Map([
  [MAP, box({ kind: "frame", parent: { id: "root", pos: "a0" }, x: 0, y: 0, w: 500, h: 300, text: "src, 2 files", code: { as: "map", of: { kind: "folder", path: "src" } } })],
  [A, box({ text: "a.ts", source: { kind: "file", path: "src/a.ts", line: 1 } })], [B, box({ text: "b.ts", x: 240, source: { kind: "file", path: "src/b.ts", line: 1 } })],
]);
const file = (path: string) => ({ path, names: "", uses: [] as string[] });
let root: HTMLDivElement, host: MapSinceHost, answer: unknown;
const View = () => <>{useMapSince(host)}</>;
const draw = () => act(() => { render(<View />, root); });
const button = () => root.querySelector("button"), press = async () => { await act(async () => { button()?.click(); await new Promise((r) => setTimeout(r, 20)); }); };
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  host = { layout: new Layout(doc), selection: [MAP], hidden: false, of: (id) => sourceOf(doc.get(id), false), layer: { current: null }, place: () => {}, under: () => 0, call: vi.fn(async () => answer), nextId: () => "m:9" as ShapeId, commit: vi.fn(() => true), offer: vi.fn(), say: vi.fn(), toast: vi.fn(), redraw: vi.fn(), arrive: vi.fn() };
  draw();
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

it("is there for one selected map that can be written, and asks nothing before the press", () => {
  expect(button()?.textContent).toBe("See what changed");
  host = { ...host, selection: [A] }; draw();
  expect(button()).toBeNull();
  host = { ...host, selection: [MAP], hidden: true }; draw();
  expect(button()).toBeNull();
  expect(host.call).not.toHaveBeenCalled();
});

it("says on the button when nothing changed, and in the notice when the Editor can't be asked", async () => {
  answer = { files: [file("src/a.ts"), file("src/b.ts")], gone: [], circles: 0, whole: true };
  await press();
  expect(host.call).toHaveBeenCalledWith("editor.code.map.v1", { kind: "folder", path: "src", known: ["src/a.ts", "src/b.ts"] });
  expect([button()?.textContent, vi.mocked(host.offer).mock.calls.length]).toEqual(["Nothing has changed", 0]);
  vi.mocked(host.call).mockRejectedValueOnce(new Error("no such action"));
  await press();
  expect(host.toast).toHaveBeenCalledWith("The Editor can’t be asked right now. Try again.");
});

it("shows what is gone at once, and changes the map only on the second press", async () => {
  answer = { files: [file("src/a.ts"), file("src/c.ts")], gone: ["src/b.ts"], circles: 0, whole: true };
  await press();
  expect(vi.mocked(host.offer).mock.calls[0]?.slice(0, 3)).toEqual(["1 file new and 1 gone since you drew it", "New: c.ts. Gone: b.ts.", "Bring it up to date"]);
  expect([hintOf((doc.get(B) as BoxShape).code), hintOf((doc.get(A) as BoxShape).code)]).toEqual(["Gone", ""]);
  expect(host.commit).not.toHaveBeenCalled();
  act(() => { vi.mocked(host.offer).mock.calls[0]?.[3](); });
  expect(vi.mocked(host.commit).mock.calls[0]?.[0].map((o) => `${o.op} ${o.id}`)).toEqual(["update m:3", "create m:9", "update m:1"]);
  expect(hintOf((doc.get(B) as BoxShape).code)).toBe("");
  expect(host.arrive).toHaveBeenCalledWith("m:9");
});
