// @vitest-environment happy-dom
// The One surface hook on its own: showing a shape a view param names, when a sticky can be put in Notes,
// and what the shell is asked when it is. The whole flow through the board is in surface.ui.test.tsx.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import type { Doc, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { NOTES_APP, SURFACE_PARAM, puttingWords, stickyShape } from "../src/surface";
import { useSurface, type SurfaceApi, type SurfaceHost } from "../src/useSurface";
import { rect } from "./fixtures/boards";

const sdk = vi.hoisted(() => ({ mini: { view: { params: {} as unknown }, surface: undefined as unknown } }));
vi.mock("@mini/sdk", () => sdk);

const A = "a:1" as ShapeId, S = "a:2" as ShapeId;

type Stubs = "setToast" | "say" | "setViewport" | "setSelection" | "commit";
let api: SurfaceApi;
let host: SurfaceHost & { [K in Stubs]: ReturnType<typeof vi.fn> };
let el: HTMLElement;

const room = (over: { kind?: string; readOnly?: boolean; status?: string } = {}) =>
  ({ name: "canvas", readOnly: over.readOnly ?? false, status: over.status ?? "live", scope: { key: "ws:1", kind: over.kind ?? "personal", label: { workspace: "My space" } } }) as unknown as CanvasRoom;

/** A surface the shell would offer: every call recorded, `put` and `unlink` taken. */
const surface = () => ({
  onState: vi.fn(() => () => {}), onTake: vi.fn(() => () => {}), hello: vi.fn(), put: vi.fn(() => true), unlink: vi.fn(() => true),
  restore: vi.fn(), edit: vi.fn(), seen: vi.fn(), open: vi.fn(),
});

function Probe() { api = useSurface(host); return null; }
const draw = () => { act(() => { render(<Probe />, el); }); };
const mount = (over: Partial<Omit<SurfaceHost, Stubs>> = {}) => {
  const store = new Layout();
  const doc = new Map<ShapeId, Shape>([[A, rect({ x: 100, y: 100, w: 50, h: 50 })]]) as Doc;
  store.update(doc);
  store.update(new Map([...doc, [S, stickyShape(doc, store.tree, { x: 400, y: 400 }, "milk")]]) as Doc);
  const stage = document.createElement("div");
  Object.defineProperty(stage, "clientWidth", { value: 800 });
  Object.defineProperty(stage, "clientHeight", { value: 600 });
  const r = over.room === undefined ? room() : over.room;
  host = {
    copyBoard: null, room: r, entries: [], selection: [], editing: null,
    roomRef: { current: r }, store: { current: store }, vpRef: { current: { x: 0, y: 0, zoom: 1 } }, client: { current: { id: "a", n: 2 } },
    stageRef: { current: stage }, surfaceShow: { current: () => {} },
    ...over,
    setToast: vi.fn(), say: vi.fn(), setViewport: vi.fn(), setSelection: vi.fn(), commit: vi.fn(() => true),
  };
  draw();
};

beforeEach(() => { sdk.mini.surface = undefined; sdk.mini.view.params = {}; el = document.createElement("div"); document.body.append(el); });
afterEach(() => { act(() => { render(null, el); }); el.remove(); });

describe("useSurface", () => {
  it("showShape centres an on-board shape and selects it", () => {
    mount();
    host.surfaceShow.current({ [SURFACE_PARAM]: A });
    expect(host.setViewport).toHaveBeenCalledWith({ zoom: 1, x: -275, y: -175 }, true);
    expect(host.setSelection).toHaveBeenCalledWith([A]);
  });

  it("showShape for a shape the board does not have yet waits for it", () => {
    mount();
    const late = "a:9" as ShapeId;
    host.surfaceShow.current({ [SURFACE_PARAM]: late });
    expect(host.setViewport).not.toHaveBeenCalled();
    const { doc } = host.store.current;
    host.store.current.update(new Map([...doc, [late, rect({ x: 0, y: 0, w: 100, h: 100 })]]) as Doc);
    host.entries = [late];
    draw();
    expect(host.setViewport).toHaveBeenCalledWith({ zoom: 1, x: -350, y: -250 }, true);
    expect(host.setSelection).toHaveBeenCalledWith([late]);
  });

  it("a shape named by the view the app opened with is shown once the board is there", () => {
    sdk.mini.view.params = { [SURFACE_PARAM]: A };
    mount();
    expect(host.setSelection).toHaveBeenCalledWith([A]);
  });

  it("params that name no shape show nothing", () => {
    mount();
    host.surfaceShow.current({ other: 1 });
    host.surfaceShow.current(null);
    expect(host.setViewport).not.toHaveBeenCalled();
  });

  it("canPutHere is false on a team board and on a read-only room", () => {
    mount();
    expect(api.canPutHere()).toBe(true);
    mount({ room: room({ kind: "team" }) });
    expect(api.canPutHere()).toBe(false);
    mount({ room: room({ readOnly: true }) });
    expect(api.canPutHere()).toBe(false);
    mount({ copyBoard: "ws:9" });
    expect(api.canPutHere()).toBe(false);
    mount({ room: null });
    expect(api.canPutHere()).toBe(false);
  });

  it("selectedSticky is the one selected text shape, and nothing else", () => {
    mount({ selection: [S] });
    expect(api.selectedSticky).toBe(S);
    mount({ selection: [A] });
    expect(api.selectedSticky).toBeNull();
    mount({ selection: [S, A] });
    expect(api.selectedSticky).toBeNull();
    expect(api.selectedLink).toBeUndefined();
  });

  it("putInNotes does nothing without mini.surface or a selected sticky", () => {
    mount({ selection: [S] });
    expect(api.surfaceApi()).toBeUndefined();
    api.putInNotes();
    const sf = surface();
    sdk.mini.surface = sf;
    mount({ selection: [A] });
    api.putInNotes();
    expect(sf.put).not.toHaveBeenCalled();
    expect(host.setToast).not.toHaveBeenCalled();
    expect(host.say).not.toHaveBeenCalled();
  });

  it("putInNotes asks the shell to put the selected sticky in Notes, as the same object", () => {
    const sf = surface();
    sdk.mini.surface = sf;
    mount({ selection: [S] });
    api.putInNotes();
    expect(sf.put).toHaveBeenCalledWith({ scope: "ws:1", item: S, where: expect.any(String), params: { [SURFACE_PARAM]: S } }, "milk", NOTES_APP);
    expect(host.say).toHaveBeenCalledWith(puttingWords);
  });

  it("putInNotes on a board that cannot hold a linked sticky says why instead", () => {
    const sf = surface();
    sdk.mini.surface = sf;
    mount({ selection: [S], room: room({ kind: "team" }) });
    api.putInNotes();
    expect(sf.put).not.toHaveBeenCalled();
    expect(host.setToast).toHaveBeenCalledWith(expect.stringContaining("shared with a team"));
  });

  it("separateSticky does nothing for a sticky that is not linked", () => {
    const sf = surface();
    sdk.mini.surface = sf;
    mount({ selection: [S] });
    api.separateSticky();
    expect(sf.unlink).not.toHaveBeenCalled();
    expect(host.setToast).not.toHaveBeenCalled();
  });

  it("says hello to the shell once a board is open, and listens until it is gone", () => {
    const sf = surface();
    const offState = vi.fn(), offTake = vi.fn();
    sf.onState.mockReturnValue(offState);
    sf.onTake.mockReturnValue(offTake);
    sdk.mini.surface = sf;
    mount();
    expect(sf.hello).toHaveBeenCalledTimes(1);
    expect(api.surf).toEqual({ on: false, objects: [] });
    act(() => { render(null, el); });
    expect(offState).toHaveBeenCalledTimes(1);
    expect(offTake).toHaveBeenCalledTimes(1);
  });
});
