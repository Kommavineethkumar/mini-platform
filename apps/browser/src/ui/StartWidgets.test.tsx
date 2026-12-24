// @vitest-environment happy-dom
// The Dashboard's widgets on the new tab page: one row, at most four, asked for through the Dashboard's one read-only action.
// The Browser draws what comes back and never resolves widget data itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const call = vi.fn();
const list = vi.fn();
const listedDashboard = { id: "dashboard.widgets.read.v1", appId: "dev.mini.dashboard", sideEffect: "none" };
const openView = vi.fn();
const toastError = vi.fn();
let interactive = false;
const context = { workspace: "w1" };
const handlers: Record<string, (v?: unknown) => void> = {};
const settings = signal({ startWidgets: true });
vi.mock("../state", () => ({ settings }));
vi.mock("../mini", () => ({
  mini: {
    call: (...a: unknown[]) => call(...a),
    actions: { list: () => list() },
    on: (event: string, fn: (v?: unknown) => void) => { handlers[event] = fn; return () => {}; },
    context,
    audience: {},
    ui: { openView: (...a: unknown[]) => openView(...a), toastError: (...a: unknown[]) => toastError(...a) },
    redactWidget: (data: unknown) => ({ level: "full", data, interactive }),
  },
}));

const { StartWidgets } = await import("./StartWidgets");
const { loadStartWidgets, startWidgets, startWidgetsContextChanged, readStartStale, readStartWidgets, resetStartWidgets, START_WIDGETS_ACTION, START_WIDGETS_FRESH_MS, START_WIDGETS_MAX, START_WIDGETS_MAX_AGE_MS } = await import("../startWidgets");

const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `Widget ${id}`, data: { kind: "metric", value: id, caption: `c-${id}` }, at: Date.now() - 60_000, ...extra });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };

let root: HTMLElement;
const mount = async (privateTab = false) => { await act(() => { render(<StartWidgets privateTab={privateTab} />, root); }); await flush(); };

beforeEach(() => {
  call.mockReset(); list.mockReset(); list.mockResolvedValue([listedDashboard]); openView.mockReset(); toastError.mockReset(); interactive = false; context.workspace = "w1"; resetStartWidgets(); settings.value = { startWidgets: true };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

describe("readStartWidgets", () => {
  it("keeps well-formed cards in order, at most four", () => {
    const out = readStartWidgets({ v: 1, widgets: ["a", "b", "c", "d", "e", "f"].map((id) => card(id)) });
    expect(out.map((w) => w.id)).toEqual(["a", "b", "c", "d"]);
    expect(out).toHaveLength(START_WIDGETS_MAX);
  });
  it("drops anything that cannot be drawn, and repeats", () => {
    const out = readStartWidgets({ widgets: [null, 3, { id: "x" }, { id: "y", title: " ", data: { kind: "metric" } }, { id: "z", title: "Z", data: "no" }, card("ok"), card("ok")] });
    expect(out.map((w) => w.id)).toEqual(["ok"]);
  });
  it("keeps each card's age, and does not draw one that is too old or has no age", () => {
    const now = Date.now();
    const out = readStartWidgets({ widgets: [
      card("fresh", { at: now - 60_000 }),
      card("old", { at: now - START_WIDGETS_MAX_AGE_MS - 1000 }),
      { id: "noage", title: "No age", data: { kind: "metric", value: 1 } },
      card("nan", { at: "yesterday" }),
    ] }, now);
    expect(out.map((w) => w.id)).toEqual(["fresh"]);
    expect(out[0]?.at).toBe(now - 60_000);
  });
  it("keeps a card's own look (read as untrusted) and leaves the default look out", () => {
    const out = readStartWidgets({ widgets: [
      card("a", { style: { preset: "glass", mode: "dark", tint: "warn", onclick: "bad()" } }),
      card("b", { style: { preset: "glass", mode: "auto" } }),
    ] });
    expect(out[0]?.style).toEqual({ preset: "glass", mode: "dark", split: true, tint: "warn" });
    expect(out[1]?.style).toBeUndefined();
  });
  it("answers an empty row to anything that is not the shape", () => {
    expect(readStartWidgets(undefined)).toEqual([]);
    expect(readStartWidgets("nope")).toEqual([]);
    expect(readStartWidgets({ widgets: "nope" })).toEqual([]);
  });
});

describe("StartWidgets", () => {
  it("asks the Dashboard's one action for at most four, and draws one card each", async () => {
    call.mockResolvedValue({ v: 1, widgets: [card("a"), card("b"), card("c")] });
    await mount();
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(START_WIDGETS_ACTION, { limit: 4 });
    expect(root.querySelector(".start-widgets")).not.toBeNull();
    expect(root.querySelectorAll(".start-widgets-row > *")).toHaveLength(3);
    expect(root.textContent).toContain("Widget a");
    expect(root.textContent).toContain("Widget c");
  });

  it("puts a quiet Open Dashboard link with them", async () => {
    call.mockResolvedValue({ v: 1, widgets: [card("a")] });
    await mount();
    const link = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Open Dashboard"));
    expect(link).toBeTruthy();
    await act(() => { link?.click(); });
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.dashboard", view: "main", slot: "full-page" });
  });

  it("draws a card with the look it has on the Dashboard", async () => {
    call.mockResolvedValue({ v: 1, widgets: [card("a", { style: { preset: "glass", mode: "dark", tint: "ok" } }), card("b")] });
    await mount();
    const cards = [...root.querySelectorAll(".start-widgets-row > *")];
    expect(cards).toHaveLength(2);
    expect(cards[0]?.outerHTML).toMatch(/data-wmode="dark"/);
    expect(cards[0]?.outerHTML).toMatch(/data-wtint="ok"/);
    expect(cards[1]?.outerHTML).not.toMatch(/data-wmode="dark"/);
  });

  it("does not draw a row whose cards are all too old", async () => {
    call.mockResolvedValue({ v: 1, widgets: [card("a", { at: Date.now() - START_WIDGETS_MAX_AGE_MS - 60_000 })] });
    await mount();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });

  it("offers Dashboard recovery after the last card expires in an untouched new tab", async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    vi.setSystemTime(now);
    call.mockResolvedValue({ v: 1, widgets: [
      card("older", { at: now - START_WIDGETS_MAX_AGE_MS + 1000 }),
      card("newer", { at: now - START_WIDGETS_MAX_AGE_MS + 2000 }),
    ] });
    try {
      await mount();
      expect(root.textContent).toContain("Widget older");
      expect(root.textContent).toContain("Widget newer");
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(root.textContent).toContain("Widget older");
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(root.textContent).not.toContain("Widget older");
      expect(root.textContent).toContain("Widget newer");
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(root.querySelector(".start-widgets-row")).toBeNull();
      expect(root.textContent).toContain("Open Dashboard to bring your widgets back here");
      expect(call).toHaveBeenCalledTimes(1);
      expect(openView).not.toHaveBeenCalled();
      await act(() => { root.querySelector<HTMLButtonElement>(".start-widgets .start-link")?.click(); });
      expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.dashboard", view: "main", slot: "full-page" });

      await mount(true);
      expect(root.querySelector(".start-widgets")).toBeNull();
      await mount();
      expect(root.textContent).toContain("Open Dashboard to bring your widgets back here");
      await act(() => { settings.value = { startWidgets: false }; });
      expect(root.querySelector(".start-widgets")).toBeNull();
      expect(call).toHaveBeenCalledTimes(1);
    } finally {
      await act(() => { render(null, root); });
      vi.useRealTimers();
    }
  });

  it("offers current-workspace Dashboard recovery when visibility catches up with expiry", async () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    vi.setSystemTime(now);
    call.mockResolvedValue({ v: 1, widgets: [card("visible", { at: now - START_WIDGETS_MAX_AGE_MS + 5_000 })] });
    try {
      await mount();
      expect(root.textContent).toContain("Widget visible");
      // Model a suspended tab: wall time advances, but its timeout has not run.
      vi.setSystemTime(now + 10_000);
      await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(root.querySelector(".start-widgets-row")).toBeNull();
      expect(root.textContent).toContain("Open Dashboard to bring your widgets back here");
      expect(call).toHaveBeenCalledTimes(1);

      call.mockResolvedValueOnce({ widgets: [] });
      context.workspace = "w2";
      await act(async () => { handlers.context?.(); });
      await flush();
      expect(root.querySelector(".start-widgets")).toBeNull();
      expect(call).toHaveBeenCalledTimes(2);
      expect(openView).not.toHaveBeenCalled();
    } finally {
      await act(() => { render(null, root); });
      vi.useRealTimers();
    }
  });

  const withOpen = { kind: "list", items: [{ id: "i", title: "Made a note", open: { app: "dev.mini.notes", view: "capture" } }] };
  it("opens what a card shows the way the Dashboard does, in the place the shell picks", async () => {
    interactive = true;
    call.mockResolvedValue({ v: 1, widgets: [card("a", { data: withOpen })] });
    await mount();
    await act(() => { (root.querySelector("button.wv-row") as HTMLButtonElement).click(); });
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "capture", params: undefined });
    expect(openView.mock.calls[0]?.[0]).not.toHaveProperty("slot");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says so, and does not throw, when the shell refuses to open what a card shows", async () => {
    interactive = true;
    openView.mockImplementation(() => { throw new Error("That app is not installed any more."); });
    call.mockResolvedValue({ v: 1, widgets: [card("a", { data: withOpen })] });
    await mount();
    await act(() => { (root.querySelector("button.wv-row") as HTMLButtonElement).click(); });
    expect(toastError).toHaveBeenCalledWith("That app is not installed any more.");
    expect(root.querySelector(".start-widgets")).not.toBeNull();
  });

  it("says so when the Dashboard cannot be opened from the link", async () => {
    openView.mockImplementation(() => { throw new Error(""); });
    call.mockResolvedValue({ v: 1, widgets: [card("a")] });
    await mount();
    const link = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Open Dashboard"));
    await act(() => { link?.click(); });
    expect(toastError).toHaveBeenCalledWith("Couldn't open the Dashboard. Try again.");
  });

  it("shows nothing at all when the Dashboard has nothing to show", async () => {
    call.mockResolvedValue({ v: 1, widgets: [] });
    await mount();
    expect(root.querySelector(".start-widgets")).toBeNull();
    expect(root.textContent).toBe("");
  });

  it("shows nothing, and no error, when the Dashboard is not there", async () => {
    call.mockRejectedValue(new Error("no such app"));
    await mount();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });

  it("does not ask while the setting is off", async () => {
    settings.value = { startWidgets: false };
    await mount();
    expect(call).not.toHaveBeenCalled();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });

  it("is not part of a private tab and does not ask there", async () => {
    call.mockResolvedValue({ v: 1, widgets: [card("a")] });
    await mount(true);
    expect(call).not.toHaveBeenCalled();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });

  it("hides the row at once when the setting is turned off on a page that is already open", async () => {
    call.mockResolvedValue({ v: 1, widgets: [card("a")] });
    await mount();
    expect(root.querySelector(".start-widgets")).not.toBeNull();
    await act(() => { settings.value = { startWidgets: false }; });
    expect(root.querySelector(".start-widgets")).toBeNull();
    await act(() => { settings.value = { startWidgets: true }; });
    await flush();
    expect(root.querySelector(".start-widgets")).not.toBeNull();
  });

  it("reuses the answer on a second page inside the window, and asks again after it", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    call.mockResolvedValue({ v: 1, widgets: [card("a")] });
    await mount();
    expect(call).toHaveBeenCalledTimes(1);
    await act(() => { render(null, root); });
    now += START_WIDGETS_FRESH_MS - 1;
    await mount();
    expect(call).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".start-widgets")).not.toBeNull();
    await act(() => { render(null, root); });
    now += 2;
    await mount();
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("does not show another workspace's cards on a new tab after a switch, and asks for the new workspace", async () => {
    call.mockResolvedValue({ v: 1, widgets: [card("a")] });
    await mount();
    expect(root.textContent).toContain("c-a");
    await act(() => { render(null, root); });
    context.workspace = "w2"; // still inside the reuse window
    call.mockResolvedValue({ v: 1, widgets: [card("b")] });
    await mount();
    expect(call).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain("c-b");
    expect(root.textContent).not.toContain("c-a");
  });

  it("takes the old workspace's row off an open page when the workspace changes, and asks again", async () => {
    call.mockResolvedValue({ v: 1, widgets: [card("a")] });
    await mount();
    expect(root.textContent).toContain("c-a");
    let answer: (v: unknown) => void = () => {};
    call.mockReturnValue(new Promise((r) => { answer = r; }));
    context.workspace = "w2";
    await act(() => { handlers.context?.(); });
    await flush();
    expect(root.querySelector(".start-widgets")).toBeNull(); // gone before the new answer, not after
    expect(call).toHaveBeenCalledTimes(2);
    answer({ v: 1, widgets: [card("b")] });
    await flush();
    expect(root.textContent).toContain("c-b");
    expect(root.textContent).not.toContain("c-a");
  });

  it("drops an answer that arrives after the person has moved to another workspace", async () => {
    let answer: (v: unknown) => void = () => {};
    call.mockReturnValue(new Promise((r) => { answer = r; }));
    await mount();
    context.workspace = "w2";
    answer({ v: 1, widgets: [card("a")] });
    await flush();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });

  it("does not ask twice while the first question is still out", async () => {
    let answer: (v: unknown) => void = () => {};
    call.mockReturnValue(new Promise((r) => { answer = r; }));
    await mount();
    await act(() => { render(null, root); });
    await mount();
    expect(call).toHaveBeenCalledTimes(1);
    answer({ v: 1, widgets: [card("a")] });
    await flush();
    expect(root.querySelector(".start-widgets")).not.toBeNull();
  });

  it("draws a hidden card as a plain line when the audience does not allow it", async () => {
    const { mini } = await import("../mini");
    (mini as unknown as { redactWidget: unknown }).redactWidget = () => ({ level: "hidden", limitedBy: "presenting" });
    call.mockResolvedValue({ v: 1, widgets: [card("a", { privacy: "secret" })] });
    await mount();
    expect(root.textContent).toContain("Hidden while presenting");
    expect(root.textContent).not.toContain("c-a");
  });
});

describe("StartWidgets when the Dashboard has nothing fresh", () => {
  const hintLink = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Open Dashboard to bring your widgets back here"));

  it("reads the Dashboard's word that it has widgets but none fresh, and nothing else as that", () => {
    expect(readStartStale({ widgets: [], stale: true })).toBe(true);
    expect(readStartStale({ widgets: [] })).toBe(false);
    expect(readStartStale({ widgets: [], stale: "yes" })).toBe(false);
    expect(readStartStale(undefined)).toBe(false);
  });

  it("shows one quiet line, which opens the Dashboard, in the row's place, and no cards", async () => {
    call.mockResolvedValue({ widgets: [], stale: true });
    await mount();
    expect(root.querySelector(".start-widgets-row")).toBeNull();
    expect(root.querySelectorAll("button")).toHaveLength(1);
    expect(hintLink()).toBeTruthy();
    await act(() => { hintLink()?.click(); });
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.dashboard", view: "main", slot: "full-page" });
  });

  it("shows no line for a Dashboard that was never opened or has no widgets to show", async () => {
    call.mockResolvedValue({ widgets: [] });
    await mount();
    expect(root.querySelector(".start-widgets")).toBeNull();
    expect(root.textContent).toBe("");
  });

  it("shows no line, and does not ask, in a private tab", async () => {
    call.mockResolvedValue({ widgets: [], stale: true });
    await mount(true);
    expect(call).not.toHaveBeenCalled();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });

  it("shows no line once the setting is off, even on a page already open", async () => {
    call.mockResolvedValue({ widgets: [], stale: true });
    await mount();
    expect(hintLink()).toBeTruthy();
    await act(() => { settings.value = { startWidgets: false }; });
    await flush();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });

  it("does not show old cards next to the line: a card that is too old is not drawn", async () => {
    call.mockResolvedValue({ widgets: [card("a", { at: Date.now() - START_WIDGETS_MAX_AGE_MS - 60_000 })], stale: true });
    await mount();
    expect(root.querySelector(".start-widgets-row")).toBeNull();
    expect(root.textContent).not.toContain("Widget a");
    expect(hintLink()).toBeTruthy();
  });

  it("a workspace switch drops the other workspace's cards and its line, and asks again", async () => {
    call.mockResolvedValueOnce({ widgets: [], stale: true });
    await mount();
    expect(hintLink()).toBeTruthy();
    call.mockResolvedValueOnce({ widgets: [card("b")] });
    context.workspace = "w2";
    await act(async () => { handlers.context?.(); });
    await flush();
    expect(call).toHaveBeenCalledTimes(2);
    expect(hintLink()).toBeUndefined();
    expect(root.textContent).toContain("Widget b");
  });

  it("a switch to a workspace with nothing says nothing, not the old line", async () => {
    call.mockResolvedValueOnce({ widgets: [], stale: true });
    await mount();
    call.mockResolvedValueOnce({ widgets: [] });
    context.workspace = "w2";
    await act(async () => { handlers.context?.(); });
    await flush();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });
});

describe("Dashboard catalogue preflight", () => {
  it("does not invoke an absent optional Dashboard action and leaves the row quiet", async () => {
    list.mockResolvedValue([]);
    call.mockRejectedValue(new Error("fixture absent action"));
    await mount();
    expect(list).toHaveBeenCalledOnce();
    expect(call).not.toHaveBeenCalled();
    expect(root.querySelector(".start-widgets")).toBeNull();
    expect(startWidgets.peek().status).toBe("ready");
  });

  it.each([
    { catalog: [{ ...listedDashboard, appId: "other.app" }] },
    { catalog: [{ ...listedDashboard, sideEffect: "external" }] },
    { catalog: [listedDashboard, { ...listedDashboard, appId: "other.app" }] },
  ])("only invokes the one exact read-only Dashboard owner, not a collision or other grant", async ({ catalog }) => {
    list.mockResolvedValue(catalog);
    await loadStartWidgets();
    expect(call).not.toHaveBeenCalled();
  });

  it("asks the current installed Dashboard exactly once and renders existing cards", async () => {
    call.mockResolvedValue({ widgets: [card("fresh")] });
    await mount();
    expect(list).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledExactlyOnceWith(START_WIDGETS_ACTION, { limit: 4 });
    expect(root.textContent).toContain("Widget fresh");
  });

  it("never invokes a catalogue receipt from the replaced workspace and still reads the new one", async () => {
    let first!: (v: unknown)=>void;
    list.mockImplementationOnce(()=>new Promise(resolve=>{first=resolve;}));
    const old = loadStartWidgets();
    await Promise.resolve();
    context.workspace="w2"; startWidgetsContextChanged();
    call.mockResolvedValue({ widgets: [card("new")] });
    await loadStartWidgets();
    first([listedDashboard]); await old;
    expect(call).toHaveBeenCalledExactlyOnceWith(START_WIDGETS_ACTION, { limit: 4 });
    expect(startWidgets.peek().workspace).toBe("w2");
    expect(startWidgets.peek().widgets.map(w=>w.id)).toEqual(["new"]);
  });

  it("retires a pending catalogue on Off through On and permits fresh work", async () => {
    let first!: (v: unknown)=>void;
    list.mockImplementationOnce(()=>new Promise(resolve=>{first=resolve;}));
    const old=loadStartWidgets();
    await Promise.resolve();
    settings.value={startWidgets:false}; settings.value={startWidgets:true};
    call.mockResolvedValue({ widgets:[card("new")] });
    await loadStartWidgets();
    first([listedDashboard]);await old;
    expect(list).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenCalledExactlyOnceWith(START_WIDGETS_ACTION,{limit:4});
    expect(startWidgets.peek().widgets.map(w=>w.id)).toEqual(["new"]);
  });

  it("does not invoke after the ordinary start tab changes to a private one while listing", async () => {
    let finish!: (v: unknown)=>void;
    list.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    await mount();
    expect(list).toHaveBeenCalledOnce();
    await mount(true);
    finish([listedDashboard]); await flush();
    expect(call).not.toHaveBeenCalled();
    expect(root.querySelector(".start-widgets")).toBeNull();
  });

  it("rechecks the catalogue after the ordinary cache period when the optional Dashboard becomes available", async () => {
    let now=1_000_000;
    vi.spyOn(Date,"now").mockImplementation(()=>now);
    list.mockResolvedValueOnce([]);
    await loadStartWidgets();
    expect(call).not.toHaveBeenCalled();
    now+=START_WIDGETS_FRESH_MS+1;
    call.mockResolvedValue({widgets:[card("present")]});
    await loadStartWidgets();
    expect(list).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenCalledExactlyOnceWith(START_WIDGETS_ACTION,{limit:4});
    expect(startWidgets.peek().widgets.map(w=>w.id)).toEqual(["present"]);
  });
});
