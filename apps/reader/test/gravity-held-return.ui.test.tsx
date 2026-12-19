// @vitest-environment happy-dom
// The reader's real sidebar action registration, with one already-open synthetic document.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Fit } from "../src/core";
import { placesKey, spotAt, type PdfEntry } from "../src/place";
import { endPlaceLight, gravityLab, type PageRect } from "../src/placeLight";
import { ReaderSession } from "../src/session";
import { usePlaces } from "../src/usePlaces";

type Request = { id: string; action?: string };
const mock = vi.hoisted(() => ({
  workspace: "fixture-a",
  rowEvents: new Map<string, (request: Request) => unknown>(),
  rows: vi.fn<(value: PdfEntry[]) => Promise<number>>(),
  get: vi.fn<(key: string, workspace?: string) => Promise<unknown>>(),
  set: vi.fn(),
  stat: vi.fn(),
  fileRead: vi.fn(),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: mock.workspace }, on: () => () => {},
    kv: { get: mock.get, set: mock.set },
    fs: { stat: mock.stat, read: mock.fileRead },
    sidebar: {
      set: mock.rows,
      on: (event: string, listener: (request: Request) => unknown) => {
        mock.rowEvents.set(event, listener);
        return () => { mock.rowEvents.delete(event); };
      },
    },
    typed: () => ({ call: () => Promise.reject(new Error("Unexpected host action")) }),
  },
}));

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("Missing fixture target"); return v; };

it.each(["page choice", "sidebar return"] as const)("keeps the newer %s while a Gravity return waits for zoom layout", async (newer) => {
  vi.clearAllMocks();
  const host = document.createElement("div");
  document.body.append(host);
  const path = "books/synthetic.pdf";
  const stamp = { size: 400, mtime: 12 };
  const pdf = new ReaderSession();
  pdf.state = { ...pdf.state, status: "ready", path, name: "synthetic.pdf", title: "Synthetic book", pages: 5, page: 1, generation: 1 };
  vi.spyOn(pdf, "fileStamp").mockReturnValue(stamp);
  const noBytes = async () => { throw new Error("Unexpected PDF file or parser path"); };
  const openPath = vi.spyOn(pdf, "openPath").mockImplementation(noBytes);
  const openFile = vi.spyOn(pdf, "openFile").mockImplementation(noBytes);
  const ensureModel = vi.spyOn(pdf, "ensureModel").mockImplementation(noBytes);
  mock.fileRead.mockImplementation(noBytes);
  mock.rows.mockResolvedValue(0);
  mock.stat.mockResolvedValue({ ...stamp, kind: "file" });
  const lit: PageRect = { page: 2, x: 0.2, y: 0.4, w: 0.5, h: 0.08, rot: 0 };
  const kept = spotAt({ view: "page", page: 2, y: 0.35 }, { fit: "actual", zoom: 1.5 }, { ...stamp, pages: 5 }, "", 1, lit);
  mock.get.mockImplementation(async (key, workspace) => {
    expect([key, workspace]).toEqual([placesKey(mock.workspace), mock.workspace]);
    return { v: 1, pins: [{ path, title: "Synthetic book", at: 1, spot: kept }] };
  });
  let sizing: { fit: Fit; zoom: number } = { fit: "width", zoom: 1 };
  const setSizing = vi.fn((next: typeof sizing) => { sizing = next; });
  const scrollToPage = vi.fn();
  const light = vi.fn();
  const say = vi.fn();
  const pages = { current: { scrollToPage, light } };
  function Harness() {
    usePlaces({
      session: pdf, pages, openedAt: () => 1,
      view: () => "page", rotation: () => 0, sizing: () => sizing, setSizing,
      say, tell: () => {}, problem: () => {},
    });
    return null;
  }

  const initialGravity = gravityLab.on;
  const windowPost = vi.spyOn(window, "postMessage").mockImplementation(() => {});
  const noFrames: FrameRequestCallback[] = [];
  const frame = () => act(async () => { must(noFrames.shift())(0); });
  try {
    gravityLab.set(true);
    await act(async () => { render(<Harness />, host); });
    await vi.waitFor(() => expect(mock.rows).toHaveBeenCalledWith([expect.objectContaining({
      id: path, actions: expect.arrayContaining([{ id: "place", label: "Back to where you were" }]),
    })]));
    const back = () => Promise.resolve(must(mock.rowEvents.get("action"))({ id: path, action: "place" }));
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { noFrames.push(callback); return noFrames.length; });
    const held = back();
    await vi.waitFor(() => {
      expect(setSizing).toHaveBeenCalledExactlyOnceWith({ fit: "actual", zoom: 1.5 });
      expect(noFrames).toHaveLength(1);
    });
    expect(scrollToPage).not.toHaveBeenCalled();

    const view = () => ({ page: pdf.state.page, scrolls: scrollToPage.mock.calls.length, lights: light.mock.calls.length, said: say.mock.calls.length });
    if (newer === "page choice") {
      // The Reader page control calls this same session navigation; it does not replace the PDF generation.
      pdf.goto(4);
      expect(pdf.state.generation).toBe(1);
    } else {
      // The former request is waiting between two frames after applying the zoom. A second explicit
      // same-spot request now fits at this zoom and can complete without waiting for those old frames.
      expect(await back()).toEqual({ done: true, found: "exact" });
      expect(view()).toEqual({ page: 2, scrolls: 1, lights: 1, said: 1 });
      expect(noFrames).toHaveLength(1);
    }
    await frame();
    await frame();
    const retired = await held;
    const interrupted = view();

    // A new explicit sidebar return also works after the competing ordinary page choice.
    if (newer === "page choice") expect(await back()).toEqual({ done: true, found: "exact" });
    expect(pdf.state.page).toBe(2);
    expect(scrollToPage).toHaveBeenLastCalledWith(2, { y: 0.35 });
    expect(light).toHaveBeenLastCalledWith(lit);
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.fileRead).not.toHaveBeenCalled();
    expect(openPath).not.toHaveBeenCalled();
    expect(openFile).not.toHaveBeenCalled();
    expect(ensureModel).not.toHaveBeenCalled();
    if (newer === "page choice") {
      expect(interrupted).toEqual({ page: 4, scrolls: 0, lights: 0, said: 0 });
    } else {
      expect(interrupted).toEqual({ page: 2, scrolls: 1, lights: 1, said: 1 });
      expect(retired).toEqual({ done: false });
    }
  } finally {
    endPlaceLight(true);
    gravityLab.set(initialGravity);
    await act(() => { render(null, host); });
    pdf.flushSave();
    windowPost.mockRestore();
    vi.unstubAllGlobals();
    host.remove();
  }
});
